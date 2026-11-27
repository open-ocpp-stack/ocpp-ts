---
"@open-ocpp-stack/ocpp-ts": patch
---

A session no longer writes a text that ended while its write deadline was set: it ends as `canceled` or `closed`, and a scheduler that throws there leaves no CALL in flight, so a reply in the same turn is `unmatched` and answered with no CALLRESULTERROR. With a bound of 0, what a scheduler sends while a CALL that starts at once sets its deadlines is refused as `queue-full`, and no `late-response` follows the end of the connection.
