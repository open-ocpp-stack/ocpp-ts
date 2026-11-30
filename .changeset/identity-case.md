---
"@open-ocpp-stack/ocpp-ts": minor
---

`listenWebSocket` takes `identityCase`: `"insensitive"` (the default) keys the duplicates, the message-id history and the orphaned handlers of a station on its identity in ASCII lowercase on every version, as before; `"sensitive"` keeps the case of a 1.6 identity, so 1.6 `CP1` and `cp1` are two stations. A 2.x identity stays case-insensitive whatever the option, so 1.6 `abc` and 2.x `ABC` are still one station. Any other value throws a `TypeError` before listening.
