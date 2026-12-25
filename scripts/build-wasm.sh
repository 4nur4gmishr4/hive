#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
cargo build --manifest-path wasm/Cargo.toml --release --target wasm32-unknown-unknown
cp wasm/target/wasm32-unknown-unknown/release/hive_kernels.wasm src/lib/hive-kernels.wasm
