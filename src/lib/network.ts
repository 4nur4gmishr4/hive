export type SignalMessage = {
  type: string;
  code?: string;
  id?: string;
  peer?: string;
  host?: string;
  from?: string;
  signal?: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
  message?: string;
  relay?: boolean;
  frame?: string;
  binary?: boolean;
};
export const defaultSignal = () =>
  import.meta.env.VITE_SIGNAL_URL ||
  (location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    ? 'ws://' + location.hostname + ':8787'
    : location.hostname.endsWith('.workers.dev')
      ? 'wss://' + location.host + '/signal'
      : '');
export const signalValid = (x: string) => {
  try {
    const u = new URL(x);
    return (
      (u.protocol === 'wss:' ||
        (u.protocol === 'ws:' &&
          (location.protocol === 'http:' ||
            u.hostname === 'localhost' ||
            u.hostname === '127.0.0.1'))) &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
};
export class Signaler {
  private socket: WebSocket;
  constructor(url: string, onMessage: (m: SignalMessage) => void, onDisconnect: () => void) {
    if (!signalValid(url))
      throw new Error('Use a secure wss:// signaling endpoint (ws:// is allowed locally).');
    this.socket = new WebSocket(url);
    this.socket.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        if (typeof m.type === 'string') onMessage(m);
      } catch {
        /* ignore invalid signal */
      }
    };
    this.socket.onclose = onDisconnect;
    this.socket.onerror = () => {};
  }
  async ready() {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => rej(new Error('Signaling connection timed out')), 6000);
      this.socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          res();
        },
        { once: true },
      );
      this.socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          rej(new Error('Cannot reach signaling service'));
        },
        { once: true },
      );
      this.socket.addEventListener(
        'close',
        () => {
          clearTimeout(timer);
          rej(new Error('Signaling closed'));
        },
        { once: true },
      );
    });
  }
  get bufferedAmount() {
    return this.socket.bufferedAmount;
  }
  send(m: object) {
    if (this.socket.readyState !== WebSocket.OPEN) throw new Error('Signaling is closed');
    this.socket.send(JSON.stringify(m));
  }
  close() {
    if (this.socket.readyState === WebSocket.OPEN) this.send({ type: 'leave' });
    this.socket.close();
  }
}
export class Peer {
  readonly pc: RTCPeerConnection;
  private candidates: RTCIceCandidateInit[] = [];
  private inbox: Promise<void> = Promise.resolve();
  constructor(
    send: (s: object) => void,
    onChannel: (c: RTCDataChannel) => void,
    onState: (s: RTCPeerConnectionState) => void,
    iceServers: RTCIceServer[] = [],
  ) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.pc.onicecandidate = (e) => {
      if (e.candidate) {
        try {
          send({ candidate: e.candidate.toJSON() });
        } catch {
          /* Signaling may close after the direct connection forms */
        }
      }
    };
    this.pc.ondatachannel = (e) => onChannel(e.channel);
    this.pc.onconnectionstatechange = () => onState(this.pc.connectionState);
    this.sendSignal = send;
    this.onChannel = onChannel;
  }
  private sendSignal: (s: object) => void;
  private onChannel: (c: RTCDataChannel) => void;
  async offer() {
    this.onChannel(this.pc.createDataChannel('hive', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    this.sendSignal({ description: this.pc.localDescription?.toJSON() });
  }
  signal(s: NonNullable<SignalMessage['signal']>) {
    const step = this.inbox.then(() => this.applySignal(s));
    this.inbox = step.catch(() => {});
    return step;
  }
  private async applySignal(s: NonNullable<SignalMessage['signal']>) {
    if (s.description) {
      await this.pc.setRemoteDescription(s.description);
      for (const c of this.candidates) await this.pc.addIceCandidate(c);
      this.candidates = [];
      if (s.description.type === 'offer') {
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        this.sendSignal({ description: this.pc.localDescription?.toJSON() });
      }
    } else if (s.candidate) {
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(s.candidate);
      else this.candidates.push(s.candidate);
    }
  }
  close() {
    this.pc.close();
  }
}

// Explicit relay transport for networks where ICE cannot connect. The same bounded Wire framing is reused.
import type { DataChannel } from './protocol';
export class RelayChannel implements DataChannel {
  readyState: RTCDataChannelState = 'connecting';
  binaryType: BinaryType = 'arraybuffer';
  bufferedAmountLowThreshold = 0;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: Event) => void) | null = null;
  constructor(
    private signaler: Signaler,
    private peer: string,
  ) {
    queueMicrotask(() => {
      if (this.readyState === 'connecting') {
        this.readyState = 'open';
        this.onopen?.(new Event('open'));
      }
    });
  }
  get bufferedAmount() {
    return this.signaler.bufferedAmount;
  }
  send(data: string | ArrayBuffer) {
    if (this.readyState !== 'open') throw new Error('Relay closed');
    const binary = typeof data !== 'string';
    let frame: string;
    if (binary) {
      const arr = new Uint8Array(data as ArrayBuffer);
      if (arr.length > 16384) throw new Error('Frame too large');
      let raw = '';
      for (const b of arr) raw += String.fromCharCode(b);
      frame = btoa(raw);
    } else frame = data as string;
    this.signaler.send({ type: 'relay', to: this.peer, frame, binary });
  }
  deliver(frame: string, binary: boolean) {
    if (this.readyState !== 'open' || frame.length > 24000) return;
    try {
      const data = binary ? Uint8Array.from(atob(frame), (c) => c.charCodeAt(0)).buffer : frame;
      this.onmessage?.(new MessageEvent('message', { data }));
    } catch {
      this.close();
    }
  }
  close() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.onclose?.(new Event('close'));
  }
}
