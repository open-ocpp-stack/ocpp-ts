---
"@open-ocpp-stack/ocpp-ts-soap": minor
---

The OCPP-S transport, from `@open-ocpp-stack/ocpp-ts-soap/transport`: `createSoapCsms` and `createSoapStation` run OCPP 1.6S on the SDK's engine, with a runtime-neutral `handle(request)` for the host's HTTP server. A CSMS request goes through authentication (before any byte is read), bounded decoding, identity authorization, the callback address (normalized, `https:` only by default, no userinfo or fragment, a required `acceptCallback` policy, `callbackAllowlist` for exact origins) and the session of its identity, which expires after `idleMs` without activity. An unknown action is answered `wsa:ActionNotSupported` with its `ProblemAction`. `decodeSoap` takes a `reply` option, and `encodeSoapFault` a `problemAction`.
