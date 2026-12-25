---
"@open-ocpp-stack/ocpp-ts": minor
---

`/rpc` exports `OutgoingAction`, `CallArguments`, `CallResult` and `CallHandlers`, to write functions around `call` and `onCalls`, and `VendorAction` and `VendorActions`, without which a consumer that emits declarations could not export an inferred offer, endpoint or session with vendor actions. The error on a session of several versions, bindings or roles says to narrow it.
