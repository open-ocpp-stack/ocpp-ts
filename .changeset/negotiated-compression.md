---
"@open-ocpp-stack/ocpp-ts": minor
---

A `connection-opened` event now reports the compression of its WebSocket handshake: `compression` is `"permessage-deflate"`, `"none"` or `"unknown"`, as far as the adapter can tell from what was negotiated, never from what was offered or configured; the negotiated parameters are not reported. A custom adapter's socket gives it through a new optional `extensions`, and reports `"unknown"` without it.
