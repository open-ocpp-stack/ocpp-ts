---
"@open-ocpp-stack/ocpp-ts": minor
---

`/rpc/testing` exports `noReply()`, which a handler or a middleware returns to leave a CALL unanswered: nothing is written, the handler's place is free at once, and `afterReply` gets the new outcome `withheld` (#482). For a simulator that stays silent or answers with `sendRaw`. Breaking for types: `ReplyOutcome` and `InboundOutcome` have one more kind each.
