---
"@open-ocpp-stack/ocpp-ts": patch
---

A client socket that tells through `sendWithCompletion` with a `NotTransmittedError` that a text never left fails its CALL as `transport`, not `outcome-unknown`.
