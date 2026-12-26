---
"@open-ocpp-stack/ocpp-ts": patch
"@open-ocpp-stack/ocpp-ts-soap": patch
---

The `message-observed` event of a SOAP message has the `MessageID` and the `RelatesTo` of its envelope and, with `observation: "raw"`, its decoded payload (#441).
