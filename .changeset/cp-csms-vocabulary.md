---
"@open-ocpp-stack/ocpp-ts": minor
---

Breaking: adopt the `cp`/`csms` vocabulary of Open OCPP Trace v1.1 for SDK role identifiers. The `Role` and `ActionRole` value `"station"` is now `"cp"`, `prototypeActions.station` is now `prototypeActions.cp`, `connectMemory` takes `cpOffer` and returns `{ cp, csms }` instead of `{ station, csms }`, and the `WireDirection` values `"station-to-csms"` and `"csms-to-station"` are now `"cp-to-csms"` and `"csms-to-cp"`. There is no other behaviour change: untyped JavaScript callers that still pass `"station"` get the existing unknown-role refusal (`authorizeAction` throws a `TypeError`, an extension route naming `"station"` is refused, and `connectMemory(...).station` is `undefined`).
