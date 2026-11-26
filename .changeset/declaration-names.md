---
"@open-ocpp-stack/ocpp-ts": minor
---

A project that emits declarations can export an inferred offer, endpoint, session, event, `connectMemory` result or endpoint options: `/rpc` exports the types `OfferIdentity`, `EndpointIdentity`, `SessionIdentity`, `Offers` and `EventBase`, and `/transports/memory` exports `MemorySessions`. The identity types have no value. Before, such a declaration failed (TS4023, TS4094, TS2883) or, for an offer, became `any` without an error.
