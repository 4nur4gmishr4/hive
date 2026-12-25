import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Coordinator, workerInfo } from '../src/lib/coordinator';
import type { Task, JobConfig } from '../src/lib/model';
import { compute } from '../src/lib/kernels';
vi.mock('../src/lib/storage', () => ({
  save: vi.fn(async () => {}),
  createCheckpoint: vi.fn(async () => {}),
  persistCheckpointResult: vi.fn(async () => {}),
  removeCheckpoint: vi.fn(async () => {}),
}));
const config: JobConfig = { kind: 'montecarlo', params: { samples: 2000, chunk: 1000, seed: 42 } };
let c: Coordinator;
beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  vi.useFakeTimers();
  c = new Coordinator();
});
afterEach(() => {
  c.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function add(id: string, local = true, slots = 1) {
  const jobs: Task[] = [];
  const cancel = vi.fn();
  c.add(workerInfo(id, id, local, slots, 100000, []), {
    assign: (t) => jobs.push({ ...t }),
    cancel,
  });
  return { jobs, cancel };
}
function deliver(id: string, t: Task) {
  c.receive(id, t.id, t.attempt, compute(t.payload), 2);
}
describe('coordinator lifecycle', () => {
  it('requires a ready device', () => {
    expect(() => c.start(config, 'pull')).toThrow(/No ready workers/);
  });
  it('assigns, validates and aggregates without double counting stale results', () => {
    const a = add('a');
    c.start(config, 'pull');
    let t = a.jobs[0];
    c.ack('a', t.id, t.attempt);
    deliver('a', t);
    deliver('a', t);
    expect(c.snapshot.job?.completed).toBe(1);
    deliver('a', a.jobs[1]);
    expect(c.snapshot.job?.status).toBe('completed');
    expect(c.snapshot.job?.result.count).toBe(2000);
    expect(c.snapshot.job?.nodes).toBe(1);
    expect(c.snapshot.job?.slots).toBe(1);
  });
  it('disconnect redistributes leases and ignores previous attempt', () => {
    const a = add('a'),
      b = add('b');
    c.start(config, 'round-robin');
    const t = a.jobs[0];
    c.disconnect('a');
    deliver('b', b.jobs[0]);
    const reassigned = b.jobs[1];
    expect(reassigned.id).toBe(t.id);
    expect(reassigned.attempt).toBe(2);
    deliver('a', t);
    expect(c.snapshot.job?.completed).toBe(1);
    deliver('b', reassigned);
    expect(c.snapshot.job?.completed).toBe(2);
    expect(c.snapshot.job?.reassigned).toBe(1);
  });
  it('invalid result requeues and stops after four failures', () => {
    const a = add('a');
    c.start(config, 'pull');
    for (let i = 0; i < 4; i++) {
      const t = a.jobs[i];
      c.receive('a', t.id, t.attempt, new ArrayBuffer(1), 0);
    }
    expect(c.snapshot.job?.status).toBe('failed');
    expect(c.snapshot.job?.failed).toBe(4);
  });
  it('cancellation releases busy slots and ignores late results', () => {
    const a = add('a');
    c.start(config, 'pull');
    const t = a.jobs[0];
    c.cancel();
    deliver('a', t);
    expect(c.snapshot.job?.status).toBe('cancelled');
    expect(c.snapshot.job?.completed).toBe(0);
    expect(c.snapshot.workers[0].active).toBe(0);
    expect(a.cancel).toHaveBeenCalled();
  });
  it('heartbeat expiry requeues remote work', () => {
    const a = add('a', false),
      b = add('b');
    c.start(config, 'round-robin');
    vi.advanceTimersByTime(18000);
    expect(c.snapshot.workers.find((x) => x.id === 'a')?.state).toBe('disconnected');
    deliver('b', b.jobs[0]);
    expect(b.jobs[1].attempt).toBe(2);
    deliver('b', b.jobs[1]);
    expect(c.snapshot.job?.status).toBe('completed');
  });
  it('paused worker does not receive reassigned tasks', () => {
    const a = add('a');
    c.change('a', 'paused');
    expect(() => c.start(config, 'pull')).toThrow();
    c.change('a', 'ready');
    c.start(config, 'pull');
    expect(a.jobs).toHaveLength(1);
  });
});

describe('checkpoint recovery', () => {
  it('restores validated task results and runs only remaining work', () => {
    const w = add('a');
    const meta = {
      id: 'saved-job',
      config,
      strategy: 'pull' as const,
      createdAt: 1,
      updatedAt: 2,
      validated: 1,
    };
    const p = { kind: 'montecarlo' as const, start: 0, count: 1000, seed: 42 };
    c.start(config, 'pull', {
      meta,
      results: [{ jobId: meta.id, taskId: 'saved-job:0', buffer: compute(p) }],
    });
    expect(c.snapshot.job?.restoredTasks).toBe(1);
    expect(c.snapshot.job?.completed).toBe(1);
    expect(w.jobs[0].id).toBe('saved-job:1');
    deliver('a', w.jobs[0]);
    expect(c.snapshot.job?.result.count).toBe(2000);
    expect(c.snapshot.job?.status).toBe('completed');
  });
  it('ignores corrupted checkpoint results and recomputes', () => {
    const w = add('a');
    const meta = {
      id: 'bad-job',
      config,
      strategy: 'pull' as const,
      createdAt: 1,
      updatedAt: 2,
      validated: 1,
    };
    c.start(config, 'pull', {
      meta,
      results: [{ jobId: meta.id, taskId: 'bad-job:0', buffer: new ArrayBuffer(1) }],
    });
    expect(c.snapshot.job?.restoredTasks).toBe(0);
    expect(w.jobs[0].id).toBe('bad-job:0');
  });
});
