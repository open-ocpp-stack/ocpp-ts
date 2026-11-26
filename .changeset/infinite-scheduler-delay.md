---
"@open-ocpp-stack/ocpp-ts": patch
---

A scheduler from `createTimerScheduler`, `systemScheduler` included, arms no timer for a task with an infinite delay: the task never runs, as before, and no longer keeps the process alive. Its cancel function does nothing.
