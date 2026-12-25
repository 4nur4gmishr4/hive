# Final-year project brief

**HIVE — Distributed computing infrastructure**  
Project owner: Anurag Mishra.

## Problem and approach

Consumer devices often sit idle while useful compute requires dedicated infrastructure. HIVE explores small, divisible scientific workloads in a host-coordinated browser cluster. One coordinator schedules bounded jobs across heterogeneous browser workers. It validates results, recovers lost assignments and reports measurable performance.

## Academic coverage

| Area                | Implementation                                                            |
| ------------------- | ------------------------------------------------------------------------- |
| Networks            | WebRTC, WebSocket signaling, binary framing                               |
| Distributed systems | Scheduling, leases, retry, recovery, aggregation                          |
| Operating systems   | Web Worker concurrency and resource controls                              |
| Algorithms          | Fractal rendering, deterministic sampling, segmented sieve, matrix blocks |
| DBMS                | IndexedDB history and recoverable checkpoints                             |
| Security            | Consent, allowlisted kernels, room isolation, size/rate bounds            |
| HPC                 | Benchmark median, range, speedup, slot efficiency                         |

## Research questions

- Does more browser compute improve identical workload completion time?
- Which scheduling policy is most effective for mixed devices?
- How do transport overhead and lost workers affect completion?

## Demonstration (5–7 minutes)

1. Start a host cluster and display the QR code.
2. Join from two more physical devices and benchmark each device.
3. Run a Mandelbrot computation; show progressive rendering and per-worker assignments.
4. Disconnect a busy worker. Show requeue, continued computation and validated final output.
5. Export results and compare multiple identical standalone/distributed benchmark runs.
6. Demonstrate optional relay mode if the network blocks peer-to-peer connectivity.

Physical-device tests must be performed before claiming cross-platform validation. No speedup is guaranteed; report real measurements.
