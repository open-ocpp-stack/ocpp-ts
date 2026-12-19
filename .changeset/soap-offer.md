---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

**Breaking:** a SOAP session validates its payloads as OCPP-S, with `validateSoapPayload`, through the offer of `defineSoapOffer({ extensions? })` from `/transport`, which replaces `defineOffer({ version: "1.6", binding: "soap" })`. `SoapEncodeFailure` gains the `constraint` it broke, and an encoder refusal ends a CALL as `invalid-payload`.
