---
"@open-ocpp-stack/ocpp-ts": minor
---

Ignore the copy of a CALL that is being handled (same id, action and payload) and emit a `duplicate-call` event, instead of answering it with a `GenericError` that settled the sender's call. Another CALL with an id in use is still refused.
