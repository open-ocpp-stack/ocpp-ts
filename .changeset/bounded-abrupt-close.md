---
"@open-ocpp-stack/ocpp-ts": patch
---

A WebSocket connection whose socket has no `terminate`, as a custom adapter may give, now ends within `handshakeTimeoutMs` when a pong does not come or a write does not end. The socket is still closed with 1001, never 1006; if it has not told its close by then, the SDK ends the connection with 1006, `clean: false` and the initiator `network` or `limit`, and ignores what the socket tells afterwards. Before, a peer that never answered kept the connection open, and `close` of the listener or the connector waited for it with no bound. The runtime may keep the socket itself until it gives up on its own.
