---
"@open-ocpp-stack/ocpp-ts": patch
"@open-ocpp-stack/ocpp-ts-soap": patch
---

Let a handler send what must come after its reply: `afterReply` of its context runs a task once the reply has left, and tells what became of it (#449).
