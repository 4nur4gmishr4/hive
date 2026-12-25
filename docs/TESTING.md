# Verification

Latest local verification, 25 December 2026. Maintainer: Anurag Mishra.

| Check                              | Result                                                 |
| ---------------------------------- | ------------------------------------------------------ |
| Svelte/TypeScript diagnostics      | 0 errors, 0 warnings                                   |
| Vitest                             | 46 passed (six suites)                                 |
| Rust                               | Not rerun: Cargo unavailable; WASM parity tests passed |
| Chromium browser suite             | 8 passed, 1 direct ICE scenario skipped                |
| Cloudflare Durable Object emulator | Passed create/join, scoped frames and close            |
| Formatting                         | Passed                                                 |
| npm dependency audit               | 0 known vulnerabilities                                |
| Vite production build              | Passed                                                 |
| Cloudflare Worker dry-run          | Not rerun in this verification                         |

The tests exercise deterministic workload partitioning, 100 randomized prime segments, 100 seeded Monte Carlo WASM comparisons, 20 fractal WASM comparisons, invalid/oversized frames, scheduler strategies, stale results, heartbeat expiry, task leases and cancellation.

The latest worker-session fix ignores unknown and stale cancellation messages instead of retaining arbitrary task IDs, ignores closed-session traffic, prevents reassignment while the same attempt is being cancelled, and does not count cancelled result transfers as completed. Two new regression tests cover unknown, duplicate, and closed-session cancellations.

Browser evidence includes real fractal pixels and PNG download, Monte Carlo/prime/matrix results, mobile layout, persisted theme, IndexedDB job history and checkpoint recovery. Three browser contexts executed a workload in explicit relay mode; disconnecting one active worker requeued work and the remaining cluster completed the job.

**Limits:** The cloud sandbox exposes only loopback and rejects network-interface enumeration. Chromium exchanged SDP but could not gather ICE candidates, even with the test-specific loopback flag. The direct-WebRTC integration test is retained in normal CI; the sandbox run explicitly used `HIVE_NO_ICE=1`. Physical Android/iOS/Windows/Linux device testing is still pending. Browser contexts are not physical devices. Do not claim the project has been certified for enterprise security or guaranteed speedup.

## Rerun

```sh
npm ci
npm run check
npm test
cargo test --manifest-path wasm/Cargo.toml
npm run build
npx playwright install chromium
npm run test:e2e
npm run test:cloud
npm run format:check
npm audit
```

## Hosted verification

Both deployments returned HTTP 200 for the HTML and JavaScript entry bundles, and the Cloudflare health endpoint returned HTTP 200 on retry. The public release uses the same signaling service. These checks do not deploy or test the latest local change:

- https://4nur4gmishr4.github.io/hive/
- https://hive.vyrkyr.workers.dev/

A deployed Cloudflare host with one local slot and one remote browser slot completed the default 1024 × 768 Mandelbrot job: 48/48 validated tiles, 1.64 seconds, 3.00 MB output, 320 KB remote results. The worker returned five tiles.

An independent cross-origin run used a GitHub Pages host with local compute disabled and a Cloudflare-origin worker with four slots. All 48 tiles returned from that worker; 3.00 MB remote payload, 9.00 seconds, zero failed or reassigned tasks.

These are real individual measurements, not a controlled speedup comparison. GitHub Actions also ran the direct-WebRTC remote-only scenario successfully on a normal Linux runner. The first CI run caught an ambiguous history selector when a completed checkpoint was momentarily present; the stored history and recoverable checkpoints are now separated and the focused local regression test passed. Physical-device testing is still outstanding.

The earlier checkpoint-history regression patch passed the complete GitHub Actions CI run, including the direct-WebRTC scenario, and both public deployments were updated. This is historical release evidence, not a deployment of the latest worker-session fix. [CI result](https://github.com/4nur4gmishr4/hive/actions/runs/51771283810) · [Pages release](https://github.com/4nur4gmishr4/hive/actions/runs/51771333394).
