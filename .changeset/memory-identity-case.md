---
"@open-ocpp-stack/ocpp-ts": minor
---

`connectMemory` takes `identityCase`, as `listenWebSocket` does, and the CSMS of a memory link now keys the message-id history and the orphaned handlers of a station as a listener would: on its identity in ASCII lowercase, on every version by default, so `CP1` and `cp1` share them where they used to be two stations. `"sensitive"` keeps the case of a 1.6 identity; a 2.x identity stays case-insensitive. The station side keeps the identity as given, as over WebSocket, and events carry it as given. Any other value throws a `TypeError` before the link is used.
