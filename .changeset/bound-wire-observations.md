---
"@open-ocpp-stack/ocpp-ts": patch
---

A wire observation no longer carries the peer's strings at any length. The message id of a refused frame beyond the 36 UTF-16 code units of a message id (J16 §4.1.4, P4 §4.1.4) is cut to them and marked with `…`, as in a `refused-frame` event, and an action or the code of a CALLERROR or CALLRESULTERROR beyond 64 UTF-16 code units is cut to them and marked with `…`, as action names are in the messages of the validator. A string within its limit is kept as it was read.
