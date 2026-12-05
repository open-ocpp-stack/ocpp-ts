---
"@open-ocpp-stack/ocpp-ts": minor
---

A `queue-full` event tells when the queue of a session refuses an outgoing CALL, SEND or reply for one of its bounds, with `messageType`, `messageId`, `action` (absent for a reply) and `bound`: `bytes` when the text alone exceeds `maxBytes` or would with those that wait, `messages` when `maxMessages` of them wait. The `Result` of a CALL or a SEND still ends as `queue-full`; a refused reply, which the peer never gets, still gives `write-failure` after the event. New event types may come in a minor release, so a `switch` on `type` keeps a default branch.
