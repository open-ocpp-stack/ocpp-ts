---
"@open-ocpp-stack/ocpp-ts": minor
---

The action types and `authorizeAction` take the binding, `json` by default: `ActionName<V, B>`, `CallAction<V, Sender, B>`, `SendAction<V, Sender, B>` and `authorizeAction({ binding })`. On OCPP 1.6 SOAP the 11 Security Whitepaper actions are excluded from the types and refused as `binding-not-supported` in both directions, SEND never travels over SOAP, and `soap` with 2.0.1 or 2.1 does not compile and throws a `TypeError`. Actions registered with `defineAction` are refused on SOAP. `AuthorizationReason` gains `binding-not-supported`: an exhaustive `switch` over the reasons needs a case for it.
