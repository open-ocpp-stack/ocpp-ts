---
"@open-ocpp-stack/ocpp-ts": patch
---

`globalClient` sends keepalive pings under Bun, and terminates a socket that the SDK drops. A pong that a client adapter tells within `ping` itself counts.
