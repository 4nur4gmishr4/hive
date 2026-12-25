import type { Payload } from './model';
import { finite, integer } from './model';
export const MAX_RESULT_BYTES = 800_000;
export function payloadValid(p: unknown): p is Payload {
  if (!p || typeof p !== 'object') return false;
  const q = p as Payload;
  switch (q.kind) {
    case 'fractal':
      return (
        integer(q.width, 64, 4096) &&
        integer(q.height, 64, 4096) &&
        integer(q.x, 0, q.width - 1) &&
        integer(q.y, 0, q.height - 1) &&
        integer(q.w, 1, Math.min(256, q.width - q.x)) &&
        integer(q.h, 1, Math.min(256, q.height - q.y)) &&
        integer(q.iterations, 20, 3000) &&
        finite(q.centerX, -4, 4) &&
        finite(q.centerY, -4, 4) &&
        finite(q.zoom, 0.1, 1000000)
      );
    case 'montecarlo':
      return (
        integer(q.start, 0, 100000000) &&
        integer(q.count, 1, 1000000) &&
        q.start + q.count <= 100000000 &&
        integer(q.seed, 0, 4294967295)
      );
    case 'primes':
      return (
        integer(q.start, 0, 50000000) &&
        integer(q.end, q.start, 50000000) &&
        q.end - q.start < 200000
      );
    case 'matrix':
      return (
        integer(q.size, 8, 512) &&
        integer(q.row, 0, q.size - 1) &&
        integer(q.col, 0, q.size - 1) &&
        integer(q.rows, 1, Math.min(64, q.size - q.row)) &&
        integer(q.cols, 1, Math.min(64, q.size - q.col)) &&
        integer(q.seed, 0, 4294967295)
      );
    default:
      return false;
  }
}
export const mix = (x: number) => {
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 0;
};
export function pixel(p: Extract<Payload, { kind: 'fractal' }>, x: number, y: number): number {
  const scale = 3.2 / (p.width * p.zoom);
  const cx = p.centerX + (x - p.width / 2) * scale,
    cy = p.centerY + (y - p.height / 2) * scale;
  let a = 0,
    b = 0,
    n = 0;
  while (a * a + b * b <= 4 && n < p.iterations) {
    const t = a * a - b * b + cx;
    b = 2 * a * b + cy;
    a = t;
    n++;
  }
  return n;
}
export function color(n: number, max: number): [number, number, number, number] {
  if (n === max) return [6, 9, 8, 255];
  const t = Math.sqrt(n / max);
  return [Math.round(20 + 190 * t), Math.round(32 + 215 * t), Math.round(22 + 108 * t), 255];
}
export function matrixValue(seed: number, i: number, j: number, which: number): number {
  return (
    ((mix((seed ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(j + 1, 0x85ebca6b) ^ which) >>> 0) %
      2001) -
      1000) /
    1000
  );
}
export function matrixCell(p: Extract<Payload, { kind: 'matrix' }>, r: number, c: number) {
  let sum = 0;
  for (let k = 0; k < p.size; k++)
    sum += matrixValue(p.seed, r, k, 0x12345678) * matrixValue(p.seed, k, c, 0xabcdef01);
  return sum;
}
export function isPrime(n: number) {
  if (n < 2) return false;
  if (n % 2 === 0) return n === 2;
  for (let i = 3; i * i <= n; i += 2) if (n % i === 0) return false;
  return true;
}
export function compute(p: Payload): ArrayBuffer {
  if (!payloadValid(p)) throw new Error('Invalid workload payload');
  if (p.kind === 'fractal') {
    const a = new Uint8ClampedArray(p.w * p.h * 4);
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++)
        a.set(color(pixel(p, p.x + x, p.y + y), p.iterations), (y * p.w + x) * 4);
    return a.buffer;
  }
  if (p.kind === 'montecarlo') {
    let inside = 0;
    for (let i = p.start; i < p.start + p.count; i++) {
      let x = mix((Math.imul(i, 2) + p.seed) >>> 0) / 4294967296,
        y = mix((Math.imul(i, 2) + p.seed + 1) >>> 0) / 4294967296;
      if (x * x + y * y <= 1) inside++;
    }
    return new Uint32Array([inside, p.count]).buffer;
  }
  if (p.kind === 'primes') {
    const n = p.end - p.start + 1,
      mask = new Uint8Array(n);
    for (let k = 2; k * k <= p.end; k++)
      if (isPrime(k)) {
        const a = Math.max(k * k, Math.ceil(p.start / k) * k);
        for (let i = a; i <= p.end; i += k) mask[i - p.start] = 1;
      }
    const arr: number[] = [];
    for (let i = Math.max(2, p.start); i <= p.end; i++) if (!mask[i - p.start]) arr.push(i);
    return Uint32Array.from(arr).buffer;
  }
  const a = new Float64Array(p.rows * p.cols);
  for (let r = 0; r < p.rows; r++)
    for (let c = 0; c < p.cols; c++) a[r * p.cols + c] = matrixCell(p, p.row + r, p.col + c);
  return a.buffer;
}
export function validateResult(p: Payload, b: ArrayBuffer, verify = false): boolean {
  if (!(b instanceof ArrayBuffer) || b.byteLength > MAX_RESULT_BYTES) return false;
  if (p.kind === 'fractal') {
    if (b.byteLength !== p.w * p.h * 4) return false;
    const u = new Uint8Array(b);
    for (let i = 3; i < u.length; i += 4) if (u[i] !== 255) return false;
    if (verify) {
      const actual = new Uint8Array(compute(p));
      return actual.every((v, i) => u[i] === v);
    }
    return true;
  }
  if (p.kind === 'montecarlo') {
    if (b.byteLength !== 8) return false;
    const [n, c] = new Uint32Array(b);
    return c === p.count && n <= c && (!verify || new Uint32Array(compute(p))[0] === n);
  }
  if (p.kind === 'primes') {
    if (b.byteLength % 4 || b.byteLength / 4 > p.end - p.start + 1) return false;
    const n = new Uint32Array(b);
    let prev = p.start - 1;
    for (const x of n) {
      if (x <= prev || x < 2 || x > p.end || !isPrime(x)) return false;
      prev = x;
    }
    if (verify) {
      const actual = new Uint32Array(compute(p));
      return actual.length === n.length && actual.every((v, i) => v === n[i]);
    }
    return true;
  }
  if (b.byteLength !== p.rows * p.cols * 8) return false;
  const n = new Float64Array(b);
  if (!n.every((v) => Number.isFinite(v) && Math.abs(v) <= p.size + 1e-9)) return false;
  if (verify) {
    const a = new Float64Array(compute(p));
    return a.every((v, i) => Math.abs(v - n[i]) < 1e-9);
  }
  return true;
}
