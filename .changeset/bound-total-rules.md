---
"@open-ocpp-stack/ocpp-ts": minor
---

The compatibility profiles of an offer, or of one side of a connection, hold at most 256 rules in all. `defineOffer` and the connection throw a `TypeError` beyond, whatever the mode, since each rule selected for a message walks its payload.
