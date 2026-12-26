# Release status

Local checkpoint prepared 26 December 2026. This is not a new production release.

## Versions

- `package.json`: `0.1.0`
- `wasm/Cargo.toml`: `0.1.0`

Package versions are as declared in the source; no release tags were created. Dependency lockfiles remain authoritative.

## Verification

46 unit tests and 8 Chromium scenarios passed; direct ICE skipped in restricted sandbox. Earlier Pages and Cloudflare connectivity verified. Results refer to the stated local checkpoint, not an independent rerun of every suite during commit preparation.

## Before publishing

Recheck direct peer connectivity on physical devices and deploy the latest Cloudflare version.
