---
"@open-ocpp-stack/ocpp-ts": patch
---

A session that fails to open once its `session-opened` has been told, because its transport throws in `subscribe` for instance, is now ended at once with a `session-ended` whose `initiator` is `local`, after the events held for it: every `session-opened` is followed by exactly one `session-ended`. Its connection id leaves the live connections of the endpoint, so the `ids` may give it again, the history of its identity is released, and the caller still gets the error as it was thrown. Before, the endpoint kept the connection id and told no `session-ended`. With `connectMemory`, a CSMS session that fails to open also closes the link, so the station session already open ends with `peer` instead of staying open on a link no CSMS session uses.
