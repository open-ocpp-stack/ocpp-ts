---
"@open-ocpp-stack/ocpp-ts": minor
---

`send` takes `SendOptions`: a `signal`, and the `writeMs` deadline of the SEND, from its submission to the end of its write. Given up before its write starts, a SEND is `canceled` or `deadline`. After, it is `outcome-unknown`. A `call-result-error` event tells of each CALLRESULTERROR received on 2.1, with the action of the CALLRESULT when the session remembers it, and changes nothing else.

Breaking: on 2.1 a session answers an invalid CALLRESULT, one that its schema refuses included, with one CALLRESULTERROR when it is the first reply to a CALL that it remembers, in flight or late. A duplicate or an unmatched one is not answered. Breaking: `SessionEvent` gains `call-result-error`, and an exhaustive `switch` needs a case for it.
