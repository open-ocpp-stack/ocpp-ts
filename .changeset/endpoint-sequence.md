---
"@open-ocpp-stack/ocpp-ts": minor
---

Every endpoint event has an `endpointSequence`: from 1, strictly increasing over all the connections of the endpoint, it orders the events of a station or a CSMS across connections. `sequence` keeps its meaning: a forwarded event keeps the one it has in its session. An event takes its `endpointSequence` when it is told, so one of a session forwarded while the endpoint has no listener takes none.
