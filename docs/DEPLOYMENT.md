# Deployment

## Local

```sh
npm ci
npm run signal
npm run dev
```

For same-LAN testing, run the server with `HOST=0.0.0.0 ALLOWED_ORIGINS=http://HOST_IP:5173 npm run signal`, then `npm run dev -- --host 0.0.0.0`. Set the host signaling endpoint to `ws://HOST_IP:8787`; replace HOST_IP with your private LAN IP. Both devices must reach the host. Do not expose this development service to the public Internet.

## Cloudflare Worker

The Worker serves the built frontend and a hibernating SQLite-backed Durable Object signaling relay. Direct mode does not pass result data through the relay; optional relay mode does. A Free account is sufficient within its limits; do not upgrade without checking cost.

```sh
npm run build
npx wrangler dev
# Only after reviewing local tests and confirming the account:
npx wrangler deploy
```

The same-origin `/signal` WebSocket is selected automatically on the workers.dev host. Keep the allowed-origin list limited to the actual static frontend(s).

## GitHub Pages

Enable GitHub Actions as the Pages source. Set repository variable `VITE_SIGNAL_URL` to the deployed Worker’s public `wss://…/signal` endpoint. Run the manual Publish Pages workflow. No deployment happens from the CI workflow.

## Connectivity

WebRTC host candidates work on many LANs. Cross-network connections may need a reachable STUN server; strict NAT or firewalls may require TURN relay infrastructure. HIVE does not provision TURN or guarantee every network path. Configure STUN explicitly, or keep it empty for LAN testing.

If ICE cannot connect, both invite and worker must opt into relay mode. Results travel through the relay under message, connection and transfer limits. Prefer direct mode for large jobs. Relay mode requires an available signaling service throughout the run.

Manual SDP exchange without a signaling service is a possible future fallback; the maintained release uses the bundled local WebSocket service or the Cloudflare relay. Both static hosting and Cloudflare Workers are request-driven; no periodic keep-alive cron is needed.

## Live release

- GitHub Pages: https://4nur4gmishr4.github.io/hive/
- Cloudflare: https://hive.vyrkyr.workers.dev/
- Shared signaling endpoint: `wss://hive.vyrkyr.workers.dev/signal`

For a quick internet demo, select **Relay mode for restricted networks** before creating the cluster, open the generated invitation on another browser/device, and approve compute participation. Both frontend origins were verified against the same relay. Direct WebRTC is available when the endpoints can negotiate a path.
