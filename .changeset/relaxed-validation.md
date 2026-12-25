---
"@open-ocpp-stack/ocpp-ts": patch
---

A simulator can receive the CALLs that validation refuses with `onInvalidCall` and send invalid ones with `submitUnchecked`; the `invalid-payload` event tells why and whether the CALL was admitted for that handler, from the entry point `/rpc/testing`
