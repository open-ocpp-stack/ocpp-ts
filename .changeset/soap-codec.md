---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

A new package, `@open-ocpp-stack/ocpp-ts-soap`: the OCPP-S codec. It writes and reads SOAP 1.2 envelopes with WS-Addressing headers and `chargeBoxIdentity` for the OCPP 1.6 services, generated from the pinned 1.6 WSDLs, and SOAP 1.2 Faults. A refused message names the Fault code its sender is owed. Untrusted XML is bounded in bytes, depth, elements and attributes; a document type declaration, an entity, a processing instruction or a namespace error is refused, and the parser's failures are refusals. Header blocks follow the SOAP 1.2 role and `mustUnderstand` model, and whatever the encoder writes, the decoder reads back. It depends on `fast-xml-parser` and takes `@open-ocpp-stack/ocpp-ts` as a peer; the SDK itself is unchanged.
