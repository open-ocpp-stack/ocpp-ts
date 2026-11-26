---
"@open-ocpp-stack/ocpp-ts": minor
---

A reply is matched against the CALLs of its own connection only. A CALLRESULT or a CALLERROR received on one connection for a CALL written on another connection of the same station identity is an `unmatched` `late-response`, without an action: it settles nothing, and on 2.1 it is never answered with a CALLRESULTERROR. The ids stay unique across the connections of a station identity.
