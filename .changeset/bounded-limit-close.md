---
"@open-ocpp-stack/ocpp-ts": patch
---

A WebSocket connection closed for a limit, with 1009 for a frame over `maxFrameBytes` or 1003 for a binary frame, now has the bound of a local close: a peer that does not answer within `handshakeTimeoutMs` is terminated, and a socket without `terminate` is ended by the SDK with 1006 and `clean: false`. The initiator stays `limit`, and a terminated connection keeps the code it sent. Before, nothing bounded that close, and `close` of the listener or the connector waited for the peer, since a later close is ignored.
