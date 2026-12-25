export type Workload = 'fractal' | 'montecarlo' | 'primes' | 'matrix';
export type Strategy = 'round-robin' | 'weighted' | 'pull';
export type Params = {
  fractal: {
    width: number;
    height: number;
    tile: number;
    iterations: number;
    centerX: number;
    centerY: number;
    zoom: number;
  };
  montecarlo: { samples: number; chunk: number; seed: number };
  primes: { start: number; end: number; chunk: number };
  matrix: { size: number; block: number; seed: number };
};
export type JobConfig = { [K in Workload]: { kind: K; params: Params[K] } }[Workload];
export type Payload =
  | {
      kind: 'fractal';
      x: number;
      y: number;
      w: number;
      h: number;
      width: number;
      height: number;
      iterations: number;
      centerX: number;
      centerY: number;
      zoom: number;
    }
  | { kind: 'montecarlo'; start: number; count: number; seed: number }
  | { kind: 'primes'; start: number; end: number }
  | {
      kind: 'matrix';
      row: number;
      col: number;
      rows: number;
      cols: number;
      size: number;
      seed: number;
    };
export type Status = 'pending' | 'assigned' | 'running' | 'validated' | 'failed';
export interface Task {
  id: string;
  jobId: string;
  payload: Payload;
  status: Status;
  worker: string | null;
  attempt: number;
  lease: number;
  assignedAt: number;
  doneAt: number;
  bytes: number;
  preferred?: string;
}
export interface WorkerInfo {
  id: string;
  name: string;
  local: boolean;
  state: 'ready' | 'paused' | 'disconnected' | 'benchmarking';
  rate: number;
  latency: number;
  slots: number;
  active: number;
  completed: number;
  failed: number;
  bytes: number;
  lastSeen: number;
  capabilities: string[];
  reportedMs: number;
}
export interface JobSnapshot {
  id: string;
  config: JobConfig;
  strategy: Strategy;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  startedAt: number;
  endedAt: number;
  tasks: Task[];
  completed: number;
  reassigned: number;
  failed: number;
  bytes: number;
  networkBytes: number;
  computeMs: number;
  schedulingMs: number;
  taskLatencyMs: number;
  idleSlotMs: number;
  error: string | null;
  nodes: number;
  slots: number;
  restoredTasks: number;
  result: ResultSummary;
}
export interface ResultSummary {
  count: number;
  estimate: number | null;
  matrixChecksum: number | null;
  convergence: { samples: number; value: number }[];
  primes: number[];
}
export interface EventRecord {
  time: number;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
}
export const workloadNames: Record<Workload, string> = {
  fractal: 'Mandelbrot',
  montecarlo: 'Monte Carlo π',
  primes: 'Prime sieve',
  matrix: 'Matrix product',
};
export const defaultConfig: Record<Workload, JobConfig> = {
  fractal: {
    kind: 'fractal',
    params: {
      width: 1024,
      height: 768,
      tile: 128,
      iterations: 320,
      centerX: -0.5,
      centerY: 0,
      zoom: 1,
    },
  },
  montecarlo: { kind: 'montecarlo', params: { samples: 4000000, chunk: 250000, seed: 42 } },
  primes: { kind: 'primes', params: { start: 2, end: 1000000, chunk: 100000 } },
  matrix: { kind: 'matrix', params: { size: 128, block: 32, seed: 42 } },
};
export const strategyNames: Record<Strategy, string> = {
  'round-robin': 'Round robin',
  weighted: 'Performance weighted',
  pull: 'Dynamic pull',
};
export function cloneConfig(c: JobConfig): JobConfig {
  return JSON.parse(JSON.stringify(c)) as JobConfig;
}
export function integer(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max;
}
export function finite(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
}
export function configError(c: JobConfig): string | null {
  const { kind, params: p } = c;
  if (kind === 'fractal') {
    const q = p as Params['fractal'];
    if (
      !integer(q.width, 64, 4096) ||
      !integer(q.height, 64, 4096) ||
      !integer(q.tile, 32, 256) ||
      !integer(q.iterations, 20, 3000) ||
      !finite(q.centerX, -4, 4) ||
      !finite(q.centerY, -4, 4) ||
      !finite(q.zoom, 0.1, 1000000)
    )
      return 'Resolution 64–4096 px; tile 32–256; iterations 20–3000; zoom 0.1–1M.';
    if (Math.ceil(q.width / q.tile) * Math.ceil(q.height / q.tile) > 4096)
      return 'Use larger tiles to keep the task count below 4096.';
  } else if (kind === 'montecarlo') {
    const q = p as Params['montecarlo'];
    if (
      !integer(q.samples, 1000, 100000000) ||
      !integer(q.chunk, 1000, 1000000) ||
      !integer(q.seed, 0, 4294967295) ||
      Math.ceil(q.samples / q.chunk) > 4096
    )
      return 'Samples 1K–100M; chunk 1K–1M; seed unsigned 32-bit; max 4096 tasks.';
  } else if (kind === 'primes') {
    const q = p as Params['primes'];
    if (
      !integer(q.start, 0, 50000000) ||
      !integer(q.end, q.start, 50000000) ||
      q.end - q.start > 10000000 ||
      !integer(q.chunk, 1000, 200000) ||
      Math.ceil((q.end - q.start + 1) / q.chunk) > 4096
    )
      return 'Use 0–50M, span at most 10M, chunks 1K–200K.';
  } else if (kind === 'matrix') {
    const q = p as Params['matrix'];
    if (!integer(q.size, 8, 512) || !integer(q.block, 8, 64) || !integer(q.seed, 0, 4294967295))
      return 'Matrix size 8–512; block 8–64; seed unsigned 32-bit.';
  } else return 'Unknown workload.';
  return null;
}
export function partition(id: string, c: JobConfig): Task[] {
  const error = configError(c);
  if (error) throw new Error(error);
  const out: Payload[] = [];
  if (c.kind === 'fractal') {
    const p = c.params;
    for (let y = 0; y < p.height; y += p.tile)
      for (let x = 0; x < p.width; x += p.tile)
        out.push({
          kind: c.kind,
          x,
          y,
          w: Math.min(p.tile, p.width - x),
          h: Math.min(p.tile, p.height - y),
          width: p.width,
          height: p.height,
          iterations: p.iterations,
          centerX: p.centerX,
          centerY: p.centerY,
          zoom: p.zoom,
        });
  } else if (c.kind === 'montecarlo') {
    const p = c.params;
    for (let start = 0; start < p.samples; start += p.chunk)
      out.push({ kind: c.kind, start, count: Math.min(p.chunk, p.samples - start), seed: p.seed });
  } else if (c.kind === 'primes') {
    const p = c.params;
    for (let start = p.start; start <= p.end; start += p.chunk)
      out.push({ kind: c.kind, start, end: Math.min(p.end, start + p.chunk - 1) });
  } else {
    const p = c.params;
    for (let row = 0; row < p.size; row += p.block)
      for (let col = 0; col < p.size; col += p.block)
        out.push({
          kind: c.kind,
          row,
          col,
          rows: Math.min(p.block, p.size - row),
          cols: Math.min(p.block, p.size - col),
          size: p.size,
          seed: p.seed,
        });
  }
  return out.map((payload, i) => ({
    id: `${id}:${i}`,
    jobId: id,
    payload,
    status: 'pending',
    worker: null,
    attempt: 0,
    lease: 0,
    assignedAt: 0,
    doneAt: 0,
    bytes: 0,
  }));
}
