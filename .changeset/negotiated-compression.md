---
"@open-ocpp-stack/ocpp-ts": minor
---

A `connection-opened` event now reports the compression of its WebSocket handshake: `compression` is `"permessage-deflate"`, `"none"` or `"unknown"`, as far as the adapter can tell: `"permessage-deflate"` only from what the handshake negotiated, never from an offer or a configuration, and `"none"` when nothing was negotiated or nothing could be (compression off, or no offer); the negotiated parameters are not reported. A custom adapter's socket gives it through a new optional `extensions`, and reports `"unknown"` without it.
