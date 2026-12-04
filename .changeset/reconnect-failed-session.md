---
"@open-ocpp-stack/ocpp-ts": patch
---

When the session of a reconnection fails to open, the handle of `connectWebSocket` now gives the previous connection's `session` and `connectionId` again, together, and `close` still rejects with the error. Before, it gave the new session, which the endpoint never registered, so a `call` on it threw instead of failing as `closed`, and the `connectionId` of the failed connection.
