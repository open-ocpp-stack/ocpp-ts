---
"@open-ocpp-stack/ocpp-ts": minor
"@open-ocpp-stack/ocpp-ts-soap": minor
---

**Breaking for types:** OCPP 1.2 and 1.5 sessions over SOAP, one version per endpoint. `defineSoapOffer({ version })` takes `"1.2"`, `"1.5"` or `"1.6"` (1.6 by default), and `createSoapCsms` and `createSoapStation` serve the version of their one offer. `NegotiatedSession` gains the 1.2 and 1.5 SOAP sessions, so a session narrowed to `binding: "soap"` needs its `version` narrowed too; `defineBindingOffer` takes the three versions.
