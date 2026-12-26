---
"@open-ocpp-stack/ocpp-ts": patch
---

`globalClient` sends keepalive pings under Bun, and terminates a socket that the SDK drops.
