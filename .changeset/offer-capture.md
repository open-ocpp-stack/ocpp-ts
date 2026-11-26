---
"@open-ocpp-stack/ocpp-ts": minor
---

Privacy by default: events carry metadata only. `defineOffer` takes `capture`, a function that gets what the peer sent with an event of the sessions of the offer, frozen, with the event itself, after its listeners. Without it, nothing is captured. A `call-result-error` event has the code of the peer, and the capture gets its description and details. A `compatibility` event has no payload, and the capture gets the original and the normalized one. `/rpc` exports the type `CapturedContent`.
