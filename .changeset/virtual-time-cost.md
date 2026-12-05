---
"@open-ocpp-stack/ocpp-ts": patch
---

Virtual time costs less per scheduled task: `createVirtualTime` keeps its pending tasks in a heap, by due time and then scheduling order, instead of scanning them all for each task, and settles microtasks through one reused `MessageChannel` instead of a new one each time. The order of the tasks and the microtasks it settles are unchanged.
