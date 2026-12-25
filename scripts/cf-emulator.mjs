import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    scriptPath: 'cloudflare/index.mjs',
    compatibilityDate: '2025-12-01',
    durableObjects: { SIGNAL: { className: 'SignalDirectory', useSQLite: true } },
    bindings: { ALLOWED_ORIGINS: 'http://127.0.0.1:5173,http://127.0.0.1:8790' },
    host: '127.0.0.1',
    port: 8790,
  }),
);
console.log('HIVE Cloudflare emulator:', (await mf.ready).origin);
const close = async () => {
  await mf.dispose();
  process.exit(0);
};
process.on('SIGTERM', close);
process.on('SIGINT', close);
