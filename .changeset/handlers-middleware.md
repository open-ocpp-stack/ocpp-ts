---
"@open-ocpp-stack/ocpp-ts": minor
---

Handlers get a context: the session, the message id, the action, the station identity, an `AbortSignal` that aborts at their deadline and at the end of the connection, and the time of the message. A handler that returns `rejectCall(code, description?, details?)` answers its CALL with a CALLERROR of its edition. `onCalls` registers several CALL handlers, all or none. `createStation` and `createCsms` take `middleware`, which runs around the handlers once a message is authorized and validated, and `handlers`, their limits. `docs/rpc.md` of the repository describes them, with a middleware that refuses a station before boot acceptance. New types: `HandlerContext`, `ConnectionContext`, `HandlerLimits`, `InboundOutcome`, `Middleware` and `Rejection`.

Breaking: a session handles at most 16 CALLs and SENDs at a time, each within 30 seconds. Above the bound a CALL is answered `GenericError` and a SEND is dropped, with the new `overload` event. At the deadline the CALL is answered `InternalError`, and what its handler gives later is ignored. Set `handlers: { maxInFlight, deadlineMs }` for other limits, `deadlineMs: null` for no deadline.

Breaking: the `handler-error` event has a `reason`: `exception`, `response`, `middleware` or `deadline`. Code that builds one must give it, and an exhaustive `switch` over the types of `SessionEvent` needs a case for `overload`. Breaking: the second argument of a handler is its context, so one whose second parameter is of another type no longer compiles.
