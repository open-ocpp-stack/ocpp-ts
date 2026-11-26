---
"@open-ocpp-stack/ocpp-ts": minor
---

`/rpc` exports the types of the ports of sessions: `Clock`, `Scheduler`, `IdGenerator`, `Transport` and `TransportListener`. A new `/testing` entry point gives deterministic tests a `createVirtualTime`, whose clock and scheduler move only with `advance`, and reproducible ids with `createSeededIds`. `/transports/memory` exports `createMemoryLink`, a pair of `Transport` ends in memory whose frames a script loses, delays or duplicates, with the types `MemoryLink`, `MemoryFrame` and `MemoryDelivery`. Sessions use the ids and the transport, over a memory link with the `link` option of `connectMemory`, and date their events by the clock of their endpoint. They run the deadlines of their CALLs, writes and handlers on its scheduler.
