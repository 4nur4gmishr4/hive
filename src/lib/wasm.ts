import type { Payload } from './model';
import { compute, payloadValid } from './kernels';
import wasmUrl from './hive-kernels.wasm?url';
type Exports = {
  memory: WebAssembly.Memory;
  output_ptr: () => number;
  fractal: (
    x: number,
    y: number,
    w: number,
    h: number,
    width: number,
    height: number,
    iterations: number,
    cx: number,
    cy: number,
    zoom: number,
  ) => number;
  monte_carlo: (start: number, count: number, seed: number) => number;
};
let module: Exports | null = null;
let loading: Promise<boolean> | null = null;
export function initWasm() {
  return (loading ??= (async () => {
    try {
      const r = await fetch(wasmUrl);
      if (!r.ok) return false;
      const { instance } = await WebAssembly.instantiate(await r.arrayBuffer());
      module = instance.exports as unknown as Exports;
      return true;
    } catch {
      return false;
    }
  })());
}
export function createWasmCompute(m: Exports) {
  return (p: Payload): ArrayBuffer => {
    if (!payloadValid(p)) throw new Error('Invalid workload payload');
    if (p.kind === 'fractal') {
      const n = m.fractal(
        p.x,
        p.y,
        p.w,
        p.h,
        p.width,
        p.height,
        p.iterations,
        p.centerX,
        p.centerY,
        p.zoom,
      );
      if (n !== p.w * p.h * 4) throw new Error('WASM output size mismatch');
      return new Uint8Array(m.memory.buffer, m.output_ptr(), n).slice().buffer;
    }
    if (p.kind === 'montecarlo')
      return new Uint32Array([m.monte_carlo(p.start, p.count, p.seed), p.count]).buffer;
    return compute(p);
  };
}
export function computeAccelerated(p: Payload): ArrayBuffer {
  return module ? createWasmCompute(module)(p) : compute(p);
}
