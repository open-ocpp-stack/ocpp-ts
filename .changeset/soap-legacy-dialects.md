---
"@open-ocpp-stack/ocpp-ts": minor
"@open-ocpp-stack/ocpp-ts-soap": minor
---

**Breaking for types:** `SoapVersion` is `"1.2" | "1.5" | "1.6"`. The SOAP package has the OCPP 1.2 and 1.5 dialects, `/v12` and `/v15`, generated from the pinned WSDLs, which the codec and `validateSoapPayload` take: the 1.2 responses carry the WS-Addressing default action Apache CXF computes, as the 1.2 WSDLs declare none, and a 1.5 meter value's `value` is character content with attributes (`SoapField` `text` and `attribute`). `RequestOf` and `ResponseOf` on `"soap"` have the 1.2 and 1.5 messages, which `/model/v12` and `/model/v15` export in a `soap` namespace. Sessions stay 1.6 only.
