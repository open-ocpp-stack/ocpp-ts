---
"@open-ocpp-stack/ocpp-ts": minor
---

`connectMemory` takes `identityCase`, as `listenWebSocket` does, and the CSMS of a memory link now keys the message-id history and the orphaned handlers of a station as a listener would: on its identity in ASCII lowercase, on every version by default. **Breaking:** `CP1` and `cp1` therefore share them where they used to be two stations. On 1.6, `"sensitive"` keeps them apart, as before; a 2.x identity is folded either way, as 2.0.1 and 2.1 require. The station side keeps the identity as given, as over WebSocket, and events carry it as given. Any other value throws a `TypeError` before the link is used.
