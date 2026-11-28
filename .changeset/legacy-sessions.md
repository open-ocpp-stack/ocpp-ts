---
"@open-ocpp-stack/ocpp-ts": minor
---

Sessions on OCPP 1.2 and 1.5. `defineOffer` takes `{ version: "1.2" | "1.5", binding: "json" }`, on the JSON binding this project derives from the WSDLs (ADR 0008), not an OCA one, and the negotiation selects these versions as any other. Their sessions are typed by `./model/v12` and `./model/v15`, follow the 1.6 frame rules and error codes, and run over the memory link only: `connectWebSocket` and `listenWebSocket` throw a `TypeError` before any I/O when an endpoint offers either, which has no subprotocol yet. No compatibility profile is for these versions, and the project claims no interoperability for them.
