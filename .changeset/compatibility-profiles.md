---
"@open-ocpp-stack/ocpp-ts": minor
---

A new `/compatibility` entry point exports `defineCompatibilityProfile`, which checks and freezes an opt-in profile of named rules for the deviations of a peer: `remove-null-optional-property` and `rename-property` on a JSON Pointer path, and `accept-long-error-description` on OCPP 2.0.1 and 2.1. A profile is for OCPP 1.6, 2.0.1 or 2.1: one for 1.2 or 1.5 is refused, since no session has these versions. A rule concerns one CALL action that every version of the profile has, and one direction. A rule cannot change signed data or what holds it: an inventory of signed properties per version and action, checked against the schemas, and any name with `signature`, `signed` or `signing`. When a message is received, a rename whose moved value holds such a name, at any depth, is rejected (`signed-data`), for what the schemas leave open such as `customData`. A profile holds at most 64 rules.

`defineOffer` takes `compatibility`: profiles, and a mode, `strict` by default. Their rules run on an incoming payload of a CALL, or of a CALLRESULT to a CALL sent, that strict validation refuses, and change a property only where its diagnostics point. `audit` refuses it as before, and `apply` hands over what the rules make of it, if strict validation accepts that. A `compatibility` event has the failure of strict validation and the outcome of each rule; the `capture` of the offer gets the original and the normalized payload. The rules of a message change at most 256 objects: beyond, none is applied, the message gets its strict outcome, and the event has the verdict `too-many-matches`. `/rpc` exports the type `CompatibilityOptions`. Offers without `compatibility` do not change.

`connectMemory` takes `compatibility: { station?, csms? }`: for this connection alone, what replaces the `compatibility` of the offer that a side negotiated, profiles and mode, `strict` by default, checked as that of the offer against the version negotiated. The capture stays that of the offer.

Breaking: `SessionEvent` gains `compatibility`, and an exhaustive `switch` needs a case for it.
