---
"@open-ocpp-stack/ocpp-ts": minor
---

`callResultError(session, messageId, code, description?, details?)` lets an application answer with a CALLRESULTERROR, on 2.1, a valid CALLRESULT that it cannot process (P2-21 I08). The id is that of a CALL of the session that its CALLRESULT settles with a value; anything else is `not-correlated`, once by CALL. Other editions do not compile, and are `unsupported-version` at runtime. Its receipt, `CallResultErrorReceipt`, tells with `replaced` when an error that could not be encoded or did not fit was written as `InternalError`.
