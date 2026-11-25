---
"@open-ocpp-stack/ocpp-ts": minor
---

Sessions run on an RPC engine that works on decoded messages. `docs/rpc.md` of the repository describes what a session does with each message. Breaking: a CALL whose action is known and has no handler is answered `NotSupported` instead of `NotImplemented`. Breaking: a frame that the codec refuses is answered as `decodeFrame` reports it due, with a CALLERROR, or on 2.1 a CALLRESULTERROR when it is the first reply to a CALL, instead of being ignored. Breaking: a CALL whose id is that of a CALL still being handled is answered `GenericError` and does not reach its handler; if the codec refuses its number of elements or its action, it gets the code of the codec instead.

Breaking: a refused CALLRESULT or CALLERROR settles the call in flight with its id as an `invalid-response` failure instead of leaving it pending. Breaking: on 2.0.1 and 2.1 a CALLERROR whose description exceeds 255 characters is one of them, and no longer a `remote` failure.

Breaking: every `SessionEvent` has a `sequence` and a date `at`, by the clock of the endpoint, and there are three new types: `refused-frame`, `invalid-response` and `write-failure`. An exhaustive `switch` over the types needs a case for each. A reply that the transport does not take is a `write-failure` instead of a `receive-error`.

Breaking: `/model` and the root entry point no longer export the names of the M0 prototype: `prototypeActions` (`/model` only), the `BootNotification16*`, `BootNotification2x*`, `Reset16*`, `Reset2x*` and `NotifyPeriodicEventStream` aliases, and `EndpointConfig`. Use `actionCatalog`, the payload types of `/model/v16`, `/model/v201` and `/model/v21`, and `Endpoint` of `/rpc`.
