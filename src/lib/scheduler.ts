import type { Task, WorkerInfo, Strategy } from './model';
export const eligible = (workers: WorkerInfo[]) =>
  workers.filter((w) => w.state === 'ready' && w.slots > w.active);
export function selectWorker(
  workers: WorkerInfo[],
  strategy: Strategy,
  cursor: number,
): WorkerInfo | undefined {
  const ready = eligible(workers);
  if (!ready.length) return;
  if (strategy === 'round-robin') {
    for (let i = 0; i < workers.length; i++) {
      const w = workers[(cursor + i) % workers.length];
      if (ready.includes(w)) return w;
    }
  }
  if (strategy === 'weighted')
    return ready.sort(
      (a, b) => b.rate / (b.active + 1) - a.rate / (a.active + 1) || a.id.localeCompare(b.id),
    )[0];
  return ready.sort(
    (a, b) =>
      a.active / a.slots - b.active / b.slots ||
      a.lastSeen - b.lastSeen ||
      a.id.localeCompare(b.id),
  )[0];
}
export function leaseDuration(t: Task, w: WorkerInfo) {
  const p = t.payload,
    weight =
      p.kind === 'fractal'
        ? p.w * p.h * p.iterations
        : p.kind === 'montecarlo'
          ? p.count
          : p.kind === 'primes'
            ? p.end - p.start + 1
            : p.rows * p.cols * p.size * 6;
  return Math.max(
    20000,
    Math.min(180000, Math.ceil((weight / Math.max(w.rate, 1000)) * 1000 * 12 + 10000)),
  );
}
export function median(values: number[]) {
  if (!values.length) return null;
  const n = [...values].sort((a, b) => a - b),
    m = Math.floor(n.length / 2);
  return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
}
