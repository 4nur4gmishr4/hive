# HIVE

**More devices. More compute.**

A browser-based distributed computing lab. Split a workload, connect devices, and watch real results come back. No account, installer, or paid compute server required for a local cluster.

Maintainer: **Anurag Mishra** · [GitHub](https://github.com/4nur4gmishr4)

## Run it

Requires Node.js 24 or a supported Node 22 release.

```sh
npm ci
npm run signal    # terminal 1
npm run dev       # terminal 2
```

Open http://127.0.0.1:5173. Host a cluster, enable CPU contribution, and run a workload. Invite another browser using the cluster code or QR link.

## What's inside

| Engine         | Implementation                 | Output                      |
| -------------- | ------------------------------ | --------------------------- |
| Mandelbrot     | Rust/WASM or TypeScript, tiled | Progressive image, PNG      |
| Monte Carlo π  | Seeded Rust/WASM or TypeScript | Estimate, convergence, JSON |
| Prime sieve    | Segmented TypeScript sieve     | Count, CSV                  |
| Matrix product | Seeded block multiplication    | Checksum, CSV               |

Svelte 5, TypeScript, Vite, native CSS, IBM Plex Sans/Mono, custom SVG icons, Canvas, Web Workers, WebRTC, WebSocket signaling, IndexedDB. Dark and light themes.

Round robin, measured-capacity weighting, and dynamic pull scheduling. Leases, heartbeat monitoring, retries, duplicate rejection, bounded result validation, performance reports, recoverable local checkpoints, and explicit worker consent.

## How it fits together

```mermaid
flowchart LR
  H[Host browser] <-->|Connection metadata| S[Signaling relay]
  W[Worker browsers] <-->|Connection metadata| S
  H <-->|WebRTC: tasks and results| W
  H --> L[Host worker pool]
  W --> P[Web Worker pool]
  P --> K[Fixed compute kernels]
  L --> K
  H --> V[Validate and aggregate]
  V --> O[Canvas and report]
  V --> D[IndexedDB history]
```

HIVE is host-coordinated, not a fully decentralised supercomputer. Network topology and speedup are measured, not simulated.

## Verify

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Latest local verification: 46/46 unit and integration tests passed, 8 browser tests passed, 1 direct WebRTC scenario intentionally skipped in the restricted environment. Type checking, production build, formatting, Cloudflare relay emulator, and npm advisory checks passed. See the testing evidence for scope and limitations.

Rust toolchain is optional to _run_ HIVE. The compiled kernel is bundled with the source. To rebuild it: `rustup target add wasm32-unknown-unknown && ./scripts/build-wasm.sh`.

- [Project report and demo plan](docs/PROJECT.md)
- [Architecture and protocol](docs/ARCHITECTURE.md)
- [Benchmark method and limits](docs/BENCHMARKS.md)
- [Measured benchmark results](docs/BENCHMARK-RESULTS.md)
- [Deployment and networking](docs/DEPLOYMENT.md)
- [Security and privacy](docs/SECURITY.md)
- [Testing evidence](docs/TESTING.md)

[Release status and verified versions](docs/RELEASE-STATUS.md)
