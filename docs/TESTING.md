# Testing

See the test files for executable evidence. Test coverage includes partition bounds, deterministic reference kernels, Rust/WASM parity, scheduling policies, stale and corrupt results, heartbeat expiry, retries, cancellation, persistence, mobile layout, exports and remote-browser workflows.

Commands:
```sh
npm run check
npm test
cargo test --manifest-path wasm/Cargo.toml
npm run build
npm run test:e2e
```

Physical iOS/Android devices and public production connectivity require independent validation before claiming support. Local browser emulation is not physical-device testing.
