---
"@open-ocpp-stack/ocpp-ts": minor
"@open-ocpp-stack/ocpp-ts-soap": minor
---

**Breaking for types:** `RequestOf` and `ResponseOf` take a binding, `"json"` by default; on `"soap"` they are the messages of the OCPP 1.6 WSDLs (`meterValue` optional in `MeterValues.req`, required lists as non-empty tuples, no `Celcius`), which the calls and handlers of a SOAP session, and the SOAP encoders, now use. `/model/v16` exports the types that differ in a `soap` namespace.
