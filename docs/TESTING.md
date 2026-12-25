# Verification

Local release verification, 25 December 2026:

| Check                              | Result                                      |
| ---------------------------------- | ------------------------------------------- |
| Svelte/TypeScript diagnostics      | 0 errors, 0 warnings                        |
| Vitest                             | 44 passed (five suites)                     |
| Rust                               | 2 passed                                    |
| Chromium browser suite             | 8 passed, 1 direct ICE scenario skipped     |
| Cloudflare Durable Object emulator | Passed create/join, scoped frames and close |
| Formatting                         | Passed                                      |
| npm dependency audit               | 0 known vulnerabilities                     |
| Vite production build              | Passed                                      |
| Cloudflare Worker dry-run          | Passed                                      |

The tests exercise deterministic workload partitioning, 100 randomized prime segments, 100 seeded Monte Carlo WASM comparisons, 20 fractal WASM comparisons, invalid/oversized frames, scheduler strategies, stale results, heartbeat expiry, task leases and cancellation.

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
