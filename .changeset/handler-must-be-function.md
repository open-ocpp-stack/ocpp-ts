---
"@open-ocpp-stack/ocpp-ts": patch
---

`onCall` and `onSend` throw a `TypeError` ("An action handler must be a function") for a handler that is not a function, as `onCalls` does, and register nothing.
