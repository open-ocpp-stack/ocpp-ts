---
"@open-ocpp-stack/ocpp-ts": patch
---

A WebSocket connection that its runtime fails over a frame RFC 6455 forbids is reported with the close code the runtime sent, 1002, 1007 or 1008, and the initiator `local`, not as a network loss with 1006 ([#285](https://github.com/open-ocpp-stack/ocpp-ts/issues/285)). `ws` and `bunServerAdapter` tell it from an allowlist of what their runtime says; `globalClient`, whose runtime names no fault, still reports 1006 and `network`. A length past 2^53 − 1 on `ws` is a `frame-bytes` limit, as it is on Bun.
