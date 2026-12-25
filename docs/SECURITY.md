# Security and privacy

- Participation is opt-in, fixed kernels only, up to four background workers per browser.
- Workers can pause (finish their current assignment) or disconnect (cancel running tasks).
- Random 40-bit cluster code acts as an invitation, not account authentication. Share it only with intended devices.
- No external database or arbitrary JavaScript execution. Device names and reported capabilities are untrusted.
- WebRTC encrypts data in transit. Production signaling requires WSS; the public relay restricts browser origins, room membership, message and connection limits.
- Payload sizes and numerical ranges are checked; results have bounded frames, attempt IDs and independent deterministic sampling. Sampling does not guarantee every result is mathematically correct.
- The coordinator stays in the host browser. Closing it loses active job state. History is stored locally and may contain job parameters but not credentials.
- No CPU temperature, battery health or exact hardware identity claims. Visible progress follows real validated results.

For public multi-tenant production, add stronger invitation entropy, admission/authentication controls, TURN policy, abuse controls per identity/IP, and independent security review. This is a bounded computing lab, not a security-certified service.
