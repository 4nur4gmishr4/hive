import type { Payload } from './model';
type Request = {
  id: string;
  payload: Payload;
  resolve: (r: { buffer: ArrayBuffer; ms: number }) => void;
  reject: (reason: Error) => void;
};
type Slot = { worker: Worker; request: Request | null };
export class Pool {
  private slots: Slot[] = [];
  private queue: Request[] = [];
  private closed = false;
  private serial = 0;
  constructor(public readonly size: number) {
    for (let i = 0; i < size; i++) this.slots.push(this.spawn());
  }
  private spawn(): Slot {
    const slot: Slot = {
      worker: new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' }),
      request: null,
    };
    slot.worker.onmessage = (e) => {
      const r = slot.request;
      if (!r || e.data.id !== r.id) return;
      slot.request = null;
      if (e.data.error) r.reject(new Error(e.data.error));
      else r.resolve({ buffer: e.data.result, ms: e.data.ms });
      this.drain();
    };
    slot.worker.onerror = () => {
      slot.request?.reject(new Error('Worker crashed'));
      slot.worker.terminate();
      const index = this.slots.indexOf(slot);
      if (!this.closed && index >= 0) this.slots[index] = this.spawn();
      this.drain();
    };
    return slot;
  }
  run(
    payload: Payload,
    id = `local-${++this.serial}`,
  ): Promise<{ buffer: ArrayBuffer; ms: number }> {
    if (this.closed) return Promise.reject(new Error('Pool closed'));
    return new Promise((resolve, reject) => {
      this.queue.push({ id, payload, resolve, reject });
      this.drain();
    });
  }
  private drain() {
    if (this.closed) return;
    for (const s of this.slots) {
      if (s.request || !this.queue.length) continue;
      s.request = this.queue.shift()!;
      s.worker.postMessage({ id: s.request.id, payload: s.request.payload });
    }
  }
  cancel(id: string) {
    this.queue = this.queue.filter((x) => {
      if (x.id !== id) return true;
      x.reject(new Error('Cancelled'));
      return false;
    });
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.request?.id !== id) continue;
      s.request.reject(new Error('Cancelled'));
      s.worker.terminate();
      this.slots[i] = this.spawn();
    }
    this.drain();
  }
  close() {
    this.closed = true;
    for (const s of this.slots) {
      s.request?.reject(new Error('Pool closed'));
      s.worker.terminate();
    }
    for (const r of this.queue) r.reject(new Error('Pool closed'));
    this.queue = [];
  }
}
export function localSlots() {
  return Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
}
export async function benchmark(pool: Pool) {
  const count = 400000;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: pool.size }, (_, i) =>
      pool.run({ kind: 'montecarlo', start: i * count, count, seed: 42 }),
    ),
  );
  return Math.round(((count * pool.size) / Math.max(1, performance.now() - start)) * 1000);
}
