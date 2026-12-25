---
status: "accepted"
date: 2026-12-25
decision-makers: Julien Herr
---

# Ignore the copy of a CALL being handled

## Context and Problem Statement

A transport or a peer may deliver a CALL twice. The fault injection of
[#33](https://github.com/open-ocpp-stack/ocpp-ts/issues/33) showed what a session made of it
under [ADR 0011](0011-rpc-engine-on-decoded-messages.md): the copy, whose id is in use, is
answered with a `GenericError` CALLERROR before the handler ends. That CALLERROR carries the id of
the first CALL, so it settles the sender's call: the sender sees a failure for a CALL that
succeeds, and the CALLRESULT that follows matches nothing.

[#329](https://github.com/open-ocpp-stack/ocpp-ts/issues/329) asks what a receiver should do.

## What the texts say

Read in the pinned documents, 2026-11 errata included. The section numbers are those of J16,
P4-201 and P4-21 unless said otherwise.

| Text                                                                                                                                | Source                                          |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| The id of a CALL "MUST be different" from those the same sender used before                                                         | §4.1.4, J16E §3.1                               |
| "The message ID for a retried message (e.g. when no response was received within timeout) MAY be identical"                         | P4-201 and P4-21 §4.1.4, J16E §3.1              |
| A CALLERROR is used when "an existing call with the same unique identifier is being handled already" ("message" in 2.1)             | §4.2.3, with no code and no modal verb          |
| A CALL "has been responded to" when a CALLERROR or a CALLRESULT with its id is received                                             | §4.1.1                                          |
| On "an invalid OCPP request message according to the JSON schemas / RPC Framework", "SHALL respond with a RPC Framework: CALLERROR" | P2-201 and P2-21 FR.03                          |
| "When a message contains any invalid OCPP [...] the system is allowed to drop the message"                                          | P4-201 and P4-21 §4.2.3                         |
| A station SHALL send a transaction-related message again while it "keeps resulting in a failure to process"                         | P2-201 and P2-21 E13.FR.02 (1.6 §3.7.1: SHOULD) |

- No errata entry, in any edition, says what the receiver of a duplicate does. The 2026-11
  errata of Part 4 concern unknown message types, `MessageTypeNotSupported`, §4.4, and, in 2.1, an
  example.
- The test cases of Part 6 of 2.0.1 and 2.1 have none for a repeated message id.
- The texts pull apart. Under §4.2.3 a CALLERROR is a proper answer to an id in use. Under §4.1.4
  the same frame may be a legitimate retry. Whether FR.03 makes the CALLERROR mandatory on 2.x
  depends on whether a retry is "invalid": this record reads §4.1.4 as saying that it is not. That
  is an interpretation, which no text settles.

## Decision Drivers

- A CALL that succeeds should not be reported as failed to its sender.
- The sender's correlation does not change: a valid CALLERROR with the
  id still ends its CALL.
- Two handlers never run for one id before the deadline of the first.
- No content of the peer is lost without an event.
- Bounded memory, and no cost for a CALL that is not repeated.

## Considered Options

1. **Ignore an identical copy while the first CALL is handled**, and refuse any other CALL with its
   id.
2. **Keep the CALLERROR** for every CALL whose id is in use.
3. **Option 1, and replay the reply** to a copy that comes after it, from a bounded window.

## Decision Outcome

Chosen option: 1, decided by the owner on 2026-12-25.

| Situation                                                                                             | Behavior                                                                        |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Same id, action and payload as a CALL being handled                                                   | Ignored, with a `duplicate-call` event. The reply to the first CALL answers it. |
| Same id, another action or payload                                                                    | `GenericError`, as before. No second handler.                                   |
| Same id as a CALL whose handler has ended, even if its reply is not written yet, or past its deadline | Handled again, as before.                                                       |
| Same id on another session                                                                            | Independent, as before.                                                         |
| Duplicate CALLRESULT or CALLERROR                                                                     | A `late-response` event, as before.                                             |

- **Same payload** is a structural comparison of the JSON values as they arrived, whatever the
  order of the properties. The first text is read again only when a second CALL has its id, so
  that a handler which changes its request does not matter, and that a CALL which is not repeated
  costs only the reference to its text while it is handled.
- **`GenericError`** for an id in use is an implementation policy grounded in §4.2.3, which gives no
  code.
- **Every JSON edition**, with no option to choose: the texts of the three differ in nothing that
  matters here, and 1.2 and 1.5 follow them.
- **SOAP is not concerned.** Each request has an HTTP exchange of its own that owes an answer, so a
  `MessageID` in progress is still refused with a Fault
  ([ADR 0019](0019-soap-transport-and-callbacks.md)).

### What is not guaranteed

The scope is the handler, not the exchange. The id is free as soon as the handler has ended, before
its reply is written ([ADR 0011](0011-rpc-engine-on-decoded-messages.md)). So:

- a copy that arrives while that reply is queued or being written runs the handler again, although
  the peer has received nothing yet;
- one id can then have several replies: two CALLRESULTs in that case, or a `GenericError` and a
  CALLRESULT when another CALL took the id of one being handled. The sender's call settles with the
  first, and the others settle nothing.

This record promises neither one reply per id nor one run of the handler per id. It promises that
an identical copy, received while the handler runs, neither starts a second one nor is answered
apart.

That a retry is a valid request, so that FR.03 does not call for a CALLERROR, is this project's
reading of the texts. It is no OCA certification result, and no OCA answer supports it.

### Consequences

- Good, because a duplicated CALL, or one retried while its handler runs, settles with the reply of
  the handler.
- Good, because a station that retries a transaction message in progress gets no failure that would
  make it send the message again.
- Good, because an ignored copy takes no slot of the bound of the handlers.
- Neutral, because an ignored copy is answered only through the first CALL. That CALL always gets
  a reply, at its deadline at the latest, unless the application disables the deadline or the
  connection ends.
- Bad, because a peer or a test tool that reads FR.03 as covering a retry expects a CALLERROR and
  gets none. None is known.
- Bad, because each copy costs the parsing of two texts and their comparison, and the text of a CALL
  is kept while it is handled. A flood of copies is for the inbound rate limits
  ([#207](https://github.com/open-ocpp-stack/ocpp-ts/issues/207)) and the resource tests
  ([#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39)), not for this record.
- Bad, because a copy that comes once the handler has ended still runs it again: applications keep
  their own idempotence.

## Pros and Cons of the Options

### Keep the CALLERROR

- Good, because §4.2.3 names the case, and nothing changes.
- Bad, because the sender sees a failure for a CALL that succeeds, and may send a transaction event
  again (E13.FR.02).

### Replay the reply from a bounded window

- Good, because a recent copy does not run its handler twice, even once answered.
- Bad, because it keeps requests and replies, each up to the size of a frame, for each session.
- Bad, because a peer that wrongly reuses its ids gets an old reply for a new request, such as the
  time of an earlier Heartbeat, where it is served today.
- Bad, because a CALLERROR could not be replayed: E13 expects the retry of a failed message to be
  processed. Only half of the cases would be covered.
- Bad, because a retry often follows a reconnection, where a window of the session is gone, and one
  shared by the sessions of a station would let one connection decide what another is answered.

It can be added later without changing what this record decides.

## Confirmation

- `rpc-inbound.test.ts`, on 1.6, 2.0.1 and 2.1: a copy, a copy with its properties in another order,
  another action, another payload, a changed request, a copy after the reply, and a copy while the
  reply is queued or being written.
- `faults-websocket.test.ts`: a CALL duplicated by the network over WebSocket.
- `connect-memory-link.test.ts`: the same in both roles over the memory link.
- `session-properties.test.ts`: random scenarios, in which each ignored copy has a CALL being handled.
- `same-json.test.ts`: the comparison.
