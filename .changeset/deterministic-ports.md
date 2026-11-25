---
"@open-ocpp-stack/ocpp-ts": minor
---

`/rpc` exports the types of the ports that sessions will use: `Clock`, `Scheduler`, `IdGenerator`, `Transport` and `TransportListener`. A new `/testing` entry point gives deterministic tests a `createVirtualTime`, whose clock and scheduler move only with `advance`, and reproducible ids with `createSeededIds`. No session uses them yet.
