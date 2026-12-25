import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createWasmCompute } from '../src/lib/wasm';
import { compute } from '../src/lib/kernels';
import type { Payload } from '../src/lib/model';
let accelerated: ReturnType<typeof createWasmCompute>;
beforeAll(async () => {
  const bytes = readFileSync(new URL('../src/lib/hive-kernels.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes);
  accelerated = createWasmCompute(instance.exports as never);
});
describe('Rust/WASM parity', () => {
  it('Mandelbrot matches TypeScript across 20 seeded tile configurations', () => {
    for (let i = 0; i < 20; i++) {
      const p: Payload = {
        kind: 'fractal',
        x: i % 7,
        y: i % 5,
        w: 33,
        h: 29,
        width: 129,
        height: 131,
        iterations: 20 + i * 10,
        centerX: -0.5 + (i % 3) * 0.07,
        centerY: (i % 4) * 0.05,
        zoom: 1 + i / 8,
      };
      expect(new Uint8Array(accelerated(p))).toEqual(new Uint8Array(compute(p)));
    }
  });
  it('Monte Carlo matches 100 seeded ranges exactly', () => {
    for (let i = 0; i < 100; i++) {
      const p: Payload = {
        kind: 'montecarlo',
        start: i * 113,
        count: 1000 + i,
        seed: (Math.imul(i, 1664525) + 42) >>> 0,
      };
      expect(new Uint32Array(accelerated(p))).toEqual(new Uint32Array(compute(p)));
    }
  });
  it('unsupported kernels use the reference implementation', () => {
    const p: Payload = { kind: 'primes', start: 90, end: 140 };
    expect(new Uint32Array(accelerated(p))).toEqual(new Uint32Array(compute(p)));
  });
});
