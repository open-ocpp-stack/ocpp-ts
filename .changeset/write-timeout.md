---
"@open-ocpp-stack/ocpp-ts": minor
---

A WebSocket write has a bound: `writeTimeoutMs`, a new limit of `connectWebSocket` and `listenWebSocket` (30,000 milliseconds by default, finite and above 0, checked before any I/O). A write still pending then is told as a `limit` event with `bound: "write"`, rejects with its outcome unknown, and the connection is terminated without a close frame: the peer sees 1006, and the connection ends with the initiator `limit`. Only the `ws` adapters tell when a text was written, so only their connections are bounded. Before, a peer that stopped reading kept the connection open behind a write that never ended.
