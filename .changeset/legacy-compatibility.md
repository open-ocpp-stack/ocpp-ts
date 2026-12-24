---
"@open-ocpp-stack/ocpp-ts": minor
---

Compatibility profiles on OCPP 1.2 and 1.5 JSON sessions: `defineCompatibilityProfile` takes these versions, and their sessions run the rules in `strict`, `audit` and `apply`. The rename of the `values` of the GIR OCPP-J 1.5 page to `value`, in `MeterValues` and `StopTransaction` requests, is the one rule allowed above signed SampledValues; it moves the list as it is.
