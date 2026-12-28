---
"@open-ocpp-stack/ocpp-ts": patch
---

`/transports/websocket` exports `encodeStationIdentity(identity, versions)`, which gives the path segment of a station identity or refuses it as `connectWebSocket` does, without connecting (#485), and the type of its failure, `IdentityFailure`.
