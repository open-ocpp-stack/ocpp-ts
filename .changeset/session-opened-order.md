---
"@open-ocpp-stack/ocpp-ts": patch
---

A synchronous `session-opened` listener can call the session it is told about, such as `handle.session` of a reconnecting connector: the session is registered before the event is told, and no longer throws `TypeError: Expected an SDK-negotiated session`. No event of a session reaches the endpoint before its `session-opened`: the events of a frame that a transport delivers inside `subscribe`, and of its end, are held, then told after it, in order.
