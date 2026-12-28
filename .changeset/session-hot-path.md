---
"@open-ocpp-stack/ocpp-ts": patch
---

A session takes less CPU for each message: 10 to 27 % less for a CALL and its reply, by runtime and payload. The clock is not read for an event that has no listener.
