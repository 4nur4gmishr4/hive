import { writable } from 'svelte/store';
import { partition } from './model';
import type { JobConfig, JobSnapshot, Strategy, WorkerInfo, Task, EventRecord } from './model';
import { validateResult } from './kernels';
import { selectWorker, leaseDuration } from './scheduler';
import { save, createCheckpoint, persistCheckpointResult, removeCheckpoint } from './storage';
import type { Checkpoint } from './storage';
export interface Adapter {
  assign(t: Task): void;
  cancel(t: Task): void;
}
export interface Snapshot {
  workers: WorkerInfo[];
  job: JobSnapshot | null;
  events: EventRecord[];
  code: string;
  connection: string;
  error: string | null;
  revision: number;
}
export class Coordinator {
  readonly store = writable<Snapshot>({
    workers: [],
    job: null,
    events: [],
    code: '',
    connection: 'Local only',
    error: null,
    revision: 0,
  });
  private workers = new Map<string, WorkerInfo>();
  private adapters = new Map<string, Adapter>();
  private events: EventRecord[] = [];
  private job: JobSnapshot | null = null;
  private cursor = 0;
  private revision = 0;
  private code = '';
  private connection = 'Local only';
  private error: string | null = null;
  private image: Uint8ClampedArray | null = null;
  private matrix: Float64Array | null = null;
  private inside = 0;
  private samples = 0;
  private primeParts = new Map<string, Uint32Array>();
  private timer = 0;
  private dispatching = false;
  private stopped = false;
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private usedWorkers = new Set<string>();
  private usedSlots = new Map<string, number>();
  private idleAt = 0;
  private persistQueue: Promise<unknown> = Promise.resolve();
  private persistWarning = false;
  private persist(action: () => Promise<unknown>) {
    this.persistQueue = this.persistQueue.then(action).catch(() => {
      if (!this.persistWarning) {
        this.persistWarning = true;
        this.log('Local checkpoint storage unavailable', 'warning');
      }
    });
  }
  constructor() {
    this.timer = window.setInterval(() => this.tick(), 1000);
  }
  get snapshot() {
    return {
      workers: [...this.workers.values()].map((w) => ({ ...w })),
      job: this.job
        ? {
            ...this.job,
            tasks: this.job.tasks.map((t) => ({ ...t })),
            result: {
              ...this.job.result,
              convergence: [...this.job.result.convergence],
              primes: [...this.job.result.primes],
            },
          }
        : null,
      events: [...this.events],
      code: this.code,
      connection: this.connection,
      error: this.error,
      revision: this.revision,
    };
  }
  private publish() {
    this.revision++;
    this.store.set(this.snapshot);
  }
  private emit() {
    if (this.job?.status !== 'running') {
      if (this.publishTimer) clearTimeout(this.publishTimer);
      this.publishTimer = null;
      this.publish();
      return;
    }
    if (!this.publishTimer)
      this.publishTimer = setTimeout(() => {
        this.publishTimer = null;
        this.publish();
      }, 32);
  }
  log(message: string, type: EventRecord['type'] = 'info') {
    this.events = [{ time: Date.now(), type, message }, ...this.events].slice(0, 150);
    this.emit();
  }
  setConnection(code: string, state: string) {
    this.code = code;
    this.connection = state;
    this.emit();
  }
  setError(error: string | null) {
    this.error = error;
    this.emit();
  }
  add(w: WorkerInfo, a: Adapter) {
    this.measureIdle();
    this.workers.set(w.id, w);
    this.adapters.set(w.id, a);
    this.log(`${w.name} joined · ${w.slots} slot${w.slots === 1 ? '' : 's'}`, 'success');
    this.dispatch();
  }
  touch(id: string, latency?: number) {
    const w = this.workers.get(id);
    if (w) {
      w.lastSeen = Date.now();
      if (latency !== undefined) w.latency = latency;
    }
  }
  change(id: string, state: WorkerInfo['state']) {
    this.measureIdle();
    const w = this.workers.get(id);
    if (!w) return;
    w.state = state;
    w.lastSeen = Date.now();
    this.log(`${w.name} · ${state}`);
    if (state === 'ready') this.dispatch();
  }
  disconnect(id: string) {
    this.measureIdle();
    const w = this.workers.get(id);
    if (!w || w.state === 'disconnected') return;
    w.state = 'disconnected';
    this.log(`${w.name} disconnected`, 'warning');
    for (const t of this.job?.tasks || [])
      if (t.worker === id && (t.status === 'assigned' || t.status === 'running'))
        this.retry(t, 'Disconnected');
    w.active = 0;
    this.dispatch();
  }
  start(config: JobConfig, strategy: Strategy, resume?: Checkpoint) {
    if (this.job?.status === 'running') throw new Error('A job is already running');
    if (![...this.workers.values()].some((w) => w.state === 'ready'))
      throw new Error('No ready workers. Enable local compute or join a device.');
    const id =
      resume?.meta.id ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
        x.toString(16).padStart(2, '0'),
      ).join('');
    const tasks = partition(id, config);
    const now = Date.now();
    this.image =
      config.kind === 'fractal'
        ? new Uint8ClampedArray(config.params.width * config.params.height * 4)
        : null;
    this.matrix = config.kind === 'matrix' ? new Float64Array(config.params.size ** 2) : null;
    this.inside = 0;
    this.samples = 0;
    this.primeParts.clear();
    this.cursor = 0;
    this.usedWorkers.clear();
    this.usedSlots.clear();
    this.idleAt = now;
    for (const w of this.workers.values()) {
      w.active = 0;
      w.completed = 0;
      w.failed = 0;
      w.bytes = 0;
      w.reportedMs = 0;
    }
    this.job = {
      id,
      config: structuredClone(config),
      strategy,
      status: 'running',
      startedAt: now,
      endedAt: 0,
      tasks,
      completed: 0,
      reassigned: 0,
      failed: 0,
      bytes: 0,
      networkBytes: 0,
      computeMs: 0,
      schedulingMs: 0,
      taskLatencyMs: 0,
      idleSlotMs: 0,
      error: null,
      nodes: 0,
      slots: 0,
      restoredTasks: 0,
      result: { count: 0, estimate: null, matrixChecksum: null, convergence: [], primes: [] },
    };
    if (resume) {
      const rows = new Map(resume.results.map((r) => [r.taskId, r.buffer]));
      for (const t of tasks) {
        const buffer = rows.get(t.id);
        if (buffer && validateResult(t.payload, buffer, false)) {
          t.status = 'validated';
          t.bytes = buffer.byteLength;
          t.doneAt = now;
          this.job.completed++;
          this.job.bytes += buffer.byteLength;
          this.job.restoredTasks++;
          this.aggregate(t, buffer);
        }
      }
      this.log(`Restored ${this.job.restoredTasks} validated tasks from checkpoint`, 'success');
    } else {
      const meta = {
        id,
        config: structuredClone(config),
        strategy,
        createdAt: now,
        updatedAt: now,
        validated: 0,
      };
      this.persist(() => createCheckpoint(meta));
    }
    this.log(`Job started · ${tasks.length} independent tasks`);
    if (this.job.completed === tasks.length) {
      this.finish('completed');
      return;
    }

    this.dispatch();
  }
  private dispatch() {
    if (this.dispatching || this.stopped || this.job?.status !== 'running') return;
    this.dispatching = true;
    this.measureIdle();
    const begin = performance.now();
    try {
      while (this.job?.status === 'running') {
        const t = this.job.tasks.find((x) => x.status === 'pending');
        if (!t) break;
        const w = selectWorker([...this.workers.values()], this.job.strategy, this.cursor);
        if (!w) break;
        this.cursor = ([...this.workers.keys()].indexOf(w.id) + 1) % Math.max(1, this.workers.size);
        t.worker = w.id;
        t.status = 'assigned';
        t.attempt++;
        t.assignedAt = Date.now();
        t.lease = t.assignedAt + leaseDuration(t, w);
        w.active++;
        this.usedWorkers.add(w.id);
        this.usedSlots.set(w.id, Math.max(w.slots, this.usedSlots.get(w.id) || 0));
        this.job.nodes = this.usedWorkers.size;
        this.job.slots = [...this.usedSlots.values()].reduce((sum, n) => sum + n, 0);
        try {
          this.adapters.get(w.id)!.assign(t);
        } catch (e) {
          this.retry(t, String(e));
        }
      }
    } finally {
      if (this.job) this.job.schedulingMs += performance.now() - begin;
      this.dispatching = false;
      this.emit();
    }
  }
  ack(id: string, taskId: string, attempt: number) {
    const t = this.active(id, taskId, attempt);
    if (t) {
      t.status = 'running';
      this.touch(id);
      this.emit();
    }
  }
  private active(id: string, taskId: string, attempt: number) {
    if (this.job?.status !== 'running') return;
    const t = this.job.tasks.find((t) => t.id === taskId);
    if (
      t &&
      t.worker === id &&
      t.attempt === attempt &&
      (t.status === 'running' || t.status === 'assigned')
    )
      return t;
  }
  receive(id: string, taskId: string, attempt: number, buffer: ArrayBuffer, ms: number) {
    const t = this.active(id, taskId, attempt);
    if (!t || !this.job) return;
    const w = this.workers.get(id);
    if (!w) return;
    // Local kernels are trusted; independently recompute 1 in 16 remote results.
    const verify = !w.local && (Number(t.id.split(':').at(-1)) || 0) % 16 === 0;
    if (!validateResult(t.payload, buffer, verify)) {
      this.retry(t, 'Invalid computation result');
      this.dispatch();
      return;
    }
    this.measureIdle();
    t.status = 'validated';
    t.doneAt = Date.now();
    t.bytes = buffer.byteLength;
    w.active = Math.max(0, w.active - 1);
    w.completed++;
    w.bytes += buffer.byteLength;
    w.reportedMs += ms;
    w.lastSeen = Date.now();
    this.job.completed++;
    this.job.bytes += buffer.byteLength;
    if (!w.local) this.job.networkBytes += buffer.byteLength;
    this.job.computeMs += ms;
    this.job.taskLatencyMs += t.doneAt - t.assignedAt;
    this.aggregate(t, buffer);
    const jobId = t.jobId,
      tid = t.id;
    this.persist(() => persistCheckpointResult(jobId, tid, buffer));
    if (this.job.completed === this.job.tasks.length) {
      this.finish('completed');
    } else this.dispatch();
  }
  private aggregate(t: Task, b: ArrayBuffer) {
    if (!this.job) return;
    const p = t.payload,
      r = this.job.result;
    if (p.kind === 'fractal' && this.image) {
      const v = new Uint8ClampedArray(b);
      for (let row = 0; row < p.h; row++)
        this.image.set(
          v.subarray(row * p.w * 4, (row + 1) * p.w * 4),
          ((p.y + row) * p.width + p.x) * 4,
        );
      r.count += p.w * p.h;
    } else if (p.kind === 'montecarlo') {
      const [inside, count] = new Uint32Array(b);
      this.inside += inside;
      this.samples += count;
      r.count = this.samples;
      r.estimate = (4 * this.inside) / this.samples;
      r.convergence.push({ samples: this.samples, value: r.estimate });
    } else if (p.kind === 'primes') {
      const v = new Uint32Array(b);
      this.primeParts.set(t.id, v);
      r.count += v.length;
    } else if (p.kind === 'matrix' && this.matrix) {
      const v = new Float64Array(b);
      for (let row = 0; row < p.rows; row++)
        this.matrix.set(
          v.subarray(row * p.cols, (row + 1) * p.cols),
          (p.row + row) * p.size + p.col,
        );
      r.count += v.length;
      r.matrixChecksum = (r.matrixChecksum || 0) + v.reduce((a, b) => a + b, 0);
    }
  }
  private retry(t: Task, reason: string) {
    this.measureIdle();
    if (!this.job || this.job.status !== 'running') return;
    const w = t.worker ? this.workers.get(t.worker) : undefined;
    if (w) {
      w.active = Math.max(0, w.active - 1);
      w.failed++;
      try {
        this.adapters.get(w.id)?.cancel(t);
      } catch {
        /* already offline */
      }
    }
    this.job.failed++;
    if (t.attempt >= 4) {
      t.status = 'failed';
      this.job.error = `Task ${t.id.split(':').at(-1)} failed after 4 attempts: ${reason}`;
      this.finish('failed');
      return;
    }
    t.status = 'pending';
    t.worker = null;
    t.lease = 0;
    this.job.reassigned++;
    this.log(`Task ${t.id.split(':').at(-1)} requeued · ${reason}`, 'warning');
  }
  fail(id: string, taskId: string, attempt: number, reason: string) {
    const t = this.active(id, taskId, attempt);
    if (t) {
      this.retry(t, reason);
      this.dispatch();
    }
  }
  private measureIdle() {
    if (this.job?.status === 'running') {
      const now = Date.now();
      this.job.idleSlotMs +=
        Math.max(0, now - this.idleAt) *
        [...this.workers.values()]
          .filter((w) => w.state === 'ready')
          .reduce((total, w) => total + Math.max(0, w.slots - w.active), 0);
      this.idleAt = now;
    }
  }
  private tick() {
    if (this.stopped) return;
    this.measureIdle();
    const now = Date.now();
    for (const w of this.workers.values())
      if (!w.local && w.state !== 'disconnected' && now - w.lastSeen > 16000) this.disconnect(w.id);
    if (this.job?.status === 'running') {
      for (const t of this.job.tasks)
        if ((t.status === 'running' || t.status === 'assigned') && now > t.lease)
          this.retry(t, 'Lease expired');
      this.dispatch();
    } else this.emit();
  }
  cancel() {
    if (this.job?.status === 'running') this.finish('cancelled');
  }
  private finish(status: JobSnapshot['status']) {
    if (!this.job || this.job.status !== 'running') return;
    this.measureIdle();
    this.job.status = status;
    this.job.endedAt = Date.now();
    for (const t of this.job.tasks)
      if (t.status === 'running' || t.status === 'assigned') {
        const w = t.worker ? this.workers.get(t.worker) : null;
        if (w) {
          w.active = Math.max(0, w.active - 1);
          try {
            this.adapters.get(w.id)?.cancel(t);
          } catch {
            /* disconnected */
          }
        }
        t.status = 'pending';
      }
    if (status === 'completed' && this.job.config.kind === 'primes') {
      const arr: number[] = [];
      for (const t of this.job.tasks) {
        const part = this.primeParts.get(t.id);
        if (part)
          for (const n of part) {
            if (arr.length < 1000) arr.push(n);
          }
      }
      this.job.result.primes = arr;
    }
    const result = this.snapshot.job!;
    if (status === 'completed') this.persist(() => removeCheckpoint(result.id));
    void save(result).catch(() => this.log('Could not persist history in this browser', 'warning'));
    this.log(
      `Job ${status} · ${result.completed}/${result.tasks.length} tasks`,
      status === 'completed' ? 'success' : status === 'failed' ? 'error' : 'warning',
    );
  }
  getImage() {
    return this.image;
  }
  getMatrix() {
    return this.matrix;
  }
  getPrimes() {
    if (!this.job) return [];
    return this.job.tasks.flatMap((t) => Array.from(this.primeParts.get(t.id) || []));
  }
  close() {
    this.cancel();
    this.stopped = true;
    clearInterval(this.timer);
    if (this.publishTimer) clearTimeout(this.publishTimer);
  }
}
export function workerInfo(
  id: string,
  name: string,
  local: boolean,
  slots: number,
  rate: number,
  capabilities: string[],
): WorkerInfo {
  return {
    id,
    name,
    local,
    state: 'ready',
    rate,
    latency: 0,
    slots,
    active: 0,
    completed: 0,
    failed: 0,
    bytes: 0,
    lastSeen: Date.now(),
    capabilities,
    reportedMs: 0,
  };
}
