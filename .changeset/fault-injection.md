---
"@open-ocpp-stack/ocpp-ts": minor
---

Add deterministic fault injection to `/testing`: `createFaultyClient` and `createFaultyServer` wrap a WebSocket adapter so that a nominal station or CSMS meets dropped, delayed, duplicated, reordered, rewritten or closing frames, chosen per frame by a plan, with a bounded trace of every decision and delivery as evidence.
