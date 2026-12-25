---
"@open-ocpp-stack/ocpp-ts": patch
---

`connectWebSocket` takes `onSession`, called with the session of each connection, reconnections included, before its first frame: the place to register the handlers of a station
