---
"@open-ocpp-stack/ocpp-ts": patch
---

A CALL whose id is over 36 characters is answered with that id, and a payload that is not an object gets the same error code from the validator as from a session
