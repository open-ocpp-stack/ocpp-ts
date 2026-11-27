---
"@open-ocpp-stack/ocpp-ts": minor
---

Events tell more, and leave out what the peer chose. A `message-queued` event tells when the session takes an outgoing CALL, SEND or reply into its queue, before its outgoing `frame`. `events(endpoint, { buffer })` streams the events of an endpoint as an `AsyncIterable` with a bounded buffer: once full, it drops each new event and counts it in a read-only `dropped`, and `return()` or `break` ends it; `types`, a non-empty array, keeps only some types. Breaking for readers: the `code` of a `call-result-error` event is a code of 2.1 or `non-standard`, and the diagnostics of a `compatibility` event have no `instancePath`; the capture of the offer gets the code as sent and the failure with its paths.
