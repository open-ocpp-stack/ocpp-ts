---
"@open-ocpp-stack/ocpp-ts": minor
---

Add a passive wire inspector to `/wire`: `createWireInspector` observes OCPP-J text frames without changing them, reports direction, size, timestamp and envelope metadata decoded by the codec, keeps the raw text only on request within a UTF-8 byte limit, does nothing when no observer is set, and never throws.
