---
"@open-ocpp-stack/ocpp-ts": patch
---

A simulator can write any text on the connection of a running JSON session with `sendRaw`, and take the frames it wants for itself with `claimFrames`; both are told as `raw-frame` events, from the entry point `/rpc/testing`
