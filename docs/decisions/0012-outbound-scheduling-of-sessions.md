---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# Outbound scheduling of sessions

## Context and Problem Statement

With [ADR 0011](0011-rpc-engine-on-decoded-messages.md) a session writes a CALL at once,
and one that is never answered stays pending. Issue
[#20](https://github.com/open-ocpp-stack/ocpp-ts/issues/20) asks for the rules of the
editions on CALLs in flight, bounded queues, deadlines, cancellation, and outcomes that
claim nothing the session does not know. When does a session write what it sends, what
does it say when no reply comes, and which ids may it give?

## Decision Drivers

- The rule of each edition on unanswered CALLs holds without the application's care.
- A reply to the peer never waits for a CALL of this side.
- Nothing that waits is unbounded, in number, in bytes or, by default, in time.
- A failure never says that the peer did not act when it may have.
- A reply never settles another CALL, on this connection or another.
- Tests need no real time ([#23](https://github.com/open-ocpp-stack/ocpp-ts/issues/23)).

## Considered Options

For the CALLs in flight on 1.6, whose text is weaker:

- One for all editions
- An option on 1.6 for more than one

For the place of a CALL in flight that is canceled:

- Kept until its reply or its response deadline
- Given to the next CALL at once

For a CALL whose outcome is unknown:

- Never sent again
- An opt-in retry

For a text beyond the bounds:

- Refused at once as `queue-full`
- A submission that waits for room

For a write that the transport refuses:

- Unknown unless the transport proves it did not leave
- Always not handed over

For the histories of the station identities:

- Those of the connected identities and of the last 1,024 disconnected
- One for each identity, as long as the endpoint

## Decision Outcome

Chosen options: "One for all editions", "Kept until its reply or its response deadline",
"Never sent again", "Refused at once as `queue-full`", "Unknown unless the transport proves
it did not leave" and "Those of the connected identities and of the last 1,024 disconnected".
"Unknown unless the transport proves it did not leave" replaced "Always not handed over" after a
review of #157.

### What the editions say

- **Unanswered CALLs.** J16 §4.1.1: a side "SHOULD NOT send a CALL message to the other
  party unless all the CALL messages it sent before have been responded to or have timed
  out". P4 §4.1.1, the same text in P4-201 and P4-21: it "SHALL NOT send a CALL message to
  the other party unless the CALL message it sent before has been responded to or has timed
  out".
- **Per connection.** P4 §4.1.1: "this rule is per OCPP-J connection". J16E §3.5 adds that
  sentence to J16 §4.1.1.
- **Responded to**, in all three: "when a CALLERROR or CALLRESULT message has been received
  with the message ID of the CALL message".
- **Timed out**, in all three: no response, and "an implementation-dependent timeout interval
  has elapsed since the message was sent". "Implementations are free to choose this timeout
  interval", and it is "RECOMMENDED" to take the network into account.
- **Crossing**, in all three (note): "CALL messages from both sides can always cross each
  other".
- **SEND** (2.1). P4-21 §4.2.4: "The sender MAY send a SEND message at any time". A note of
  §4.1.1 says that it is allowed before the CALL has been responded to or has timed out.
- **Ids.** P4 §4.1.4: the id of a CALL, or of a CALL or a SEND in P4-21, "MUST be different
  from all message IDs previously used by the same sender" for these messages "on any
  WebSocket connection using the same unique Charging Station identifier". J16 §4.1.4 says
  "on the same WebSocket connection". J16E §3.1 (2025-04) replaces it with the scope of P4.
  J16E §3.7, marked DRAFT, speaks of "the same 'connection URL'".
- **Retries.** P4 §4.1.4 and J16E §3.1: the id of "a retried message (e.g. when no response
  was received within timeout) MAY be identical". No clause that we found forbids a retry. For
  transaction-related messages, Core 1.6 §3.7.1 says that the Charge Point "SHOULD send this
  message again". When and what to retry is thus a matter of the application.

Everything below that these clauses do not say is implementation policy.

### CALLs in flight

- A connection has at most one CALL in flight per direction, in every edition. 1.6 only says
  "SHOULD NOT", so an option for more can be added later without a break.
- CALLs start in submission order. Those of the peer, the replies to them and SENDs do not
  wait for them.
- The place of the CALL in flight is free when its reply arrives, whatever it is read as, when
  its response deadline elapses, or when the transport proves that its write did not leave
  (`NotTransmittedError`), since nothing was sent then. Another failure of the write keeps it,
  as a cancellation does.
- A cancellation does not free it, nor does a write or a total deadline: the peer has neither
  answered nor timed out. A late reply frees it, and so does the response deadline, which
  keeps running. Without a response deadline (`null`), only a reply or the end of the
  connection does.

### Writes

- Texts are written one at a time. Replies and SENDs share one lane, in submission order,
  ahead of the CALLs that wait.
- CALLs, SENDs and replies that wait are bounded apart, each by the same `QueueLimits`: 64
  messages and 1 MiB of UTF-8 by default. So at most three times the limits wait on a
  connection, and no kind takes the room of another.
- A text larger than `maxBytes` is refused even if nothing waits. A response or a call error
  of a handler that is larger becomes a CALLERROR `InternalError` with a `handler-error` event, as
  an invalid one.
- A reply that is not handed over (no room, deadline, transport, end of the connection while it
  waits, or a scheduler that throws) gives one `write-failure` event, and is not tried again. No
  reply is made once the connection has ended. The peer gets no reply, unless the write had
  started: whether it got one is then unknown, and an outgoing `frame` event still follows if the
  write ends late.
- What a listener of outgoing `frame` events sends waits until the text of the event has given
  its turn, and is bounded as anything that waits.
- A write that never ends keeps its turn. Its operation ends by its own deadline, and so does
  each text behind it. The connection is not closed: that belongs to
  [#27](https://github.com/open-ocpp-stack/ocpp-ts/issues/27).

### Deadlines

`queueMs` 60 s, `writeMs` 10 s, `responseMs` 30 s and `totalMs` none, by default. The editions
leave the delay free. `writeMs` also bounds a SEND and a reply, from their submission. The
response deadline starts when the write has ended.

The default `queueMs` is twice the default `responseMs`. So a CALL submitted together with one
that is never answered is still sent once the first one times out, instead of ending by its queue
deadline at the same instant. A first version had 30 s for both, which a review of #157 found
unhelpful: the second CALL could expire before it had a chance to be written. An application that
submits more CALLs at once, and wants them all sent after timeouts, raises `queueMs`.

### What an outcome says

- `canceled`, `deadline`, `closed`, `queue-full` and `transport`: not handed over to the peer.
  `transport` is a message that cannot be encoded, an id another connection took, or a write that
  the transport rejects, or throws, with a `NotTransmittedError`.
- A write that the transport rejects otherwise is `outcome-unknown`, `transport`. A first version
  took every rejected write as not handed over. A review of #157 found that a real transport may
  fail after it has sent all or part of the text, and that the session must then not claim that
  the peer did not act, on a remote start for instance. Only the transport knows whether a text
  left, so it proves it with the exported `NotTransmittedError`, and anything else leaves the
  outcome unknown (implementation policy). The memory link proves every write it refuses.
- `outcome-unknown`: the write had started, and no reply settled the CALL. Its reasons are
  `canceled`, `closed`, `transport`, `write-deadline`, `response-deadline` and `total-deadline`. The peer may
  have received the message and acted on it, or still act. No message of OCPP-J takes a CALL
  back, so a cancellation or a deadline never claims that the peer did not act.
- A session never sends a message again, whatever its action and its outcome. No retry helper
  is offered: only the application knows whether a command can be repeated.
- The states of an operation are `queued`, `writing`, `awaiting-response`, `completed`,
  `failed`, `canceled` and `outcome-unknown`. The last four are final.

### Ids

- The scope is that of J16E §3.1 and P4 §4.1.4, for 1.6 too, and it counts SENDs.
- An endpoint remembers the last 256 ids that it gave, for each station identity, over
  successive and overlapping connections. An id enters when its write starts. An endpoint keeps
  the histories of the identities with a connection, and of the last 1,024 that disconnected
  (implementation policy, after the review of #157: a history per identity that ever connected
  grew with the number of stations). An identity that connects again leaves the disconnected
  ones. Beyond 1,024, the identity disconnected first is evicted, and its ids are forgotten: when
  it connects again, its history starts empty, and a repeat of one of its ids is not caught.
- The generator carries the rule: it must not give an id twice in that scope. The history is
  not a proof of uniqueness. It catches a repeat within its 256 ids, and an id repeated after
  256 others is sent; a late reply to the first message with that id may then settle the new
  CALL. Stated on `IdGenerator` after the review of #157, which asked for an explicit contract
  rather than a longer history. The default random version 4 UUIDs make a repeat improbable,
  not impossible. The seeded ids of `/testing` are for tests only: two generators with one seed
  give the same ids.
- A new id is one that is neither in use on the connection nor remembered. After 16 tries, a
  generator that only gives such ids is a programmer error: `submit` throws.
- The id is checked again when its write starts. If another connection took it meanwhile, the
  text is not written and the operation ends as `transport`.
- A reply settles only the CALL in flight with its id, on its connection. Any other is a
  `late-response` event: `late`, `duplicate`, or `unmatched` when its id is not that of one of
  the last 256 CALLs written on this connection. The history of ids is shared by the connections
  of an identity; the exchanges a reply is matched against are not (implementation policy, after
  the review of #159). A reply to a CALL of another connection, earlier or overlapping, is
  `unmatched`: knowing its id does not make it part of an exchange of this connection.

### End of the connection

The session ends when its transport says so. What was not written is `closed`, what was being
written or awaited a reply is `outcome-unknown`, and no timer stays. Two edges:

- A CALL submitted after the link has ended and before the transport says so can end as
  `outcome-unknown`, since its write had started.
- A message that a listener of its events interrupts by ending the connection is given up: its
  handler does not run, and nothing answers it. A reply to a CALL is a `late-response`. The
  handlers that run are aborted ([ADR 0015](0015-handlers-and-middleware.md)).

[RPC](../rpc.md) describes the resulting behavior for applications.

### Consequences

- Good, because the rule of every edition holds whatever the application submits.
- Good, because what waits is bounded, and the end of a connection settles everything.
- Good, because a failure says whether the peer may have acted.
- Good, because a late or a duplicate reply is seen and settles nothing.
- Neutral, because a memory of 256 ids does not enforce "all message IDs previously used": the
  generator does, by contract. The default random UUIDs do not depend on the memory. It catches
  a faulty generator that repeats a recent id, not an older one.
- Neutral, because the reply to a CALL that its connection forgot is `unmatched`, and not `late`.
- Bad, because a reply that the peer sends on the connection after the one of its CALL is only
  `unmatched`, without the action of that CALL.
- Bad, because one slow CALL delays the others of its connection, on 1.6 too.
- Bad, because an application that cancels a CALL waits up to `responseMs` for the next one.
- Bad, because handlers that await a CALL of their own, on both sides, can wait for each other
  when other CALLs are ahead. Their deadlines end it.
- Neutral, because an endpoint keeps a history for each connected identity, and for 1,024
  disconnected ones: at most about 1,024 × 256 ids beyond those of its connections.
- Bad, because a station that reconnects after 1,024 others have disconnected starts with an
  empty history: only the generator then keeps its ids apart.
- Bad, because a process that restarts forgets the ids it gave: a generator that repeats itself
  across restarts is not caught.

Limits left to other issues:

- [#27](https://github.com/open-ocpp-stack/ocpp-ts/issues/27): the lifecycle of real
  connections, what to do about a stuck write, and any retry after a reconnection.
- [#21](https://github.com/open-ocpp-stack/ocpp-ts/issues/21): the options of `send`, and a
  history of the CALLRESULTs given, which a CALLRESULTERROR needs.
  [ADR 0013](0013-send-and-callresulterror.md) decides it.
- [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28): events for the queue and its
  pressure. Today the state of an operation and its outcome are all that shows.

### Confirmation

- `rpc-outbound.test.ts` and `rpc-history.test.ts` cover the scheduler and the history alone.
- `session-scheduling.test.ts`, `session-end.test.ts` and `session-reconnect.test.ts` cover them
  through the public API, in virtual time.
- `session-evidence.test.ts` reads the texts on the links: the rule of each edition, the
  budgets, and no second text of a command.
- `session-stress.test.ts` loads both sides, and `session-properties.test.ts` plays random
  scenarios ([property tests](../property-tests.md)).
- `deterministic-tests.test.ts` checks that the tests of the sessions wait for no real time.

## Pros and Cons of the Options

### One for all editions

- Good, because the behavior is the same on every version.
- Good, because it follows the "SHOULD NOT" of 1.6.
- Bad, because a 1.6 peer that takes several CALLs is served more slowly.

### An option on 1.6 for more than one

- Good, because "SHOULD NOT" leaves room for it.
- Bad, because replies out of order and several deadlines at once need their own rules, and no
  consumer asks for it.

### Kept until its reply or its response deadline

- Good, because it is the text: neither responded to nor timed out.
- Bad, because the next CALL waits for a result that nobody reads.

### Given to the next CALL at once

- Good, because a cancellation costs the next CALL nothing.
- Bad, because two CALLs are unanswered at once, which 2.x says "SHALL NOT" happen.

### Never sent again

- Good, because no command runs twice because of the session.
- Bad, because an application that needs a retry writes it.

### An opt-in retry

- Good, because the retry of an idempotent command would be at hand.
- Bad, because it needs to know which actions can be repeated, and how a retry meets a
  reconnection, which #27 is to define.

### Refused at once as `queue-full`

- Good, because the caller learns of the pressure, and nothing waits outside the bounds.
- Bad, because a caller that wants to wait writes it.

### A submission that waits for room

- Good, because it is simpler for a burst.
- Bad, because the callers that wait are another queue, without a bound.

### Unknown unless the transport proves it did not leave

- Good, because a failure never says that the peer did not act when a transport that failed
  midway may have sent the text.
- Bad, because a transport that knows nothing was sent has to say so with `NotTransmittedError`,
  and a CALL keeps its place until its response deadline otherwise.

### Always not handed over

- Good, because the next CALL starts at once.
- Bad, because it claims that the peer did not act on a text a real transport may have sent.

### Those of the connected identities and of the last 1,024 disconnected

- Good, because the memory of an endpoint no longer grows with every station it has seen.
- Good, because a station that reconnects soon keeps its history.
- Bad, because a station that reconnects after 1,024 others have disconnected starts again
  with an empty history.

### One for each identity, as long as the endpoint

- Good, because a station keeps its history however long it stays away.
- Bad, because the memory grows with the number of stations ever seen, without a bound.

## More Information

The editions are abbreviated as in the [OCPP-J codec](../ocpp-j-codec.md) page. "Core 1.6" is
the OCPP 1.6 specification.
This record takes over the limits that ADR 0011 left to #20.

Revisit with #21, #27 and #28, and when a 1.6 consumer needs more than one CALL in flight.
