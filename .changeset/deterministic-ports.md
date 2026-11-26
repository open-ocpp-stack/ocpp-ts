---
"@open-ocpp-stack/ocpp-ts": minor
---

`/rpc` exports the types of the ports that sessions will use: `Clock`, `Scheduler`, `IdGenerator`, `Transport` and `TransportListener`. A new `/testing` entry point gives deterministic tests a `createVirtualTime`, whose clock and scheduler move only with `advance`, and reproducible ids with `createSeededIds`. `/transports/memory` exports `createMemoryLink`, a pair of `Transport` ends in memory whose frames a script loses, delays or duplicates, with the types `MemoryLink`, `MemoryFrame` and `MemoryDelivery`. No session uses them yet.
