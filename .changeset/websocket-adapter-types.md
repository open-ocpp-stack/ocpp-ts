---
"@open-ocpp-stack/ocpp-ts": minor
---

A custom WebSocket adapter can be typed from `/transports/websocket` alone. The entry point exports the types a `ClientAdapter` or a `ServerAdapter` reaches: `ClientOutcome` and `ClientSocket` for a client, `UpgradeRequest` and `AcceptedSocket` for a server, and the `Socket` and `SocketListener` they share.
