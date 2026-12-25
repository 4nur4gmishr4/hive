# Architecture

HIVE runs the coordinator in the host browser. Direct mode uses the relay only for connection metadata; task results travel over an ordered WebRTC DataChannel. Explicit relay mode forwards bounded task frames when ICE is unavailable. Each device runs a bounded pool of dedicated Web Workers.

```mermaid
sequenceDiagram
  participant H as Host
  participant S as Signal relay
  participant W as Worker
  H->>S: Create cluster
  W->>S: Join code
  S-->>H: Peer joined
  H<<->>W: ICE / SDP via relay
  W->>H: HELLO (capacity and measured rate)
  H->>W: WELCOME
  H->>W: TASK_ASSIGN
  W->>H: TASK_ACK
  W->>H: TASK_RESULT + binary chunks
  H->>H: Validate and aggregate
```

## Task lifecycle

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Assigned
  Assigned --> Running
  Running --> Validated
  Assigned --> Pending: Lease expired
  Running --> Pending: Invalid, disconnected or timeout
  Running --> Failed: Retry limit
  Validated --> [*]
```

A lease is scoped to job ID, task ID, worker ID and attempt. A late result cannot overwrite a newer assignment. A failed task is retried up to four attempts. Validated results are checkpointed in IndexedDB while a job runs. Resuming reconstructs validated results and schedules missing tasks after new devices connect. Completed metadata goes to history; finished checkpoints are cleared.

## Scheduling

Round robin walks available workers. Weighted scheduling favours measured throughput divided by active slots. Pull scheduling fills the least-loaded eligible worker as completions create capacity. All skip paused/full/disconnected workers.

## Protocol v1

JSON control frames: HELLO, WELCOME, HEARTBEAT, TASK_ASSIGN, TASK_ACK, TASK_RESULT, TASK_ERROR, TASK_CANCEL, PAUSE, RESUME, DISCONNECT. Result metadata declares the attempt, exact byte length and kernel duration; ordered binary frames hold up to 16 KiB each with backpressure.

Task payloads are a closed union of four bounded mathematical kernels. No remotely supplied executable code is accepted.
