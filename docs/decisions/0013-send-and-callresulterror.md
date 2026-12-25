---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# SEND and CALLRESULTERROR

## Context and Problem Statement

OCPP 2.1 adds two messages. A SEND expects no response, and a CALLRESULTERROR tells a peer
that its response could not be processed.
[ADR 0012](0012-outbound-scheduling-of-sessions.md) schedules the SEND but gives `send` no
options, and [ADR 0011](0011-rpc-engine-on-decoded-messages.md) sends a CALLRESULTERROR only
for what the codec refuses and ignores the received ones. Both leave the rest to
[#21](https://github.com/open-ocpp-stack/ocpp-ts/issues/21). How is a SEND given up, which
CALLRESULTs are answered, how does an application refuse one, and what does a received
CALLRESULTERROR do?

## Decision Drivers

- A requirement of the edition is followed wherever it can be.
- No exchange of CALLRESULTs and CALLRESULTERRORs goes on for ever, whatever the peer does.
- A CALLRESULTERROR never reports as unprocessed a response that may have been processed.
- A SEND claims nothing about the peer, and waits for no CALL.
- What the session remembers is bounded.
- 1.6 and 2.0.1 define neither message.

## Considered Options

For the CALLRESULTs that are answered:

- None
- Every invalid one
- The invalid one that settles its CALL
- The invalid one that is the first reply to a CALL that is remembered

For a valid response that the application cannot process:

- A hook that checks the response before its CALL settles
- A function that refuses a correlated response afterwards

For the code of a response that the schema refuses:

- That of the validator
- `FormatViolation`

For a received CALLRESULTERROR:

- An event, and nothing else
- Told to the handler that gave the response

For the options of a SEND:

- Its signal and its write deadline
- Those of a CALL

## Decision Outcome

Chosen options: "The invalid one that is the first reply to a CALL that is remembered", "A
function that refuses a correlated response afterwards", "That of the validator", "An event, and
nothing else" and "Its signal and its write deadline".

### What the edition says

All of it is 2.1. The modal verbs conflict.

- **Answer, as a requirement.** P2-21 FR.06 (chapter 3, "This section is normative"): when a
  side "receives an invalid OCPP response message according to the JSON schemas / RPC
  Framework", it "SHALL respond with a RPC Framework: CALLRESULTERROR". It has no condition on
  the CALL of the response.
- **Answer, as text.** P4-21 §4.1: a receiver "can respond to the CALLRESULT with a
  CALLRESULTERROR message". §4.2.3: it "is sent back on receipt of a CALLRESULT that contains
  errors to notify the sender that the response could not be processed".
- **Drop.** P4-21 §4.2.3: "When a message contains any invalid OCPP and/or it is not conform
  the JSON schema, the system is allowed to drop the message".
- **Precedence.** P2-21 §2.1.2: on a conflict between "narrative text, sequence diagrams,
  examples and requirements in the specification document, the requirements have precedence".
  Whether "the specification document" covers Part 4 is not said.
- **Id.** P4-21 §4.1.4: that of a CALLRESULTERROR "MUST be equal to that of the CALLRESULT
  message that caused" it.
- **Content.** P4-21 Table 7: the code "MUST contain a string from the RPC Framework Error Codes
  table", the description "Should be filled in if possible, otherwise a clear empty string", and
  without details "you MUST fill in an empty object".
- **Codes shown.** The diagram of P4-21 §4.2.5 has "e.g. FormatViolation" for the
  CALLRESULTERROR, and for the CALLERROR too. In the error handling of P2-21 I08, a station that
  fails to parse a tariff "will respond with an RPC Framework CALLRESULTERROR(FormatViolation or
  InternalError)". On the test case of that situation, E21 §6.2.37 says: "It is allowed that
  Charging Station sends a CALLRESULTERROR".
- **SEND.** P4-21 §4.2.4: "The sender MAY send a SEND message at any time", and the receiver
  "SHALL NOT respond to a SEND message with a CALLRESULT or CALLERROR message". A note of §4.1.1
  says that a SEND "is allowed" before the CALL has been responded to or has timed out. P2-21
  FR.07: "CSMS SHALL NOT respond with a message". P2-21 N15.FR.01 and N15.FR.02 repeat both for
  NotifyPeriodicEventStream.

No clause that we found says what to do with a CALLRESULTERROR once received, whether one can be
answered, or what becomes of a late, duplicate or unmatched reply. What follows is
implementation policy where these clauses do not say it.

### SEND

- It keeps the lane of ADR 0012: one write at a time, with the replies and ahead of the CALLs
  that wait, and a bound of its own. It creates no pending CALL, and no reply settles it.
- `send` takes `{ signal, deadlines: { writeMs } }`. Nothing else applies to a message that
  waits for no CALL and no reply: the other deadlines do not compile, and are not read.
- `writeMs` runs from the submission to the end of the write. It has the default of the
  endpoint, and `null` or `Infinity` is none.
- Given up before its write starts, a SEND is `canceled`, or `deadline`, and the peer does not
  have it. After, it is `outcome-unknown`. The receipt of one that was written says nothing of
  the peer either.
- The options are checked before an id is taken. `send` rejects on invalid ones, where `submit`
  throws.

### CALLRESULTERROR sent

- **One rule.** On 2.1, an invalid CALLRESULT is answered with one CALLRESULTERROR when it is
  the first reply to a CALL that this connection remembers: the CALL in flight, which it also settles
  as `invalid-response`, or a `late` one, which it does not settle. A `duplicate` and an
  `unmatched` one are dropped. It holds for what the codec refuses and for what the session does.
- **Why not the others.** A duplicate has the id of a first reply that may have been processed:
  the peer would read that it was not. An unmatched one is no reply to a CALL of this side that
  is known, so no schema says that it is invalid. P4-21 §4.2.3 allows both to be dropped.
- **No loop.** At most one CALLRESULTERROR goes out for a CALL, on its own connection, while the
  CALL is remembered. The peer cannot have another sent without a new CALL of this side.
- **Codes.** `failure.code` of the validator; `ProtocolError`, the code of the edition for a
  payload that is not an object, for `null`; `InternalError` when the validator throws; and what
  the decoder reports as due for what it refuses. `FormatViolation` appears as an example only:
  the validator's code is the one whose description fits in P4-21 §4.3.
- **Content.** The description is empty and the details are `{}`, as in a CALLERROR: nothing of
  the failure travels.
- **Late.** A reply is matched only against the exchanges of its own connection: the CALLs
  written on it, and the CALLRESULTs given on it (implementation policy, after the review of
  #159). The history of ids stays shared by the connections of a station identity, because the
  ids "MUST be different" on any of them (P4-21 §4.1.4); knowing an id does not make a reply on
  another connection part of an exchange of this one. P4-21 §4.1.1 counts a CALL as responded to
  "per OCPP-J connection"; no clause that we found says what a reply to a CALL of another
  connection is. Such a reply is `unmatched`: it settles nothing, has no action in its event,
  and is not answered, even when the codec refuses it. A CALL of another edition is therefore
  never judged by the schemas of this one.
- A CALLERROR is never answered, refused or not. A CALLRESULT without a usable id reaches no
  CALL, so the rule above does not apply to it: on 2.1 it gets a CALLRESULTERROR `"-1"`, and
  2.0.1 drops it (amended on 2026-12-08 by #112; before, a CALLERROR `"-1"` on both).

### CALLRESULTERROR given by the application

- `callResultError(session, messageId, code, description?, details?)` answers with a
  CALLRESULTERROR a CALLRESULT that is valid but that the application cannot process, as in
  P2-21 I08. It takes a 2.1 session over JSON, of either role, and a code of the RPC Framework
  Error Codes table of 2.1: other sessions and codes do not compile. At runtime, another
  edition is `unsupported-version`.
- **Correlated.** The id must be that of a CALL of this session whose CALLRESULT gave the
  caller its value, the one that `submit` gives. Anything else is `not-correlated`: an id that
  this session never sent, that of another connection, a CALL still awaiting its reply, or one
  that got a CALLERROR, an invalid CALLRESULT (already answered by the rule above) or a late
  one, whose value nobody got. Once by CALL: a second call is `not-correlated`, even when the
  first write failed (implementation policy). The session remembers its last 256 such
  CALLRESULTs, from their settlement and before any listener runs, per connection like the
  rest.
- **Written as a reply.** It takes the lane, the bounds and the write deadline of the replies:
  the receipt is that of `send`, with `replaced`, and says nothing of the peer. A closed
  session, a full queue or a write deadline are the failures of a write, as `Result` values.
- **Content.** The description and the details are the caller's, empty by default. An error
  that the codec refuses (a description over 255 characters, P4-21 Table 7) or that is larger
  than the queue takes is replaced by `InternalError` without content, as the response of a
  handler is ([ADR 0012](0012-outbound-scheduling-of-sessions.md)). Its receipt tells it with
  `replaced`, so that the application knows the peer got none of what it gave.
- **Why a function.** A hook would run inside the settlement, delay the result of every CALL,
  and need a handler per action and a deadline of its own. The function keeps the functional
  API: the application refuses what it read when it has read it. The review of #159 preferred
  it.

### CALLRESULTERROR received

- The session emits `call-result-error`, with the id, the code, and `action` when the id is that
  of a CALLRESULT that it remembers. Each copy is told. The code is the string that the peer
  sent, not checked against the RPC Framework Error Codes table and bounded only by the frame:
  content of the peer, kept in the event.
- The description and the details are content of the peer: the event leaves them out, and only
  the `capture` of the offer gets them, deeply frozen, with the event itself. Without a capture,
  nothing is captured or frozen. Details beyond 64 levels or 50,000 values are not captured
  (implementation policy). The reason is privacy by default: the project specification asks to
  "capture metadata by default and require bounded, redacted opt-in raw capture", and #28 for
  "default metadata-only, redacted" events. One capture serves this event and `compatibility`
  ([ADR 0014](0014-opt-in-compatibility-profiles.md)).
- A session remembers its last 256 CALLRESULTs, apart from the ids of its CALLs. One is
  remembered from the start of its write, since the peer may answer before the write has ended,
  even if the transport then rejects it. One that was refused as `queue-full` is not.
- Nothing else happens: no answer, no settlement, not even of a CALL of this side with the same
  id, and nothing for the handler that gave the response.

[RPC](../rpc.md) describes the resulting behavior for applications.

### Consequences

- Good, because FR.06 is followed wherever the session knows the CALL, and one sentence says
  when.
- Good, because no peer can make a session send CALLRESULTERRORs for ever.
- Good, because the peer learns that its response was refused, with a code that says how.
- Good, because a SEND that is stuck is given up without a claim.
- Neutral, because an empty description helps a person less: it "should be filled in if
  possible".
- Neutral, because a late response is checked for nobody but the peer.
- Neutral, because the bound is that of CALLRESULTERROR. On 2.x, the CALLERROR `"-1"` still
  answers each text of the peer that is not JSON or not an array, and each CALL whose id cannot
  be read, one for one; on 2.1, the CALLRESULTERROR `"-1"` answers each CALLRESULT whose id
  cannot be read, one for one (amended on 2026-12-08 by #112).
- Bad, because the letter of FR.06 covers duplicate and unmatched CALLRESULTs too. If P2-21
  §2.1.2 gives it precedence over P4-21 §4.2.3, dropping them is a deviation.
- Bad, because a station that answers a CALL on the connection that follows the one where it got
  it gets no CALLRESULTERROR, and its reply is only `unmatched`.
- Bad, because a queued CALL may be written before the CALLRESULTERROR: the settled CALL frees
  its place first. No clause that we found orders them.
- Bad, because a late CALLRESULT that is refused by its schema has no event of its own: a
  `late-response`, then an outgoing `frame` of type 5.
- Good, because an application that only listens to events never holds what the peer wrote in a
  CALLRESULTERROR.
- Bad, because the description and the details need a capture on the offer, which serves every
  session of the offer: the application matches its content to a session by its event.
- Bad, because captured `details` beyond the bounds are lost to the application.
- Bad, because a CALLRESULTERROR that the codec refuses is a `refused-frame` and no more.
- Good, because the application can refuse a valid response that it fails to process, which is
  the case of P2-21 I08, without a hook in the settlement.
- Bad, because the CALL has settled by then: a CALLRESULTERROR given by the application never
  changes its outcome, and the application keeps what it read.
- Bad, because the application refuses only the last 256 CALLRESULTs of a connection.

Limits left to other issues:

- [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28): the event is that of a session,
  over the JSON binding only. The contract of the endpoint events is to wire it, and to decide
  whether the capture moves there. The session redacts nothing in what it captures. No event
  carries the code of a CALLRESULTERROR sent.
- [#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38): exchanges with other
  implementations (T76).

### Confirmation

- `session-send.test.ts` covers the receipt, the CALLs beside it, the options, and the routes of
  each edition, with `session-scheduling.types.ts` for the types.
- `session-call-result-error.test.ts` covers what is answered, with which code, and what is not:
  in flight, late, duplicate, unmatched, of another connection or edition, on 1.6 and on 2.0.1.
- `session-call-result-error-received.test.ts` covers the event, its correlation, its capture,
  and peers that answer every CALLRESULTERROR, with `session-events.types.ts` for the types.
- `rpc-inbound.test.ts` covers the rule with what the codec refuses.
- `session-call-result-error-write.test.ts` covers `callResultError`: what it answers, what it
  refuses, its content, its lane and its deadline, with `call-result-error.types.ts` for the
  types.

## Pros and Cons of the Options

### None

- Good, because it needs no memory and no check.
- Bad, because FR.06 says "SHALL", and the peer never learns of it.

### Every invalid one

- Good, because it is the letter of FR.06, and needs no memory of the CALLs.
- Bad, because a peer that answers each CALLRESULTERROR with a malformed CALLRESULT gets
  another one, and so on for ever. ADR 0011 allowed it for what the codec refuses.
- Bad, because a duplicate would have its first copy reported as unprocessed.
- Bad, because without a CALL there is no schema: only what the codec refuses could be answered.

### The invalid one that settles its CALL

- Good, because it needs nothing but the CALL in flight, and cannot loop.
- Bad, because the response to a CALL that timed out is not answered, although its action is
  known and FR.06 has no condition on time.

### The invalid one that is the first reply to a CALL that is remembered

- Good, because it adds to the previous one all that the session can still judge, and cannot
  loop either.
- Bad, because each late response costs a validation.

### A hook that checks the response before its CALL settles

- Good, because the CALL could settle as refused, and the caller would never hold the value.
- Bad, because every CALL would wait for the hook, which needs a deadline and an isolation of
  its own, and one more registration per action beside the handlers.

### A function that refuses a correlated response afterwards

- Good, because it is one function beside `send` and `callError`, called where the response is
  read.
- Bad, because the session must remember which CALLRESULTs it may still refuse.

### That of the validator

- Good, because the peer reads which constraint is broken, as for a request.
- Bad, because a peer that expects `FormatViolation`, as in the examples, sees another code.

### `FormatViolation`

- Good, because it is the code that the diagram and I08 show.
- Bad, because "Payload for Action is syntactically incorrect" does not describe a missing or an
  out-of-range field, for which P4-21 §4.3 has codes.

### An event, and nothing else

- Good, because it cannot change an exchange that has ended, and any listener can act on it.
- Bad, because an application that must undo what it did correlates by itself.

### Told to the handler that gave the response

- Good, because the code that answered would know.
- Bad, because the handler has ended, its signal and its slot are gone, and holding it would
  need a lifetime that no clause gives.

### Its signal and its write deadline

- Good, because each option has an effect.
- Bad, because a SEND has no `cancel` and no `state`, unlike a CALL.

### Those of a CALL

- Good, because there would be one type of options.
- Bad, because three of the four deadlines mean nothing without a queue turn or a reply.

## More Information

The editions are abbreviated as in the [OCPP-J codec](../ocpp-j-codec.md) page. I08 and N15 are
use cases of P2-21, and E21 §6.2.37 (§6.2.35 before the 2026-11 errata) is an erratum to the test case TC_I_107_CS of Part 6.
[ADR 0005](0005-versioned-ocpp-j-codec.md) decides what the codec refuses and what is due. This
record takes over the limits that ADR 0011 and ADR 0012 left to #21. It replaces the answer that
ADR 0011 gave to every CALLRESULT refused by its envelope.

Revisit with #28 and #29, and with an erratum that orders FR.06 and P4-21 §4.2.3.

## Amendment 2026-12-08: a CALLRESULT whose id cannot be read (#112)

The owner decided (#112) that a CALLRESULT whose message id cannot be read (missing, not a
string, empty, or longer than 36 characters) is no longer answered with a CALLERROR `"-1"`:

- On 2.1 it gets one CALLRESULTERROR `"-1"` `RpcFrameworkError` per text, since P2-21 FR.06
  (`p2-21.txt:1453-1456`) "SHALL respond with a RPC Framework: CALLRESULTERROR". It is a second
  case beside the one rule: the CALLRESULT reaches no CALL, settles none, and is answered
  whether or not a CALL is remembered.
- On 2.0.1 it is dropped, which P4-201 §4.2.3 says the system "is allowed to" do
  (`p4-201.txt:572`); FR.03 names requests only.

The `"-1"` id is an **SDK interpretation**, not a normative requirement: P4-21 §4.1.4
(`p4-21.txt:453-454`) says that the id of a CALLRESULTERROR "MUST be equal to that of the
CALLRESULT message that caused" it, which cannot be read here, and P4-21 §4.2.3
(`p4-21.txt:596`) gives `"-1"` to a CALLERROR only: "the CALLERROR SHALL contain "-1" as
MessageId". [ADR 0005](0005-versioned-ocpp-j-codec.md#amendment-2026-12-08-a-callresult-whose-id-cannot-be-read-112)
records the full reading.

Consequences:

- Good, because no peer can make a loop of it: the session never answers a CALLRESULTERROR or
  a CALLERROR, `"-1"` included.
- Bad, because a strict 2.1 peer may drop a CALLRESULTERROR whose id is not that of its
  CALLRESULT.
- Neutral, because no CALL carries the id `"-1"`: on every edition the session never gives it to
  a CALL, and asks an id generator given by the application again when it returns `"-1"`, as for
  an id in use. A CALLERROR `"-1"` of the peer therefore settles no CALL in flight, and a received
  CALLRESULTERROR settles nothing, as above. `session-call-result-error.test.ts` pins both.

Confirmation: `rpc-inbound.test.ts`, `wire-refusals.test.ts`,
`session-call-result-error.test.ts` and `websocket-unreadable-id.test.ts`.
