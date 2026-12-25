# Measured benchmark

25 December 2026 · local Chromium · one shared cloud computer.

Identical input: Monte Carlo π, 4,000,000 samples, seed 42, 250,000 samples per task, 16 tasks, dynamic pull. Three runs per configuration.

| Configuration                          | Times (ms)   | Median | Speedup | Slot efficiency |
| -------------------------------------- | ------------ | ------ | ------- | --------------- |
| One browser, one local slot            | 28 / 42 / 65 | 42 ms  | 1.00×   | 100%            |
| Two browser contexts, two slots, relay | 66 / 56 / 32 | 56 ms  | 0.75×   | 37.5%           |

Both configurations completed 16/16 tasks and estimated π = 3.141323 on every run. Remote result payloads in the distributed runs were 32, 32 and 16 bytes respectively.

The small workload was slower in the two-context relay configuration. This is an honest negative speedup result: coordination and transport can outweigh parallelism. The browser contexts share one physical machine, so this is not evidence of multi-device hardware scaling. Repeat on independently powered devices with heavier workloads and report medians and variation.
