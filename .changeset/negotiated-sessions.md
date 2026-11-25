---
"@open-ocpp-stack/ocpp-ts": minor
---

Sessions are negotiated. `defineOffer` defines a profile of OCPP 1.6, 2.0.1 or 2.1 with its schemas and extension registries, `createStation` and `createCsms` take offers in order of preference, and `SessionOf` gives the sessions an endpoint can have. Breaking: `connectMemory` takes a station and a CSMS instead of two profiles and returns a `Result`, with a `no-common-offer` failure. Its `link` option is the memory link to connect over, once per link: one that has already ended is a `disconnected` failure. Breaking: message ids are random UUIDs instead of `"1"`, `"2"`…, and come from the `ids` generator of the endpoint. `Session` has a fourth type parameter for the vendor actions of its offer.

Sessions send and handle every action of their version, binding and role, with the generated payload types. Breaking: an incoming CALL that a session may not receive is answered with the code of `authorizeAction`, `NotSupported` for a known action, instead of `NotImplemented`. Breaking: the types refuse an action that is a union. Breaking: the first type argument of `onSend` is the action; the outcome of the handler, its only one before, is the second.

Sessions also send and handle the vendor actions that `defineAction` registers in their offer, with their own payload types and schemas. Each side uses its own registry, and the `routes` decide of the direction at run time.

Sessions check every payload with the validator of their offer, and a DataTransfer response with the keys of its request. Breaking: an invalid request is an `invalid-request` failure of `call`, `submit` and `send` and is not sent, an invalid incoming CALL is answered with the code of the validation failure, an invalid response of the peer is an `invalid-response` failure with that `failure`, and an invalid response of a handler is answered with `InternalError`. An exhaustive switch over the kinds of `CallFailure` or `SendFailure` needs a case for `invalid-request`.
