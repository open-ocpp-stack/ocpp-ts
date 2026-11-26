---
"@open-ocpp-stack/ocpp-ts": minor
---

Opt-in JSON decoding of the OCPP 1.6 DataTransfer `data`: `defineDataTransfer({ …, dataEncoding: "json" })` validates the decoded value against the registered schema and returns it as `decodedData` on a successful `validate` or `safeParse`. The payload keeps the received text. A text that is not JSON fails at `/data` with the keyword `dataEncoding` and the code `PropertyConstraintViolation`. Other versions refuse the option, in the types and with a `TypeError`. Registrations without it give the same results as before.
