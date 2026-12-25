import type { Payload } from './model';
import { MAX_RESULT_BYTES, payloadValid } from './kernels';
export const VERSION = 1,
  CHUNK = 16 * 1024,
  HIGH_WATER = 512 * 1024;
export type Control =
  | { type: 'HELLO'; name: string; slots: number; rate: number; capabilities: string[] }
  | { type: 'WELCOME' }
  | { type: 'HEARTBEAT'; time: number }
  | { type: 'TASK_ASSIGN'; taskId: string; attempt: number; payload: Payload }
  | { type: 'TASK_ACK'; taskId: string; attempt: number }
  | { type: 'TASK_RESULT'; taskId: string; attempt: number; length: number; ms: number }
  | { type: 'TASK_ERROR'; taskId: string; attempt: number; message: string }
  | { type: 'TASK_CANCEL'; taskId: string; attempt: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'DISCONNECT' };
export type ResultHeader = Extract<Control, { type: 'TASK_RESULT' }>;
export function parseControl(data: string): Control | null {
  if (data.length > 16384) return null;
  try {
    const p = JSON.parse(data);
    if (!p || p.version !== VERSION) return null;
    const task =
      typeof p.taskId === 'string' &&
      p.taskId.length < 128 &&
      Number.isInteger(p.attempt) &&
      p.attempt > 0 &&
      p.attempt <= 10;
    switch (p.type) {
      case 'HELLO':
        return typeof p.name === 'string' &&
          p.name.length <= 64 &&
          Number.isInteger(p.slots) &&
          p.slots >= 1 &&
          p.slots <= 4 &&
          Number.isFinite(p.rate) &&
          p.rate >= 0 &&
          p.rate <= 1e9 &&
          Array.isArray(p.capabilities) &&
          p.capabilities.length <= 8 &&
          p.capabilities.every((v: unknown) => typeof v === 'string' && v.length <= 48)
          ? p
          : null;
      case 'WELCOME':
      case 'PAUSE':
      case 'RESUME':
      case 'DISCONNECT':
        return p;
      case 'HEARTBEAT':
        return Number.isFinite(p.time) ? p : null;
      case 'TASK_ASSIGN':
        return task && payloadValid(p.payload) ? p : null;
      case 'TASK_ACK':
      case 'TASK_CANCEL':
        return task ? p : null;
      case 'TASK_ERROR':
        return task && typeof p.message === 'string' && p.message.length <= 200 ? p : null;
      case 'TASK_RESULT':
        return task &&
          Number.isInteger(p.length) &&
          p.length >= 0 &&
          p.length <= MAX_RESULT_BYTES &&
          Number.isFinite(p.ms) &&
          p.ms >= 0 &&
          p.ms <= 3600000
          ? p
          : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}
export interface DataChannel {
  readyState: RTCDataChannelState;
  binaryType: BinaryType;
  bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  onmessage: ((event: MessageEvent) => void) | null;
  onopen: ((event: Event) => void) | null;
  onclose: ((event: Event) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(): void;
}
export class Wire {
  private incoming: { header: ResultHeader; buffer: Uint8Array; offset: number } | null = null;
  private outbound: Promise<void> = Promise.resolve();
  constructor(
    private dc: DataChannel,
    private onControl: (c: Control) => void,
    private onResult: (h: ResultHeader, b: ArrayBuffer) => void,
    private onFault: (m: string) => void,
  ) {
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = HIGH_WATER / 2;
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const m = parseControl(e.data);
        if (!m) {
          onFault('Malformed control message');
          return;
        }
        if (m.type === 'TASK_RESULT') {
          if (this.incoming) {
            onFault('Overlapping binary frames');
            dc.close();
            return;
          }
          if (m.length === 0) {
            onResult(m, new ArrayBuffer(0));
            return;
          }
          this.incoming = { header: m, buffer: new Uint8Array(m.length), offset: 0 };
        } else onControl(m);
      } else if (e.data instanceof ArrayBuffer) {
        const p = this.incoming;
        if (!p || e.data.byteLength > CHUNK || p.offset + e.data.byteLength > p.buffer.length) {
          onFault('Unexpected binary frame');
          dc.close();
          return;
        }
        p.buffer.set(new Uint8Array(e.data), p.offset);
        p.offset += e.data.byteLength;
        if (p.offset === p.buffer.length) {
          this.incoming = null;
          onResult(p.header, p.buffer.buffer as ArrayBuffer);
        }
      } else {
        onFault('Unsupported binary frame');
      }
    };
  }
  send(c: Control) {
    if (this.dc.readyState !== 'open') throw new Error('Data channel closed');
    this.dc.send(JSON.stringify({ version: VERSION, ...c }));
  }
  result(header: ResultHeader, b: ArrayBuffer) {
    const task = this.outbound.then(async () => {
      this.send(header);
      for (let i = 0; i < b.byteLength; i += CHUNK) {
        while (this.dc.bufferedAmount > HIGH_WATER) {
          if (this.dc.readyState !== 'open') throw new Error('Channel closed');
          await new Promise((r) => setTimeout(r, 8));
        }
        this.dc.send(b.slice(i, i + CHUNK));
      }
    });
    this.outbound = task.catch(() => {});
    return task;
  }
}
