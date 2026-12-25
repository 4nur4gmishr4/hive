// Hibernating signaling relay. Compute payloads never pass through this service.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ ok: true });
    if (url.pathname !== '/signal') return env.ASSETS.fetch(request);
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!origin || (origin !== url.origin && !allowed.includes(origin)))
      return new Response('Origin not allowed', { status: 403 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response('WebSocket required', { status: 426 });
    return env.SIGNAL.get(env.SIGNAL.idFromName('directory-v1')).fetch(request);
  },
};
const send = (ws, m) => {
  try {
    if (ws.readyState === 1) ws.send(JSON.stringify(m));
  } catch {
    /* remote closed */
  }
};
function state(ws) {
  return ws.deserializeAttachment();
}
export class SignalDirectory {
  constructor(ctx) {
    this.ctx = ctx;
  }
  peers() {
    return this.ctx.getWebSockets().filter((w) => w.readyState === 1);
  }
  fetch() {
    if (this.peers().length >= 512) return new Response('Connection limit', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      id: crypto.randomUUID(),
      room: null,
      role: null,
      windowStart: Date.now(),
      count: 0,
      relay: false,
      relayBytes: 0,
      relayMessages: 0,
    });
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 65536) {
      ws.close(1009, 'Message too large');
      return;
    }
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      send(ws, { type: 'error', message: 'Invalid JSON' });
      return;
    }
    if (!m || typeof m !== 'object') return;
    const s = state(ws);
    if (!s) return;
    const now = Date.now();
    if (now - s.windowStart > 10000) {
      s.windowStart = now;
      s.count = 0;
      s.relayBytes = 0;
      s.relayMessages = 0;
    }
    if (m.type === 'relay') {
      s.relayMessages = (s.relayMessages || 0) + 1;
      s.relayBytes = (s.relayBytes || 0) + raw.length;
      if (s.relayMessages > 1024 || s.relayBytes > 12 * 1024 * 1024) {
        ws.close(1008, 'Relay rate limit');
        return;
      }
    } else if (++s.count > 200) {
      ws.close(1008, 'Rate limit');
      return;
    }
    ws.serializeAttachment(s);
    const peers = this.peers();
    if (m.type === 'create' && !s.room) {
      const hosts = peers.map(state).filter((p) => p?.role === 'host');
      if (hosts.length >= 128) {
        send(ws, { type: 'error', message: 'Room limit reached' });
        return;
      }
      const used = new Set(hosts.map((x) => x.room));
      let code;
      do {
        code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) =>
          b.toString(16).padStart(2, '0'),
        )
          .join('')
          .toUpperCase();
      } while (used.has(code));
      s.room = code;
      s.role = 'host';
      s.relay = m.relay === true;
      ws.serializeAttachment(s);
      send(ws, { type: 'created', code, id: s.id, relay: s.relay });
      return;
    }
    if (m.type === 'join' && !s.room) {
      const code = typeof m.code === 'string' ? m.code.toUpperCase() : '';
      if (!/^[A-F0-9]{16}$/.test(code)) {
        send(ws, { type: 'error', message: 'Invalid cluster code' });
        return;
      }
      const host = peers.find((w) => state(w)?.role === 'host' && state(w)?.room === code);
      if (!host) {
        send(ws, { type: 'error', message: 'Cluster not found' });
        return;
      }
      if (state(host).relay !== (m.relay === true)) {
        send(ws, { type: 'error', message: 'Transport mismatch; use the original invitation' });
        return;
      }
      if (
        peers.filter((w) => state(w)?.role === 'worker' && state(w)?.room === code).length >= 16
      ) {
        send(ws, { type: 'error', message: 'Cluster is full' });
        return;
      }
      s.room = code;
      s.role = 'worker';
      s.relay = m.relay === true;
      ws.serializeAttachment(s);
      send(ws, { type: 'joined', id: s.id, host: state(host).id, relay: s.relay });
      send(host, { type: 'peer-joined', peer: s.id, relay: s.relay });
      return;
    }
    if (m.type === 'leave') {
      this.leave(ws);
      return;
    }
    if (
      m.type === 'relay' &&
      s.room &&
      s.relay &&
      typeof m.frame === 'string' &&
      m.frame.length <= 24000 &&
      typeof m.binary === 'boolean'
    ) {
      const target = peers.find((w) => {
        const t = state(w);
        return (
          t?.id === m.to &&
          t.room === s.room &&
          t.relay &&
          ((s.role === 'host' && t.role === 'worker') || (s.role === 'worker' && t.role === 'host'))
        );
      });
      if (target) send(target, { type: 'relay', from: s.id, frame: m.frame, binary: m.binary });
      return;
    }
    if (
      m.type === 'signal' &&
      s.room &&
      typeof m.to === 'string' &&
      m.signal &&
      typeof m.signal === 'object'
    ) {
      const target = peers.find((w) => {
        const t = state(w);
        return (
          t?.id === m.to &&
          t.room === s.room &&
          ((s.role === 'host' && t.role === 'worker') || (s.role === 'worker' && t.role === 'host'))
        );
      });
      if (target) send(target, { type: 'signal', from: s.id, signal: m.signal });
    }
  }
  leave(ws) {
    const s = state(ws);
    if (!s?.room) return;
    for (const peer of this.peers()) {
      if (peer === ws) continue;
      const p = state(peer);
      if (p?.room !== s.room) continue;
      if (s.role === 'host' && p.role === 'worker') {
        send(peer, { type: 'host-left' });
        p.room = null;
        p.role = null;
        peer.serializeAttachment(p);
      } else if (s.role === 'worker' && p.role === 'host')
        send(peer, { type: 'peer-left', peer: s.id });
    }
    s.room = null;
    s.role = null;
    ws.serializeAttachment(s);
  }
  webSocketClose(ws) {
    this.leave(ws);
  }
  webSocketError(ws) {
    this.leave(ws);
  }
}
