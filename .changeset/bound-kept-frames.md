---
"@open-ocpp-stack/ocpp-ts": minor
---

A connection that replaces another keeps what its station sends, while the first ends, within two new `WebSocketListenerLimits`: `maxKeptFrames` (64 events by default, each text, binary frame, pong, error or close counting one) and `maxKeptBytes` (1 MiB of text in UTF-8 by default), both integers from 0 to 2^31 − 1, checked before any I/O. Beyond either, the handshake fails as `{ kind: "limit", bound: "kept" }`, told as a `limit` event then `handshake-rejected`, and the new socket is terminated at once. Before, a peer holding both connections could make the listener keep its throughput for up to `handshakeTimeoutMs`.
