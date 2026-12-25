import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { randomBytes, randomUUID } from 'node:crypto';
const port = Number(process.env.PORT || 8787);
const origins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((x) => x.trim());
const rooms = new Map();
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
  } else {
    res.writeHead(404);
    res.end();
  }
});
const wss = new WebSocketServer({
  server,
  maxPayload: 64 * 1024,
  perMessageDeflate: false,
  verifyClient: ({ origin }) => !origin || origins.includes(origin),
});
const send = (ws, data) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
};
const leave = (ws) => {
  if (!ws.room) return;
  const room = rooms.get(ws.room);
  if (!room) return;
  if (room.host === ws) {
    for (const w of room.workers.values()) send(w, { type: 'host-left' });
    rooms.delete(ws.room);
  } else if (room.workers.delete(ws.id)) send(room.host, { type: 'peer-left', peer: ws.id });
  ws.room = null;
};
wss.on('connection', (ws, req) => {
  if (wss.clients.size > 512) {
    ws.close(1013, 'Connection limit');
    return;
  }
  ws.id = randomUUID();
  ws.room = null;
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  let windowStart = Date.now(),
    messages = 0,
    relayBytes = 0,
    relayMessages = 0;
  ws.on('message', (data, isBinary) => {
    if (isBinary) return ws.close(1003, 'Control JSON only');
    if (Date.now() - windowStart > 10000) {
      windowStart = Date.now();
      messages = 0;
      relayBytes = 0;
      relayMessages = 0;
    }
    let m;
    try {
      m = JSON.parse(data.toString());
    } catch {
      return send(ws, { type: 'error', message: 'Invalid JSON' });
    }
    if (!m || typeof m !== 'object') return;
    if (m.type === 'relay') {
      if (++relayMessages > 1024 || (relayBytes += data.length) > 12 * 1024 * 1024)
        return ws.close(1008, 'Relay rate limit');
    } else if (++messages > 200) return ws.close(1008, 'Rate limit');
    if (m.type === 'create' && !ws.room) {
      if (rooms.size >= 128) return send(ws, { type: 'error', message: 'Room limit reached' });
      let code;
      do {
        code = randomBytes(8).toString('hex').toUpperCase();
      } while (rooms.has(code));
      rooms.set(code, { host: ws, workers: new Map(), relay: m.relay === true });
      ws.room = code;
      send(ws, { type: 'created', code, id: ws.id, relay: m.relay === true });
      return;
    }
    if (m.type === 'join' && !ws.room) {
      const code = String(m.code || '').toUpperCase();
      const room = rooms.get(code);
      if (!room) return send(ws, { type: 'error', message: 'Cluster not found' });
      if (room.relay !== (m.relay === true))
        return send(ws, {
          type: 'error',
          message: 'Transport mismatch; use the original invitation',
        });
      if (room.workers.size >= 16) return send(ws, { type: 'error', message: 'Cluster is full' });
      ws.room = code;
      room.workers.set(ws.id, ws);
      send(ws, { type: 'joined', id: ws.id, host: room.host.id, relay: room.relay });
      send(room.host, { type: 'peer-joined', peer: ws.id, relay: room.relay });
      return;
    }
    if (m.type === 'leave') {
      leave(ws);
      return;
    }
    if (m.type === 'relay' && ws.room) {
      const room = rooms.get(ws.room);
      if (
        !room?.relay ||
        typeof m.frame !== 'string' ||
        m.frame.length > 24000 ||
        typeof m.binary !== 'boolean'
      )
        return;
      const target =
        room.host === ws ? room.workers.get(m.to) : m.to === room.host.id ? room.host : null;
      if (target) send(target, { type: 'relay', from: ws.id, frame: m.frame, binary: m.binary });
      return;
    }
    if (m.type === 'signal' && ws.room) {
      const room = rooms.get(ws.room);
      if (!room) return;
      const target =
        room.host === ws ? room.workers.get(m.to) : m.to === room.host.id ? room.host : null;
      if (target && m.signal && typeof m.signal === 'object')
        send(target, { type: 'signal', from: ws.id, signal: m.signal });
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});
const ping = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) {
      ws.terminate();
      continue;
    }
    ws.alive = false;
    ws.ping();
  }
}, 15000);
wss.on('close', () => clearInterval(ping));
server.listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log(`HIVE signaling listening on :${port}`),
);
