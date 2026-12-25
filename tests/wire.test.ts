import { describe, expect, it, vi } from 'vitest';
import { Wire, CHUNK, parseControl } from '../src/lib/protocol';
import type { DataChannel, ResultHeader } from '../src/lib/protocol';
class Channel implements DataChannel {
  readyState: RTCDataChannelState = 'open';
  binaryType: BinaryType = 'arraybuffer';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  onclose: ((e: Event) => void) | null = null;
  sent: (string | ArrayBuffer)[] = [];
  remote: Channel | null = null;
  send(data: string | ArrayBuffer) {
    this.sent.push(data);
    this.remote?.onmessage?.(new MessageEvent('message', { data }));
  }
  close() {
    this.readyState = 'closed';
  }
}
const header = (length: number): ResultHeader => ({
  type: 'TASK_RESULT',
  taskId: 'job:0',
  attempt: 1,
  length,
  ms: 3,
});
describe('wire frame contract', () => {
  it('reassembles a multi-chunk binary result without loss', async () => {
    const a = new Channel(),
      b = new Channel();
    a.remote = b;
    const received = vi.fn(),
      fault = vi.fn();
    const sender = new Wire(a, vi.fn(), vi.fn(), vi.fn());
    new Wire(b, vi.fn(), received, fault);
    const buffer = Uint8Array.from({ length: CHUNK * 2 + 33 }, (_, i) => i % 251).buffer;
    await sender.result(header(buffer.byteLength), buffer);
    expect(a.sent).toHaveLength(4);
    expect(new Uint8Array(received.mock.calls[0][1])).toEqual(new Uint8Array(buffer));
    expect(fault).not.toHaveBeenCalled();
  });
  it('delivers zero-byte results as valid frames', async () => {
    const a = new Channel(),
      b = new Channel();
    a.remote = b;
    const received = vi.fn();
    new Wire(b, vi.fn(), received, vi.fn());
    await new Wire(a, vi.fn(), vi.fn(), vi.fn()).result(header(0), new ArrayBuffer(0));
    expect(received.mock.calls[0][1].byteLength).toBe(0);
  });
  it('rejects unexpected binary without header', () => {
    const a = new Channel(),
      fault = vi.fn();
    new Wire(a, vi.fn(), vi.fn(), fault);
    a.onmessage?.(new MessageEvent('message', { data: new ArrayBuffer(1) }));
    expect(fault).toHaveBeenCalled();
    expect(a.readyState).toBe('closed');
  });
  it('rejects binary exceeding declared size', () => {
    const a = new Channel(),
      fault = vi.fn();
    new Wire(a, vi.fn(), vi.fn(), fault);
    a.onmessage?.(
      new MessageEvent('message', { data: JSON.stringify({ version: 1, ...header(1) }) }),
    );
    a.onmessage?.(new MessageEvent('message', { data: new ArrayBuffer(2) }));
    expect(fault).toHaveBeenCalled();
    expect(a.readyState).toBe('closed');
  });
  it('rejects overlapping result headers', () => {
    const a = new Channel(),
      fault = vi.fn();
    new Wire(a, vi.fn(), vi.fn(), fault);
    const data = JSON.stringify({ version: 1, ...header(8) });
    a.onmessage?.(new MessageEvent('message', { data }));
    a.onmessage?.(new MessageEvent('message', { data }));
    expect(a.readyState).toBe('closed');
  });
  it('rejects oversized malformed control and negative timing', () => {
    expect(parseControl('x'.repeat(20000))).toBeNull();
    expect(parseControl(JSON.stringify({ version: 1, ...header(1), ms: -1 }))).toBeNull();
  });
  it('serializes overlapping outbound results', async () => {
    const a = new Channel(),
      b = new Channel(),
      received = vi.fn();
    a.remote = b;
    new Wire(b, vi.fn(), received, vi.fn());
    const sender = new Wire(a, vi.fn(), vi.fn(), vi.fn());
    await Promise.all([
      sender.result(header(1), new Uint8Array([5]).buffer),
      sender.result({ ...header(1), taskId: 'job:1' }, new Uint8Array([7]).buffer),
    ]);
    expect(received.mock.calls.map((c) => [c[0].taskId, new Uint8Array(c[1])[0]])).toEqual([
      ['job:0', 5],
      ['job:1', 7],
    ]);
  });
});
