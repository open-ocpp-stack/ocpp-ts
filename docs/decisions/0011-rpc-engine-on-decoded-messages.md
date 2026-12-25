---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# An RPC engine on decoded messages

## Context and Problem Statement

The session of the M0 prototype read OCPP-J frames itself, ignored the frames that the
codec refuses, and answered `NotImplemented` for every action without a handler.
Issue [#19](https://github.com/open-ocpp-stack/ocpp-ts/issues/19) asks for a
transport-independent engine. SOAP comes later
([#30](https://github.com/open-ocpp-stack/ocpp-ts/issues/30),
[#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31)). What does the engine work
on, and what does it do in the cases where the editions leave room?

## Decision Drivers

- The engine must not depend on a binding. SOAP must not copy it.
- A peer that sends a bad message must get the answer that its edition asks for.
- Two endpoints must never answer each other's errors for ever.
- A handler must never see a payload that its public type excludes.
- What no clause settles is marked as implementation policy.
- An event must be usable as a record: ordered and dated.

## Considered Options

For what the engine works on:

- Decoded messages behind a `Channel`
- OCPP-J frames, as in the prototype

For a known action without a handler:

- `NotSupported`
- `NotImplemented`

For a CALL whose id is that of a CALL being handled:

- A CALLERROR `GenericError`
- Drop the copy without an answer
- No check

For a frame that the codec refuses:

- Send the answer that the codec reports as due
- Ignore it

For a 2.x CALLERROR whose description is too long:

- Strict: the call settles as `invalid-response`
- Tolerant: the call settles as `remote`

For the shape of the public API:

- The functional API only
- An object façade over it (T14)
- Dynamic dispatch on descriptors (T81)

## Decision Outcome

Chosen options: "Decoded messages behind a `Channel`", "`NotSupported`", "A CALLERROR
`GenericError`", "Send the answer that the codec reports as due", "Strict" and "The
functional API only".

- **Messages**: the engine works on `call`, `send`, `result`, `error`, `result-error`
  and `refused` messages. A `Channel` encodes, writes and gives them. JSON is one
  channel, the only file of `rpc` that decodes or encodes frames. SOAP (M4) is to be
  another. Dependencies go from the session to the engine, and from the engine to its
  parts. None goes back.
- **Creation**: the function that opens a session is internal. A session comes only
  from a transport of the package. M3 decides whether to open it to others.
- **Order**: the id of a CALL, then authorization, then the payload, then the handler.
  A CALL whose payload is an array or a scalar is authorized too before its payload is
  refused.
- **Known action without a handler**: `NotSupported`. `NotImplemented` is for an action
  that the edition and the registries of the offer do not know. The texts are those of
  J16 §4.2.3 Table 7 and P4 §4.3: `NotImplemented` is "Requested Action is not known by
  receiver", and `NotSupported` is "Requested Action is recognized but not supported by
  the receiver". Another reading exists: the note of P2-21 I07.FR.01 says "Or
  "NotImplemented" if the message has not been implemented".
- **Id of a CALL being handled**: `GenericError`, and the handler does not run again.
  J16, P4-201 and P4-21 §4.2.3 list this case among the uses of a CALLERROR and give no
  code. The code is implementation policy. If the codec refuses the number of elements or
  the action of the second CALL, it gets the code of the codec. The id is free again just
  before the reply is handed to the transport. [ADR 0021](0021-duplicated-calls.md) proposes
  that an identical copy be ignored instead.
- **Refused frames**: the session sends what the codec reports as due, the 2.1
  CALLRESULTERROR included when the CALLRESULT is refused by its envelope. A refused
  CALLRESULT or CALLERROR settles the CALL in flight with its id as `invalid-response`.
  A CALLRESULT refused by its schema, or whose payload is `null`, settles its CALL
  locally and is not answered before
  [#21](https://github.com/open-ocpp-stack/ocpp-ts/issues/21).
  Since [ADR 0013](0013-send-and-callresulterror.md) these are answered too, and a refused
  CALLRESULT is answered only as the first reply to a CALL that is remembered.
- **No answer**: SEND, CALLERROR and CALLRESULTERROR are never answered. Signed CALLs,
  valid or malformed, stay ignored
  ([#54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54)).
- **Over-long description**: P4 Table 7 says `string[255]`. The call settles as
  `invalid-response`. An opt-in tolerance belongs to
  [#24](https://github.com/open-ocpp-stack/ocpp-ts/issues/24): since
  [ADR 0014](0014-opt-in-compatibility-profiles.md) an offer may have a rule for it.
- **Events**: each has a `sequence` in its session and an `at` from the clock of the
  endpoint. A clock that throws or gives no valid date does not stop the protocol: the
  system clock dates the event. `refused-frame`, `invalid-response` and `write-failure`
  are new. A reply that the transport does not take is a `write-failure`, and no longer a
  `receive-error`, which says that a message could not be processed.
- **API**: no object façade and no dynamic dispatch. There is one functional API, whose
  types narrow by version ([ADR 0001](0001-functional-session-api.md)).

[RPC](../rpc.md) describes the resulting behavior, with the clause or the policy behind
each answer.

### Consequences

- Good, because the engine has no frame and no binding in it, and a test checks that it
  reaches no session, no binding and none of its consumers.
- Good, because a peer learns why its frame was refused.
- Good, because an action that the station knows and does not handle is told apart from
  one that it does not know.
- Neutral, because the order of the steps, the code of a duplicate and the answers to an
  exception are implementation policy.
- Bad, because the answer to a known action without a handler changes: a peer that
  expects `NotImplemented` sees `NotSupported`.
- Bad, because the CALLERROR for a duplicate carries the id of the first CALL. A peer
  whose transport duplicated the text sees its call settle with that error while the
  handler still runs, and its later CALLRESULT matches nothing.
- Bad, because a peer that retries a CALL with the same id, which P4 §4.1.4 and J16E §3.1
  say "MAY be identical", gets `GenericError` while the first one is being handled.
- Bad, because on 2.1 a CALLRESULT refused by its schema is not answered yet, although
  P2-21 FR.06 says "SHALL". It is since [ADR 0013](0013-send-and-callresulterror.md).
- Bad, because a call loses the code of a peer that sends an over-long description.

Limits left to other issues:

- [#20](https://github.com/open-ocpp-stack/ocpp-ts/issues/20): a CALL is written at once.
  There is no queue, bound, deadline or cancellation, and the end of the connection
  settles nothing. A CALL whose peer never answers, or whose connection ends, stays
  pending.
  [ADR 0012](0012-outbound-scheduling-of-sessions.md) decides it.
- [#21](https://github.com/open-ocpp-stack/ocpp-ts/issues/21): the scheduling of SEND and
  the meaning of CALLRESULTERROR. [ADR 0012](0012-outbound-scheduling-of-sessions.md) and
  [ADR 0013](0013-send-and-callresulterror.md) decide it.
- [#22](https://github.com/open-ocpp-stack/ocpp-ts/issues/22): handler context, deadline,
  bound and middleware.

### Confirmation

- `rpc-inbound.test.ts` covers the answers, their absence, the duplicates and a test of
  two sessions that would loop.
- `rpc-json-channel.test.ts` covers the mapping of the frames, and `rpc-engine.test.ts`
  the engine over a channel without frames, and its imports.
- `rpc-integration.test.ts` and `rpc-integration-faults.test.ts` connect a station and a
  CSMS on 1.6, 2.0.1 and 2.1.
- `session-events.test.ts` covers the numbers, the dates and the faulty clocks.
- `connect-memory-link.test.ts` pins what a duplicated CALL does to both sides.

## Pros and Cons of the Options

### Decoded messages behind a `Channel`

- Good, because SOAP can reuse the engine.
- Good, because the engine is tested without frames.
- Bad, because a message exists in two forms, and the channel converts between them.

### OCPP-J frames, as in the prototype

- Good, because there is no conversion.
- Bad, because SOAP would have to imitate OCPP-J frames or copy the engine.

### `NotSupported`

- Good, because it is the literal reading of the tables: a known action is recognized.
- Bad, because it breaks callers that test for `NotImplemented`.

### `NotImplemented`

- Good, because it is what the prototype answered, and what the note of P2-21 I07.FR.01
  admits.
- Bad, because an unknown action and one without a handler look the same.

### A CALLERROR `GenericError`

- Good, because the handler runs once.
- Good, because the editions name a CALLERROR for this case.
- Bad, because it can settle the call of the first CALL.

### Drop the copy without an answer

- Good, because the peer gets the real reply of the handler only.
- Bad, because it goes against the use of a CALLERROR that the editions list, and a
  faulty peer learns nothing.

### No check

- Good, because it is simpler.
- Bad, because the handler runs twice, and a transaction could start twice.

### Send the answer that the codec reports as due

- Good, because 2.x says that an invalid request "SHALL" be answered with a CALLERROR
  (P2-201 and P2-21 FR.03).
- Bad, because a peer that sends garbage gets an answer for each text.

### Ignore it

- Good, because P4 §4.2.3 says that "the system is allowed to drop the message".
- Bad, because the CALL of the peer waits for its timeout.

### Strict: the call settles as `invalid-response`

- Good, because the session and the codec give the same verdict.
- Bad, because the code of the peer is lost.

### Tolerant: the call settles as `remote`

- Good, because the caller sees the code of the peer.
- Bad, because the strict mode would accept what the edition refuses, without the caller
  having asked for it.

### The functional API only

- Good, because there is one way to do each thing, and it narrows by version.
- Bad, because generic tools have to narrow a session before they call an action.

### An object façade over it (T14)

- Good, because methods are easier to discover.
- Bad, because it doubles the public surface to type and to test, for the same exchanges.

### Dynamic dispatch on descriptors (T81)

- Good, because a tool could send an action that it learns at run time.
- Bad, because it needs its own descriptors, checks and failures, and no consumer asks for
  it yet.

## More Information

The editions are abbreviated as in the [OCPP-J codec](../ocpp-j-codec.md) page.
[ADR 0005](0005-versioned-ocpp-j-codec.md) decides what the codec refuses and what is due.
This record changes what ADR 0007 says of a whitepaper action without a handler.

Revisit with #20, #21, #22 and #24, which take over the limits above, and with M3 for the
creation of sessions.
