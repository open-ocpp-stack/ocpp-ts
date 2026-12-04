---
"@open-ocpp-stack/ocpp-ts": minor
---

An OCPP 1.2 or 1.5 offer takes `specificationDivergences`, `"ignore"`, `"warn"` (the default) or `"block"`: the level at which its sessions apply the specification divergence rules. At `"block"`, a payload that only a rule refuses is invalid: an outgoing message fails as `invalid-payload`, with the `rule` in its diagnostic, and an incoming CALL gets a CALLERROR before any handler. At `"warn"`, a session still drops the warnings: it emits no event for them. On 1.6, 2.0.1 and 2.1 the option does not compile, and `defineOffer` throws a `TypeError`.
