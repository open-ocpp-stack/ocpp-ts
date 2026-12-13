---
"@open-ocpp-stack/ocpp-ts": minor
---

Add the transport SPI, `/rpc/transport`, for the SOAP package's transport (ADR 0019): `createSoapEndpoint` and `openLogicalSession` open sessions over a channel another package encodes, on the same engine, handlers and middleware as OCPP-J. `defineOffer` takes `binding: "soap"` on OCPP 1.6. An endpoint offers one binding: `createStation`, `createCsms` and the WebSocket and memory transports take JSON offers only. Endpoints tell two new event types for a connection no socket backs, `logical-connection-opened` and `logical-connection-closed`, with `reason` `closed` or `expired`. `/rpc/transport` also re-exports `systemScheduler`, the SDK's timers, for a transport's own deadlines.
