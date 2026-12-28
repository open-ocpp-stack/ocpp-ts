---
"@open-ocpp-stack/ocpp-ts": patch
---

`/transports/memory` exports `acceptMemory(csms, link, options)`, which opens the session of a CSMS alone on a memory link, for a station that is not an SDK endpoint (#498).
