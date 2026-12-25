import { describe, expect, it } from 'vitest';
import { cloneConfig, defaultConfig, partition, configError } from '../src/lib/model';
import type { Payload, WorkerInfo } from '../src/lib/model';
import { compute, payloadValid, validateResult, isPrime, matrixCell } from '../src/lib/kernels';
import { parseControl, VERSION } from '../src/lib/protocol';
import { selectWorker, median, leaseDuration } from '../src/lib/scheduler';
const payload = (kind: keyof typeof defaultConfig) =>
  partition('job', cloneConfig(defaultConfig[kind]))[0].payload;
function w(id: string, rate: number, active = 0, state: WorkerInfo['state'] = 'ready'): WorkerInfo {
  return {
    id,
    name: id,
    local: true,
    state,
    rate,
    slots: 2,
    active,
    completed: 0,
    failed: 0,
    bytes: 0,
    lastSeen: 0,
    capabilities: [],
    reportedMs: 0,
  };
}
describe('partition and kernels', () => {
  it('covers every odd-resolution pixel once', () => {
    const c = {
      kind: 'fractal' as const,
      params: {
        width: 129,
        height: 131,
        tile: 64,
        iterations: 40,
        centerX: 0,
        centerY: 0,
        zoom: 1,
      },
    };
    const tasks = partition('odd', c),
      pix = new Uint8Array(129 * 131);
    for (const t of tasks) {
      if (t.payload.kind !== 'fractal') throw Error();
      const p = t.payload;
      for (let y = p.y; y < p.y + p.h; y++)
        for (let x = p.x; x < p.x + p.w; x++) pix[y * 129 + x]++;
    }
    expect(pix.every((x) => x === 1)).toBe(true);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
  });
  it('rejects out-of-range configuration', () => {
    expect(
      configError({ kind: 'primes', params: { start: 100, end: 1, chunk: 1000 } }),
    ).not.toBeNull();
    expect(() =>
      partition('bad', { kind: 'matrix', params: { size: 1, block: 5, seed: 0 } }),
    ).toThrow();
  });
  it('handles a partial Monte Carlo chunk deterministically', () => {
    const t = partition('mc', {
      kind: 'montecarlo',
      params: { samples: 5001, chunk: 1000, seed: 7 },
    });
    expect(t).toHaveLength(6);
    const a = t.reduce((sum, t) => sum + new Uint32Array(compute(t.payload))[0], 0);
    const b = new Uint32Array(compute({ kind: 'montecarlo', start: 0, count: 5001, seed: 7 }))[0];
    expect(a).toBe(b);
    expect((a / 5001) * 4).toBeCloseTo(Math.PI, 0);
  });
  it('returns a known prime sequence including 2', () => {
    expect([...new Uint32Array(compute({ kind: 'primes', start: 0, end: 20 }))]).toEqual([
      2, 3, 5, 7, 11, 13, 17, 19,
    ]);
    expect(isPrime(1)).toBe(false);
    expect(isPrime(97)).toBe(true);
  });
  it('returns an empty prime segment', () => {
    expect(compute({ kind: 'primes', start: 48, end: 49 }).byteLength).toBe(0);
  });
  it('partitions matrix edges without overlap', () => {
    let t = partition('mx', { kind: 'matrix', params: { size: 19, block: 8, seed: 2 } });
    expect(t).toHaveLength(9);
    expect(
      t.reduce(
        (n, x) => (x.payload.kind === 'matrix' ? n + x.payload.rows * x.payload.cols : n),
        0,
      ),
    ).toBe(361);
    const p = t.at(-1)!.payload as Extract<Payload, { kind: 'matrix' }>;
    expect(new Float64Array(compute(p))[0]).toBe(matrixCell(p, p.row, p.col));
  });
  it('deterministic fractal tile bytes', () => {
    let p = payload('fractal');
    expect(new Uint8Array(compute(p))).toEqual(new Uint8Array(compute(p)));
    expect(validateResult(p, compute(p), true)).toBe(true);
  });
  it('rejects malformed payloads', () => {
    expect(payloadValid({ kind: 'fractal', width: 1e8 })).toBe(false);
    expect(() => compute({ kind: 'primes', start: 1, end: 999999999 })).toThrow();
    expect(payloadValid({ kind: 'montecarlo', start: 0, count: NaN, seed: 0 })).toBe(false);
  });
  it('rejects invalid Monte Carlo result bounds and wrong length', () => {
    const p = { kind: 'montecarlo' as const, start: 0, count: 4, seed: 1 };
    expect(validateResult(p, new Uint32Array([5, 4]).buffer)).toBe(false);
    expect(validateResult(p, new ArrayBuffer(12))).toBe(false);
    expect(validateResult(p, compute(p), true)).toBe(true);
  });
  it('rejects corrupt fractal data and alpha', () => {
    const p = payload('fractal'),
      b = compute(p);
    new Uint8Array(b)[3] = 0;
    expect(validateResult(p, b)).toBe(false);
    expect(validateResult(p, new ArrayBuffer(4))).toBe(false);
  });
  it('rejects duplicate and composite prime results', () => {
    const p = { kind: 'primes' as const, start: 2, end: 10 };
    expect(validateResult(p, new Uint32Array([2, 2]).buffer)).toBe(false);
    expect(validateResult(p, new Uint32Array([2, 4]).buffer)).toBe(false);
    expect(validateResult(p, new Uint32Array([2]).buffer, true)).toBe(false);
  });
  it('rejects NaN and out-of-bounds matrix values', () => {
    const p = { kind: 'matrix' as const, size: 8, row: 0, col: 0, rows: 1, cols: 1, seed: 3 };
    expect(validateResult(p, new Float64Array([NaN]).buffer)).toBe(false);
    expect(validateResult(p, new Float64Array([100]).buffer)).toBe(false);
    expect(validateResult(p, compute(p), true)).toBe(true);
  });
  it('100 reproducible randomized prime segments match independent trial division', () => {
    let s = 123;
    for (let i = 0; i < 100; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      let start = s % 20000,
        end = start + (s % 271);
      const expected = Array.from({ length: end - start + 1 }, (_, j) => j + start).filter(isPrime);
      expect([...new Uint32Array(compute({ kind: 'primes', start, end }))]).toEqual(expected);
    }
  });
});
describe('protocol and scheduler', () => {
  const msg = (x: object) => JSON.stringify({ version: VERSION, ...x });
  it('accepts valid task assignment and rejects arbitrary kernels', () => {
    expect(
      parseControl(
        msg({ type: 'TASK_ASSIGN', taskId: 'job:0', attempt: 1, payload: payload('montecarlo') }),
      )?.type,
    ).toBe('TASK_ASSIGN');
    expect(
      parseControl(
        msg({
          type: 'TASK_ASSIGN',
          taskId: 'x',
          attempt: 1,
          payload: { kind: 'eval', code: 'bad' },
        }),
      ),
    ).toBeNull();
  });
  it('rejects unsupported versions and malformed JSON', () => {
    expect(parseControl('{bad')).toBeNull();
    expect(parseControl(JSON.stringify({ version: 0, type: 'PAUSE' }))).toBeNull();
  });
  it('rejects oversized result declarations', () => {
    expect(
      parseControl(msg({ type: 'TASK_RESULT', taskId: 'x', attempt: 1, length: 800001, ms: 1 })),
    ).toBeNull();
    expect(
      parseControl(msg({ type: 'TASK_RESULT', taskId: 'x', attempt: 1, length: 0, ms: 1 }))?.type,
    ).toBe('TASK_RESULT');
  });
  it('rejects invalid worker capability and slot claims', () => {
    expect(
      parseControl(msg({ type: 'HELLO', name: 'Test', slots: 999, rate: 1, capabilities: [] })),
    ).toBeNull();
  });
  it('round robin moves to next worker', () => {
    expect(selectWorker([w('a', 1), w('b', 3)], 'round-robin', 1)?.id).toBe('b');
  });
  it('weighted chooses most measured capacity', () => {
    expect(selectWorker([w('a', 1), w('b', 100)], 'weighted', 0)?.id).toBe('b');
  });
  it('pull chooses lowest active slot ratio', () => {
    expect(selectWorker([w('a', 100, 1), w('b', 1, 0)], 'pull', 0)?.id).toBe('b');
  });
  it('all policies skip full, paused and disconnected workers', () => {
    for (const policy of ['round-robin', 'weighted', 'pull'] as const) {
      expect(
        selectWorker(
          [w('a', 100, 2), w('b', 100, 0, 'paused'), w('c', 100, 0, 'disconnected')],
          policy,
          0,
        ),
      ).toBeUndefined();
    }
  });
  it('leases bounded and median correct', () => {
    const t = partition('j', defaultConfig.fractal)[0];
    expect(leaseDuration(t, w('a', 1))).toBeGreaterThanOrEqual(20000);
    expect(leaseDuration(t, w('a', 1))).toBeLessThanOrEqual(180000);
    expect(median([1, 4, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
