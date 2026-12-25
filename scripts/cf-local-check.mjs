import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { WebSocket } from 'ws';
import assert from 'node:assert/strict';
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    scriptPath: 'cloudflare/index.mjs',
    compatibilityDate: '2025-12-01',
    durableObjects: { SIGNAL: { className: 'SignalDirectory', useSQLite: true } },
    bindings: { ALLOWED_ORIGINS: 'http://127.0.0.1:8790' },
    host: '127.0.0.1',
    port: 8790,
    log: undefined,
  }),
);
try {
  const u = await mf.ready;
  console.log('Miniflare ready', u.origin);
  const health = await fetch(u.origin + '/health');
  assert.equal(health.status, 200);
  class Client {
    constructor() {
      this.ws = new WebSocket(u.origin.replace('http', 'ws') + '/signal', { origin: u.origin });
      this.messages = [];
      this.ws.on('message', (b) => this.messages.push(JSON.parse(String(b))));
    }
    async open() {
      await new Promise((resolve, reject) => {
        this.ws.once('open', resolve);
        this.ws.once('error', reject);
      });
    }
    send(m) {
      this.ws.send(JSON.stringify(m));
    }
    async take(type) {
      for (let i = 0; i < 100; i++) {
        const n = this.messages.findIndex((m) => m.type === type);
        if (n >= 0) return this.messages.splice(n, 1)[0];
        await new Promise((r) => setTimeout(r, 30));
      }
      throw Error('Missing ' + type);
    }
    close() {
      this.ws.close();
    }
  }
  const h = new Client(),
    w = new Client();
  try {
    await Promise.all([h.open(), w.open()]);
    h.send({ type: 'create', relay: true });
    const room = await h.take('created');
    w.send({ type: 'join', code: room.code, relay: true });
    const joined = await w.take('joined');
    const peer = await h.take('peer-joined');
    assert.equal(peer.peer, joined.id);
    h.send({ type: 'relay', to: joined.id, frame: 'test', binary: false });
    assert.equal((await w.take('relay')).frame, 'test');
    w.send({ type: 'relay', to: room.id, frame: 'AQID', binary: true });
    assert.equal((await h.take('relay')).frame, 'AQID');
    w.close();
    assert.equal((await h.take('peer-left')).peer, joined.id);
    console.log('PASS: Cloudflare Durable Object create, join, scoped relay and close');
  } finally {
    h.close();
    w.close();
  }
} finally {
  await mf.dispose();
}
