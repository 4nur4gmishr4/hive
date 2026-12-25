import { describe, expect, it, vi } from 'vitest';
import { WorkerSession } from '../src/lib/session';
import type { Control } from '../src/lib/protocol';

type WorkerInternals = {
  active: Set<string>;
  cancelled: Set<string>;
  pool: { cancel: (key: string) => void };
  control: (message: Control) => void;
  closed: boolean;
};

describe('worker cancellation resource bounds', () => {
  it('ignores cancellation for unknown or previously finished tasks', () => {
    const worker = new WorkerSession() as unknown as WorkerInternals;
    worker.pool = { cancel: vi.fn() };
    for (let i = 0; i < 1000; i++) {
      worker.control({ type: 'TASK_CANCEL', taskId: 'unknown:' + i, attempt: 1 });
    }
    expect(worker.cancelled.size).toBe(0);
    expect(worker.pool.cancel).not.toHaveBeenCalled();
  });

  it('cancels an active assignment only once and ignores closed-session traffic', () => {
    const worker = new WorkerSession() as unknown as WorkerInternals;
    worker.pool = { cancel: vi.fn() };
    worker.active.add('job:0:1');
    const cancellation = { type: 'TASK_CANCEL', taskId: 'job:0', attempt: 1 } as const;
    worker.control(cancellation);
    worker.control(cancellation);
    expect(worker.cancelled.size).toBe(1);
    expect(worker.active.size).toBe(0);
    expect(worker.pool.cancel).toHaveBeenCalledExactlyOnceWith('job:0:1');
    worker.closed = true;
    worker.active.add('job:1:1');
    worker.control({ type: 'TASK_CANCEL', taskId: 'job:1', attempt: 1 });
    expect(worker.pool.cancel).toHaveBeenCalledTimes(1);
  });
});
