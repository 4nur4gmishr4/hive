# Benchmarks

Run the same configuration with one local slot, then reconnect additional devices and repeat with the same scheduling policy. The laboratory supports one, three or five runs and groups identical configurations by scheduler and participating devices/slots.

- Speedup = standalone median / distributed median.
- Slot efficiency = speedup / participating slots × 100.
- Sample throughput is measured with a fixed seeded Monte Carlo benchmark.
- Elapsed time is wall-clock time from host start to completion.
- Scheduler overhead is measured host scheduling time. Mean task latency includes transfer/validation; worker compute time is reported by each worker.
- Network result bytes count remote result payloads, excluding signaling and protocol overhead. Idle slot time integrates available, unoccupied slots.

Resumed jobs are excluded from benchmark comparisons because their completed work predates the new run. Do not claim acceleration based on one fast run. Use the median and range; compare matching configs. Small jobs can be slower across the network. Slot efficiency is an approximation for heterogeneous CPUs. Worker-reported compute time is not cryptographically attested.
