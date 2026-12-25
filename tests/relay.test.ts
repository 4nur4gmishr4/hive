import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { WebSocket } from 'ws';
const port = 18787,
  url = 'ws://127.0.0.1:' + port;
let proc: ChildProcess;
beforeAll(async () => {
  proc = spawn(process.execPath, ['server/signaling.mjs'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch('http://127.0.0.1:' + port + '/health')).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 30));
  }
  throw Error('Relay test server failed to start');
});
afterAll(() => proc?.kill());
class Client {
  ws: WebSocket;
  messages: any[] = [];
  constructor(origin = 'http://127.0.0.1:5173') {
    this.ws = new WebSocket(url, { origin });
    this.ws.on('message', (d) => this.messages.push(JSON.parse(String(d))));
  }
  async open() {
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }
  send(m: object) {
    this.ws.send(JSON.stringify(m));
  }
  async take(type: string) {
    for (let i = 0; i < 100; i++) {
      const n = this.messages.findIndex((m) => m.type === type);
      if (n >= 0) return this.messages.splice(n, 1)[0];
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error('Missing ' + type);
  }
  close() {
    this.ws.close();
  }
}
describe('scoped signaling relay', () => {
  it('authenticates cluster membership, forwards control and binary frames, and disconnects', async () => {
    const h = new Client(),
      w = new Client(),
      outsider = new Client();
    try {
      await Promise.all([h.open(), w.open(), outsider.open()]);
      h.send({ type: 'create', relay: true });
      const created = await h.take('created');
      w.send({ type: 'join', code: created.code, relay: true });
      const joined = await w.take('joined');
      const peer = await h.take('peer-joined');
      expect(peer.peer).toBe(joined.id);
      outsider.send({ type: 'relay', to: joined.id, frame: 'bad', binary: false });
      h.send({ type: 'relay', to: joined.id, frame: 'hello', binary: false });
      expect(await w.take('relay')).toMatchObject({
        from: created.id,
        frame: 'hello',
        binary: false,
      });
      w.send({ type: 'relay', to: created.id, frame: 'AQID', binary: true });
      expect(await h.take('relay')).toMatchObject({ from: joined.id, frame: 'AQID', binary: true });
      w.close();
      expect(await h.take('peer-left')).toMatchObject({ peer: joined.id });
    } finally {
      h.close();
      outsider.close();
    }
  });
  it('rejects unapproved browser origins', async () => {
    const c = new Client('https://untrusted.example');
    await expect(c.open()).rejects.toThrow();
    c.close();
  });
  it('rejects direct/relay mismatches', async () => {
    const h = new Client(),
      w = new Client();
    try {
      await Promise.all([h.open(), w.open()]);
      h.send({ type: 'create' });
      const p = await h.take('created');
      w.send({ type: 'join', code: p.code, relay: true });
      expect((await w.take('error')).message).toMatch(/Transport mismatch/);
    } finally {
      h.close();
      w.close();
    }
  });
});
