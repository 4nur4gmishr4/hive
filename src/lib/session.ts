import { writable } from 'svelte/store';
import { Coordinator, workerInfo } from './coordinator';
import { Pool, benchmark, localSlots } from './pool';
import { Peer, Signaler, RelayChannel } from './network';
import type { SignalMessage } from './network';
import { Wire } from './protocol';
import type { Control, DataChannel } from './protocol';
import type { Task } from './model';
export const capabilities = () => [
  'Web Workers',
  ...(typeof WebAssembly === 'object' ? ['WebAssembly'] : []),
  ...(typeof RTCPeerConnection === 'function' ? ['WebRTC'] : []),
];
const ice = (stun: string): RTCIceServer[] => {
  const v = stun.trim();
  if (!v) return [];
  if (!/^stuns?:[a-zA-Z0-9.\-\[\]:]+$/.test(v)) throw new Error('Invalid STUN endpoint');
  return [{ urls: v }];
};
export class HostSession {
  readonly engine = new Coordinator();
  private pool: Pool | null = null;
  private signaler: Signaler | null = null;
  private peers = new Map<string, Peer>();
  private relays = new Map<string, RelayChannel>();
  private wires = new Map<string, Wire>();
  private timers = new Map<string, number>();
  private closed = false;
  private code = '';
  private handshake = new Map<string, number>();
  async local(slots = localSlots()) {
    if (this.pool) return;
    const pool = new Pool(slots);
    this.pool = pool;
    this.engine.log('Benchmarking host compute');
    try {
      const rate = await benchmark(pool);
      if (this.closed || this.pool !== pool) return;
      this.engine.add(workerInfo('host', 'Host device', true, slots, rate, capabilities()), {
        assign: (t) => {
          const id = t.id,
            attempt = t.attempt;
          this.engine.ack('host', id, attempt);
          void pool
            .run(t.payload, id + ':' + attempt)
            .then((r) => this.engine.receive('host', id, attempt, r.buffer, r.ms))
            .catch((e) => this.engine.fail('host', id, attempt, String(e)));
        },
        cancel: (t) => pool.cancel(t.id + ':' + t.attempt),
      });
    } catch (e) {
      if (this.pool === pool) {
        this.pool = null;
        pool.close();
        this.engine.setError(String(e));
      }
    }
  }
  disableLocal() {
    if (!this.pool) return;
    const pool = this.pool;
    this.pool = null;
    this.engine.disconnect('host');
    pool.close();
  }
  async connect(url: string, stun: string, relay = false) {
    if (this.signaler) throw new Error('Cluster already created');
    this.engine.setConnection('', 'Connecting');
    try {
      const s = new Signaler(
        url,
        (m) => this.handle(m, stun),
        () => {
          if (!this.closed) {
            this.engine.setConnection(this.code, 'Signaling offline · direct peers may remain');
            for (const peer of [...this.relays.keys()]) this.drop(peer);
          }
        },
      );
      this.signaler = s;
      await s.ready();
      s.send({ type: 'create', relay });
    } catch (e) {
      this.signaler?.close();
      this.signaler = null;
      this.engine.setConnection('', 'Local only');
      throw e;
    }
  }
  private handle(m: SignalMessage, stun: string) {
    if (m.type === 'created') {
      this.code = m.code!;
      this.engine.setConnection(this.code, m.relay ? 'Relay online' : 'Online');
      this.engine.log('Cluster created · waiting for devices', 'success');
    } else if (m.type === 'peer-joined' && m.peer) {
      const id = m.peer;
      if (m.relay && this.signaler) {
        const ch = new RelayChannel(this.signaler, id);
        this.relays.set(id, ch);
        this.channel(id, ch);
        return;
      }
      const p = new Peer(
        (signal) => this.signaler?.send({ type: 'signal', to: id, signal }),
        (dc) => this.channel(id, dc),
        (s) => {
          if (s === 'failed' || s === 'closed') this.drop(id);
        },
        ice(stun),
      );
      this.peers.set(id, p);
      this.handshake.set(
        id,
        window.setTimeout(() => {
          this.engine.log('Peer negotiation timed out; check network/STUN settings', 'warning');
          this.drop(id);
        }, 25000),
      );
      void p.offer().catch((e) => {
        this.engine.log(String(e), 'error');
        this.drop(id);
      });
    } else if (m.type === 'relay' && m.from && typeof m.frame === 'string')
      this.relays.get(m.from)?.deliver(m.frame, !!m.binary);
    else if (m.type === 'signal' && m.from && m.signal) {
      const p = this.peers.get(m.from);
      if (p)
        void p
          .signal(m.signal)
          .catch((e) => this.engine.log('ICE negotiation: ' + String(e), 'warning'));
    } else if (m.type === 'peer-left' && m.peer) this.drop(m.peer);
    else if (m.type === 'error') {
      this.engine.setError(m.message || 'Signaling error');
    }
  }
  private channel(id: string, dc: DataChannel) {
    let hasHello = false;
    const wire = new Wire(
      dc,
      (c) => {
        if (c.type === 'HELLO' && !hasHello) {
          hasHello = true;
          wire.send({ type: 'WELCOME' });
          this.engine.add(workerInfo(id, c.name, false, c.slots, c.rate, c.capabilities), {
            assign: (t) =>
              wire.send({
                type: 'TASK_ASSIGN',
                taskId: t.id,
                attempt: t.attempt,
                payload: t.payload,
              }),
            cancel: (t) => wire.send({ type: 'TASK_CANCEL', taskId: t.id, attempt: t.attempt }),
          });
        } else if (!hasHello) return;
        else if (c.type === 'TASK_ACK') this.engine.ack(id, c.taskId, c.attempt);
        else if (c.type === 'TASK_ERROR') this.engine.fail(id, c.taskId, c.attempt, c.message);
        else if (c.type === 'HEARTBEAT') this.engine.touch(id, Math.max(0, Date.now() - c.time));
        else if (c.type === 'PAUSE') this.engine.change(id, 'paused');
        else if (c.type === 'RESUME') this.engine.change(id, 'ready');
        else if (c.type === 'DISCONNECT') this.drop(id);
      },
      (h, b) => {
        if (hasHello) this.engine.receive(id, h.taskId, h.attempt, b, h.ms);
      },
      (m) => this.engine.log(m, 'warning'),
    );
    this.wires.set(id, wire);
    dc.onopen = () => {
      clearTimeout(this.handshake.get(id));
      this.handshake.delete(id);
      this.timers.set(
        id,
        window.setInterval(() => {
          try {
            wire.send({ type: 'HEARTBEAT', time: Date.now() });
          } catch {
            this.drop(id);
          }
        }, 4000),
      );
    };
    dc.onclose = () => this.drop(id);
  }
  private drop(id: string) {
    const p = this.peers.get(id),
      relay = this.relays.get(id);
    if (!p && !relay && !this.wires.has(id)) return;
    this.relays.delete(id);
    this.peers.delete(id);
    this.wires.delete(id);
    clearTimeout(this.handshake.get(id));
    this.handshake.delete(id);
    clearInterval(this.timers.get(id));
    this.timers.delete(id);
    this.engine.disconnect(id);
    p?.close();
    relay?.close();
  }
  close() {
    this.closed = true;
    this.signaler?.close();
    for (const id of new Set([...this.peers.keys(), ...this.relays.keys()])) this.drop(id);
    this.pool?.close();
    this.engine.close();
  }
}
export interface WorkerState {
  status: string;
  name: string;
  rate: number;
  slots: number;
  active: number;
  completed: number;
  failed: number;
  bytes: number;
  elapsed: number;
  paused: boolean;
  error: string | null;
  tasks: string[];
}
export class WorkerSession {
  readonly store = writable<WorkerState>({
    status: 'Preparing',
    name: '',
    rate: 0,
    slots: 1,
    active: 0,
    completed: 0,
    failed: 0,
    bytes: 0,
    elapsed: 0,
    paused: false,
    error: null,
    tasks: [],
  });
  private state: WorkerState = {
    status: 'Preparing',
    name: '',
    rate: 0,
    slots: 1,
    active: 0,
    completed: 0,
    failed: 0,
    bytes: 0,
    elapsed: 0,
    paused: false,
    error: null,
    tasks: [],
  };
  private pool: Pool | null = null;
  private signaler: Signaler | null = null;
  private peer: Peer | null = null;
  private relay: RelayChannel | null = null;
  private wire: Wire | null = null;
  private closed = false;
  private active = new Set<string>();
  private cancelled = new Set<string>();
  private started = Date.now();
  private timer = 0;
  private connectTimer = 0;
  private patch(p: Partial<WorkerState>) {
    this.state = {
      ...this.state,
      ...p,
      tasks: [...this.active],
      active: this.active.size,
      elapsed: Date.now() - this.started,
    };
    this.store.set(this.state);
  }
  async join(url: string, code: string, name: string, slots: number, stun: string, relay = false) {
    this.patch({ status: 'Benchmarking', name, slots });
    try {
      const pool = new Pool(slots);
      this.pool = pool;
      const rate = await benchmark(pool);
      if (this.closed) return;
      this.patch({ status: 'Connecting', rate });
      const s = new Signaler(
        url,
        (m) => this.handle(m, stun),
        () => {
          if (!this.closed && (this.relay || !this.wire)) this.lost('Signaling connection closed');
        },
      );
      this.signaler = s;
      await s.ready();
      s.send({ type: 'join', code, relay });
      this.connectTimer = window.setTimeout(
        () => this.lost('Peer negotiation timed out. Check signaling, network and STUN settings.'),
        25000,
      );
    } catch (e) {
      this.patch({ status: 'Error', error: String(e) });
      this.pool?.close();
      this.signaler?.close();
    }
  }
  private handle(m: SignalMessage, stun: string) {
    if (m.type === 'joined' && m.host) {
      const host = m.host;
      if (m.relay && this.signaler) {
        this.relay = new RelayChannel(this.signaler, host);
        this.channel(this.relay);
        return;
      }
      this.peer = new Peer(
        (signal) => this.signaler?.send({ type: 'signal', to: host, signal }),
        (c) => this.channel(c),
        (s) => {
          if (s === 'failed' || s === 'closed') this.lost('Peer connection closed');
        },
        ice(stun),
      );
    } else if (m.type === 'relay' && typeof m.frame === 'string')
      this.relay?.deliver(m.frame, !!m.binary);
    else if (m.type === 'signal' && m.signal && this.peer)
      void this.peer.signal(m.signal).catch((e) => this.lost(String(e)));
    else if (m.type === 'host-left') this.lost('Host left cluster');
    else if (m.type === 'error') this.lost(m.message || 'Unable to join');
  }
  private channel(dc: DataChannel) {
    const wire = new Wire(
      dc,
      (c) => this.control(c),
      () => this.lost('Unexpected result frame'),
      (m) => this.lost(m),
    );
    this.wire = wire;
    dc.onopen = () => {
      clearTimeout(this.connectTimer);
      wire.send({
        type: 'HELLO',
        name: this.state.name,
        slots: this.state.slots,
        rate: this.state.rate,
        capabilities: capabilities(),
      });
      this.patch({ status: 'Connected' });
      this.timer = window.setInterval(() => {
        try {
          this.patch({});
        } catch {
          this.lost('Connection lost');
        }
      }, 4000);
    };
    dc.onclose = () => this.lost('Data channel closed');
  }
  private control(c: Control) {
    if (this.closed) return;
    if (c.type === 'WELCOME') {
      this.patch({ status: 'Ready' });
      return;
    }
    if (c.type === 'HEARTBEAT') {
      try {
        this.wire?.send(c);
      } catch {
        this.lost('Connection lost');
      }
      return;
    }
    if (c.type === 'TASK_CANCEL') {
      const key = c.taskId + ':' + c.attempt;
      if (!this.active.has(key)) return;
      this.cancelled.add(key);
      this.pool?.cancel(key);
      this.active.delete(key);
      this.patch({});
      return;
    }
    if (c.type !== 'TASK_ASSIGN') return;
    const key = c.taskId + ':' + c.attempt;
    if (
      !this.pool ||
      this.state.paused ||
      this.active.size >= this.state.slots ||
      this.active.has(key) ||
      this.cancelled.has(key)
    ) {
      try {
        this.wire?.send({
          type: 'TASK_ERROR',
          taskId: c.taskId,
          attempt: c.attempt,
          message: 'Worker unavailable',
        });
      } catch {}
      return;
    }
    this.active.add(key);
    this.patch({ status: 'Computing' });
    this.wire?.send({ type: 'TASK_ACK', taskId: c.taskId, attempt: c.attempt });
    void this.pool
      .run(c.payload, key)
      .then(async (r) => {
        if (this.closed || this.cancelled.has(key)) return;
        await this.wire?.result(
          {
            type: 'TASK_RESULT',
            taskId: c.taskId,
            attempt: c.attempt,
            length: r.buffer.byteLength,
            ms: r.ms,
          },
          r.buffer,
        );
        if (this.closed || this.cancelled.has(key)) return;
        this.active.delete(key);
        this.patch({
          completed: this.state.completed + 1,
          bytes: this.state.bytes + r.buffer.byteLength,
          status: this.state.paused ? 'Paused' : this.active.size ? 'Computing' : 'Ready',
        });
      })
      .catch((e) => {
        this.active.delete(key);
        if (!this.cancelled.has(key) && !this.closed) {
          try {
            this.wire?.send({
              type: 'TASK_ERROR',
              taskId: c.taskId,
              attempt: c.attempt,
              message: String(e).slice(0, 200),
            });
          } catch {}
          this.patch({ failed: this.state.failed + 1, status: 'Ready' });
        }
      })
      .finally(() => {
        this.cancelled.delete(key);
        this.patch({});
      });
  }
  pause() {
    if (!this.wire || this.closed) return;
    try {
      this.wire.send({ type: 'PAUSE' });
      this.patch({ paused: true, status: 'Paused · finishing assigned work' });
    } catch {
      this.lost('Connection lost');
    }
  }
  resume() {
    if (!this.wire || this.closed) return;
    try {
      this.wire.send({ type: 'RESUME' });
      this.patch({ paused: false, status: 'Ready' });
    } catch {
      this.lost('Connection lost');
    }
  }
  private lost(message: string) {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.connectTimer);
    this.pool?.close();
    this.active.clear();
    this.cancelled.clear();
    this.peer?.close();
    this.relay?.close();
    this.signaler?.close();
    this.patch({ status: 'Disconnected', error: message });
  }
  close() {
    try {
      this.wire?.send({ type: 'DISCONNECT' });
    } catch {}
    this.lost('You disconnected');
  }
}
