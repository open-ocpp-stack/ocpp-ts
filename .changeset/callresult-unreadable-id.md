---
"@open-ocpp-stack/ocpp-ts": patch
---

A CALLRESULT whose message id cannot be read (missing, not a string, empty, or longer than 36 characters) is no longer answered with a CALLERROR `"-1"`, an error response to a request: OCPP 2.0.1 now drops it, as P4-201 §4.2.3 allows, and OCPP 2.1 answers it with a CALLRESULTERROR `"-1"` `RpcFrameworkError`, as P2-21 FR.06 requires a CALLRESULTERROR, its `"-1"` id being this SDK's interpretation (ADR 0005). Text that is not JSON or not an array, and a CALL whose id cannot be read, keep their CALLERROR `"-1"`. In every edition, `"-1"` is now reserved: a session never gives it to a CALL, and asks its `ids` generator again when given it, as for an id in use, so a CALLERROR `"-1"` of the peer can no longer settle a pending CALL.
