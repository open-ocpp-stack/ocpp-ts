---
"@open-ocpp-stack/ocpp-ts": minor
---

Endpoints have events. `onEvent(endpoint, type, listener)` takes a station or a CSMS, before any connection: it gets `session-opened` and `session-ended` (with `initiator`: `local`, `limit`, `peer` or `network`), numbered among the events of the endpoint, and every event of its sessions, which keeps its `sequence`. Each carries the `connectionId` and the `identity` of its connection, and none of a session follows its `session-ended`. Every session takes a `connectionId` from the `ids` of its endpoint before its first message id, so with `createSeededIds` the message ids of a session move one place along the generator.
