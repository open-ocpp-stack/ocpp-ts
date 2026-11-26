---
"@open-ocpp-stack/ocpp-ts": minor
---

Breaking: a session refuses a new CALL (`GenericError`) or drops a new SEND while 64 handlers are past their deadline and have not ended, until one ends. JavaScript cannot stop a handler that ignores its signal; this bounds what the endpoint keeps. The `overload` event has a `bound`: `in-flight` for the first bound, `overdue` for this one. Set `handlers: { maxOverdue }` for another bound.
