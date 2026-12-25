/// <reference lib="webworker" />
import { computeAccelerated, initWasm } from './wasm';
import type { Payload } from './model';
const ctx = self as unknown as DedicatedWorkerGlobalScope;
const ready = initWasm();
ctx.onmessage = async (e: MessageEvent<{ id: string; payload: Payload }>) => {
  const { id, payload } = e.data;
  const accelerated = await ready;
  const start = performance.now();
  try {
    const result = computeAccelerated(payload);
    ctx.postMessage({ id, result, ms: performance.now() - start, accelerated }, [result]);
  } catch (error) {
    ctx.postMessage({ id, error: String(error) });
  }
};
