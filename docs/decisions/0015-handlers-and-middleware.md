---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# Handlers and middleware

## Context and Problem Statement

[ADR 0001](0001-functional-session-api.md) gives one handler per action, and
[ADR 0011](0011-rpc-engine-on-decoded-messages.md) leaves the handler context, the
deadline, the bound and the middleware to
[#22](https://github.com/open-ocpp-stack/ocpp-ts/issues/22). A handler can only answer a
response, or fail. It cannot refuse with a code, and nothing limits what it takes. What
does a handler get and give, and what may run around it, without weakening what the
session already guarantees?

## Decision Drivers

- The session never hands an application a value that its public type excludes, and never
  sends one that its edition refuses.
- Middleware must not bypass the authorization, the validation, the bound or the deadline.
- A CSMS must be able to refuse a station before boot acceptance, whatever its action
  (P2-201 and P2-21 FR.04, B02.FR.09 and B03.FR.07, "SHALL"; J16E §3.10, "RECOMMENDED").
- A handler that never ends must not stop a session for good.
- A CALL gets one answer.
- Expected failures are values, and nothing of an exception travels.
- The API is made of functions ([ADR 0001](0001-functional-session-api.md)).

## Considered Options

For how a handler refuses a CALL:

- A branded value, which the handler returns
- An exception that the session recognizes

For where middleware runs:

- After the validation, around the lookup of the handler
- After the lookup of the handler
- Before the validation

For what middleware gets:

- The context of the message, without its payload
- The payload too

For a middleware that ends before the `next` that it called:

- It ends once `next` has ended
- Its outcome is taken at once

For the outcome of a middleware:

- Checked again, unless it is the frozen outcome of `next`
- Checked once, at the end

For the deadline:

- Over the middleware and the handler, and it frees the slot
- Over both, and the slot is held until the handler ends
- Over the handler alone

For a CALL above the bound:

- A CALLERROR `GenericError`
- A CALLERROR `InternalError`
- No answer
- A queue

For how middleware is registered:

- A list of functions, fixed when the endpoint is created
- Registration at run time
- Decorators or a container

## Decision Outcome

Chosen options: "A branded value", "After the validation, around the lookup of the
handler", "The context of the message, without its payload", "It ends once `next` has
ended", "Checked again, unless it is the frozen outcome of `next`", "Over the middleware
and the handler, and it frees the slot", "A CALLERROR `GenericError`" and "A list of
functions, fixed when the endpoint is created". All of them are implementation policy.

- **CallError**: `callError` gives a frozen value, branded at run time and in the types.
  The handler returns it. An object of the same shape is not one, so that a vendor
  response cannot become an error. A code of another edition does not compile where
  `callError` is returned, and gives `InternalError` at run time. The compiler does not see
  one that comes from a variable or a function beside an empty response, nor a copy that
  keeps the type of a call error. A call error that is thrown is an exception.
- **Order**: the id, the authorization, the payload and the bound come first, then the
  middleware, then the lookup of the handler and the handler, then the check of what they
  give. Without middleware, an action without a handler is `NotSupported` before the bound.
- **Middleware**: it gets the context and `next`, which takes no argument. It can answer in
  place of the handler, or replace an outcome. It cannot read or change the payload, change
  the action, or answer a SEND.
- **Check**: each outcome is checked before the step outside sees it, as the text that
  travels. What `next` gives is that reading, deeply frozen. The same object passed on is
  not checked again. An outcome kept from another message is.
- **Bound**: 16 CALLs and SENDs at a time for a session, by default. Above it, a CALL is
  answered `GenericError`, a SEND is dropped, and an `overload` event tells both. No clause
  gives a code: J16 §4.2.3 Table 7 describes `GenericError` as "Any other error not covered
  by the previous ones", and P4 §4.3 as "Any other error not covered by the more specific
  error codes in this table".
- **Deadline**: 30 seconds by default, or none. When it expires, the slot and the id are
  free, the signal aborts, and the CALL is answered `InternalError`. What comes later is
  ignored.
- **Overdue handlers**: JavaScript cannot stop a handler, and one that ignores its signal
  keeps running past its deadline. Such a handler is overdue until its promise settles.
  While at least 64 handlers of a session are overdue, by default, a new CALL or SEND is
  refused as above the bound, with an `overload` event whose `bound` is `overdue`
  (`in-flight` for the first bound). The messages admitted before may still pass their
  deadline: up to `maxOverdue + maxInFlight - 1` handlers can be overdue, 79 by default.
  This keeps what each session holds bounded; it does not end the handlers. An
  implementation policy, as the first bound.
- **End of the connection**: every message in flight ends, without an answer or an event. Its
  slot, its id and its timer are free, and its signal aborts with the cause of the end. What
  comes later is ignored, as after the deadline. The scheduler of
  [ADR 0012](0012-outbound-scheduling-of-sessions.md) ends first, so that what a listener of
  a signal sends is `closed`. A message that is not in flight yet is given up.
- **Orphaned handlers** (#178): the handlers that have not ended when their connection
  ends keep counting, per station identity (64 by default) and per endpoint (4,096), until
  they end. While either bound is reached, the sessions it covers refuse new CALLs and
  SENDs as above the bound, with an `overload` event whose `bound` is
  `orphaned-per-identity` or `orphaned`. An implementation policy, as the first bound.
  The count of an identity also holds the handlers still running in its other open
  sessions (#194), so its sessions open at once share its bound.
- **Failures**: a step that throws, or gives what is refused, becomes a call error
  `InternalError` for the step outside, with a `handler-error` event whose `reason` tells
  which. No event carries a payload, a description or an exception.
- **Registration**: an endpoint takes its middleware and its limits when it is created, and
  copies them. `onCalls` registers several handlers of a session, all or none. There is no
  decorator, no container and no registration on an endpoint.

[Handlers](../rpc.md#handlers) and [middleware](../rpc.md#middleware) describe the
resulting behavior.

### Consequences

- Good, because the refusal before boot acceptance is a middleware of about twenty lines,
  also for actions without a handler.
- Good, because no layer can make the session send what its edition refuses, nor run above
  its bound.
- Good, because a handler that never ends costs one answer and not the session.
- Neutral, because a message that is refused before the middleware keeps its own code: an
  invalid payload is not `SecurityError`, even before boot acceptance.
- Good, because the handlers that ignore their signal no longer pile up without bound: with
  the defaults, at most 79 run in a session, in flight or overdue. Without the second
  bound, 16 more could start for each deadline, about 1,920 an hour.
- Good, because a station that reconnects in a loop cannot add handlers that never end
  without bound: each connection starts with fresh bounds, but its orphans count against
  those of its identity and of the endpoint (#178).
- Bad, because once 64 handlers of an identity never end, every later connection of that
  identity refuses what it would handle, until the endpoint is created again.
- Bad, because the bound of the endpoint is shared: an identity can pass its own bound by up
  to 79, however many sessions it holds at once (#194), so 29 identities at their worst
  reach the bound of the endpoint and have it refuse for every identity.
- Bad, because once 64 handlers never end, the session refuses everything, as one without a
  deadline does at its first bound. Closing the session instead was not chosen: its
  lifecycle is #27.
- Bad, because both bounds are for each session, not for the endpoint: a station that
  connects again starts from none, while the handlers of its connection before may still
  run. Reconnecting can add up to 79 more each time.
- Bad, because a session without a deadline refuses everything once as many handlers as its
  bound never end.
- Bad, because the peer cannot tell an overload from the id of a CALL being handled: both
  are `GenericError`.
- Bad, because middleware cannot log or rewrite a payload. Code that needs the payload goes
  in the handler.
- Bad, because with middleware a response is frozen and, if it is replaced, encoded and
  checked again. Without middleware nothing is copied.
- Bad, because the handlers of existing applications that take more than 30 seconds, or run
  more than 16 at a time, must set their limits.

### Confirmation

- `call-error.test.ts` and `rpc-handlers.test.ts` cover the context and the call errors, and
  `call-error.types.ts` and `handler-context.types.ts` their types.
- `rpc-in-flight.test.ts` and `rpc-handler-limits.test.ts` cover the bound, the deadline and
  the faulty schedulers.
- `rpc-handler-end.test.ts` covers the end of the connection.
- `rpc-middleware.test.ts` covers the composition, `rpc-handler-middleware.test.ts` the
  middleware of sessions, and `rpc-middleware-guarantees.test.ts` what it cannot bypass.
- `rpc-on-calls.test.ts` covers the maps, and `rpc-handler-leaks.test.ts` what is left after
  1,000 registrations and messages.
- `refuse-before-boot.test.ts` and `functional-csms.test.ts` use the public API only.

## Pros and Cons of the Options

### A branded value, which the handler returns

- Good, because it is in the type of the handler, with the codes of its edition.
- Good, because what throws is always a failure.
- Bad, because a function deep in the handler has to return it up to the handler.

### An exception that the session recognizes

- Good, because it can be thrown from anywhere.
- Bad, because the compiler checks no code.
- Bad, because an exception of a library could send its content to the peer.

### After the validation, around the lookup of the handler

- Good, because middleware only sees messages that the session accepts.
- Good, because it can refuse an action that has no handler.
- Bad, because it does not see the messages that are refused before.

### After the lookup of the handler

- Good, because an action without a handler takes no slot.
- Bad, because a station that is not accepted gets `NotSupported`, where the editions ask
  for `SecurityError`.

### Before the validation

- Good, because middleware could answer any message.
- Bad, because it would be given what no public type describes, and could answer what the
  session is bound to refuse.

### The context of the message, without its payload

- Good, because nothing can change what was validated.
- Good, because one middleware serves all the actions and editions without narrowing.
- Bad, because it cannot decide on the payload.

### The payload too

- Good, because it allows logs and rules on the content.
- Bad, because its type is the union of all the actions, or `unknown`.
- Bad, because a change of it has to be validated again, or frozen.

### It ends once `next` has ended

- Good, because the slot and the id are held while the handler runs, up to the deadline.
- Bad, because a middleware cannot answer early while the handler goes on.

### Its outcome is taken at once

- Good, because a middleware could bound a handler on its own.
- Bad, because a middleware that forgets to await `next` would run more handlers than the
  bound.

### Checked again, unless it is the frozen outcome of `next`

- Good, because no layer sees an outcome that cannot be sent, and the event tells which one
  gave it.
- Good, because a middleware that passes an outcome on costs no second check.
- Bad, because each replaced outcome is encoded and validated.

### Checked once, at the end

- Good, because there is one check.
- Bad, because the layers see unchecked outcomes, and nothing tells which layer failed.

### Over the middleware and the handler, and it frees the slot

- Good, because one time bounds how long a CALL is unanswered and a slot is taken.
- Bad, because a handler can still run without a slot.

### Over both, and the slot is held until the handler ends

- Good, because no more handlers than the bound ever run.
- Bad, because 16 handlers that never end refuse the session for good.

### Over the handler alone

- Good, because it is simpler to say.
- Bad, because a middleware that never ends has no limit.

### A CALLERROR `GenericError`

- Good, because it is the code for what no other covers.
- Bad, because it is also the code of a duplicate id.

### A CALLERROR `InternalError`

- Good, because peers may already handle it as a failure of the receiver.
- Bad, because no internal error occurred, and the Action was not processed at all.

### No answer

- Good, because an overloaded endpoint does less.
- Bad, because the CALL of the peer waits for its timeout.

### A queue

- Good, because a burst is served.
- Bad, because it needs a bound of its own, and the deadline of the peer runs meanwhile.

### A list of functions, fixed when the endpoint is created

- Good, because every message of an endpoint has the same rules, from the first one.
- Bad, because a policy that changes has to be written in the function.

### Registration at run time

- Good, because a module can add its own.
- Bad, because the order depends on the calls, and a message could come before a guard.

### Decorators or a container

- Good, because some frameworks use them.
- Bad, because they need classes, metadata or a compiler option, for what a function does.

## Amendment: what runs after the reply (2026-12-26)

The Open OCPP TCK ([#449](https://github.com/open-ocpp-stack/ocpp-ts/issues/449)) has a station that
accepts a remote start, then sends a StatusNotification and a StartTransaction. What a handler sends
goes before its own reply, and the only way out was to look for the reply in the `frame` events,
which waits for ever when none is written.

- The context has `afterReply(task)`. A task runs once the transport has taken the reply, and always
  runs: with the kind of the reply, or `failed` when there is none. A task that would only run on
  success could not release what the handler had reserved.
- The outcome tells a CALLERROR from a CALLRESULT: the session replaces a response that it refuses
  by `InternalError`, and a transaction must not start then.
- Tasks are outside the bounds and the deadline of the handlers: the message has its answer, and a
  slot held until a transaction starts would refuse the next CALLs. What they send has the bounds of
  the outgoing queue.

Rejected: a promise in the context, `context.replied`, which a handler that awaits it before it
answers never leaves; a function returned beside the response, which changes what every handler
returns; an event, which correlates by id what the handler has at hand.

## More Information

The editions are abbreviated as in the [OCPP-J codec](../ocpp-j-codec.md) page.

Revisit with a consumer that needs the payload, a middleware per action, or authenticated
fields in the context of the connection (M3).
