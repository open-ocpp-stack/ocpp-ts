---
status: "accepted"
date: 2026-11-22
decision-makers: Julien Herr
---

# Versioned OCPP-J codec that never throws

## Context and Problem Statement

The SDK must read and write OCPP-J text frames for OCPP 1.6, 2.0.1 and 2.1.
The three versions differ on the frames they allow (SEND and CALLRESULTERROR
exist only in 2.1), on the RPC error codes, and on what a receiver owes
after a malformed frame. M0 had an `inspectWire` prototype that classified
frames without version rules. How should the codec behave, and what happens
to the prototype?

## Decision Drivers

- Untrusted text must never crash the caller: decoding is total.
- The response a refused frame is owed is a protocol fact the codec knows, but
  sending it belongs to the RPC engine (#18, #19).
- One source of truth per version for frame kinds and error codes.
- The standard leaves cases unspecified; the SDK's choices must be visible.
- One decoder, not two.

## Considered Options

- `decodeFrame` as the only decoder; `inspectWire` removed
- `decodeFrame` with `inspectWire` kept and deprecated
- `decodeFrame` with `inspectWire` kept as a thin delegate

## Decision Outcome

Chosen option: "`decodeFrame` as the only decoder; `inspectWire` removed",
because two decoders would diverge on the exact cases (versions, frame kinds,
limits) the codec exists to settle, and the package is pre-1.0.

- `decodeFrame(raw, { version })` never throws. It returns
  `{ ok: true, raw, frame }` or `{ ok: false, raw, diagnostic }`, keeping `raw`
  as received. A diagnostic carries a reason and the owed response as data
  (ignore, CALLERROR or CALLRESULTERROR with an id and a code). The codec
  sends nothing.
- Frame types 5 (CALLRESULTERROR) and 6 (SEND) exist only in OCPP 2.1. On
  1.6 and 2.0.1 they are refused. `encodeFrame` refuses kinds and codes a
  version lacks, in types and at runtime.
- RPC error codes are one table per version, `rpcErrorCodes`, which the
  codec and the validator share. The 1.6 spellings `FormationViolation` and
  `OccurenceConstraintViolation` stay on the wire for 1.6 only.
- Cases the standard does not specify are SDK choices, marked
  « not specified » in [OCPP-J codec](../ocpp-j-codec.md) with the section
  behind each rule that is specified.
- `inspectWire` and its `Frame` and `WireInspection` types are removed (a
  breaking change, recorded in the changelog). The session decodes incoming
  text with `decodeFrame` for its negotiated version.

### Consequences

- Good, because malformed input is data, never an exception.
- Good, because version rules live in tables, one place per version.
- Good, because passive observation can be built on the same decoder
  ([wire inspection](../wire-inspection.md)).
- Bad, because removing `inspectWire` breaks M0 callers; the package is
  pre-1.0.
- Bad, because the session's behaviour changed with the migration (for
  example a CALLRESULT whose payload is not a JSON object, `null` included,
  now settles its pending call with an `invalid-response` failure); the
  changes are pinned by tests in `session-frames.test.ts`.
- Neutral, because a valid wire envelope is not a valid typed request.
  `decodeFrame` accepts a `null` CALL or SEND payload (J16 Table 4,
  P4 §4.1.5), but the session keeps every payload that is not a JSON object
  (`null`, an array, a scalar) away from typed handlers: a CALL is answered
  with the version's payload code (`FormationViolation` for 1.6,
  `ProtocolError` for 2.x), a 2.1 SEND is not answered, and both emit the
  `invalid-payload` session event. A signed CALL whose extension or payload
  is malformed stays ignored.
- Good, because the session is strict about a CALLERROR that the codec refuses,
  even for a field limit only (a 2.x description over 255 characters, P4 Table 7
  `string[255]`; 1.6 sets no limit). When its message id is that of a pending
  call, the call settles as an `invalid-response` failure and the session emits
  `refused-frame` and `invalid-response`. Since
  [ADR 0014](0014-opt-in-compatibility-profiles.md), an offer may accept the
  description with the opt-in rule `accept-long-error-description`.
- Good, because the session sends the response that `decodeFrame` reports a
  refused frame is owed, and nothing when none is. Two exceptions: a malformed
  signed CALL stays ignored, as above
  ([#54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54)), and a CALL
  refused for its payload first gets the code of its refusal when its id is
  still being handled or its action may not be received.
- Good, because `encodeFrame` refuses, as `invalid-payload` naming the
  value's JSON pointer, a frame carrying a value JSON would drop, rewrite or
  write unchecked (`undefined`, a non-finite number, a function, a symbol, a
  bigint, a cycle, a non-plain object such as a `Date`, a `JSON.rawJSON` value)
  or a callable `toJSON`, own, hidden or inherited, or a `toJSON` getter on
  `Array.prototype` or `Object.prototype`, whatever it returns. This resolves
  [#67](https://github.com/open-ocpp-stack/ocpp-ts/issues/67).
- Good, because `encodeFrame` has a lossless contract: it sends the
  [JSON projection](../ocpp-j-codec.md#json-projection) of a frame (its own
  enumerable string-keyed properties and array indices, each read once), and
  the text decodes to a frame equal to that projection. Passive
  [wire inspection](../wire-inspection.md) is not concerned: it stays lossless
  for the observed text. This resolves
  [#77](https://github.com/open-ocpp-stack/ocpp-ts/issues/77).
- Neutral, because the projection leaves out symbol-keyed, non-enumerable and
  non-index array properties, writes `-0` as `0`, and does not keep prototypes,
  accessors or shared references. The option not taken, JavaScript object
  identity, would refuse frames for hidden properties that JSON never sends.
- Bad, because `encodeFrame` does not bound the size of the text: an object is
  written once per reference, so a small graph of shared objects can expand
  until the runtime's `JSON.stringify` refuses it. A limit in the codec was not
  taken: bounding outgoing messages belongs to the session and the transport,
  which do not do it yet
  ([#20](https://github.com/open-ocpp-stack/ocpp-ts/issues/20),
  [#29](https://github.com/open-ocpp-stack/ocpp-ts/issues/29)); huge payloads
  are tracked by [#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39).
  The session has bounded its messages since
  [ADR 0012](0012-outbound-scheduling-of-sessions.md).

### Confirmation

Golden wire, round-trip and refusal matrices (version × frame kind), type
tests for version gating, a test that `inspectWire` is no longer
exported, and these `session-frames.test.ts` cases:

- « settles a CALLRESULT whose payload is … as an invalid-response
  failure » (`null`, an array, a number);
- « refuses a CALL whose payload is null on … with …, before its handler »
  and « refuses a … CALL whose payload is … with its payload code » (arrays
  and scalars, per version);
- « answers a CALL with a null payload and no handler with the payload
  code »;
- « drops a 2.1 SEND whose payload is … before its handler »;
- « neither answers nor reports a … signed CALL with a malformed
  extension ».

The type tests in `api-contract.types.ts` pin the `invalid-payload` event
shape: it carries the message type (CALL or SEND only), the message ID and
the action, and no payload.

In `wire-encode.test.ts`, « encodeFrame refuses values JSON would
alter (#67) » (one case per value category, nested in objects and arrays of
every frame kind, CALLERROR details and a signed CALL) and « encodeFrame
output decodes back to an equal frame » (every accepted frame kind and
version, deep payloads included). For the JSON projection: « encodeFrame sends
the JSON projection of a frame (#77) », « encodeFrame refuses a toJSON method
its keys do not show (#77) », « encodeFrame reads each value of the frame once
(#77) », « encodeFrame nests as deep as JSON.stringify does (#77) »,
« encodeFrame reading the envelope keeps the order of refusals (#77) » and
« encodeFrame refuses raw JSON text (#77) ».

## Pros and Cons of the Options

### `decodeFrame` as the only decoder; `inspectWire` removed

- Good, because there is one decoder and one behaviour.
- Bad, because it is a breaking change.

### `decodeFrame` with `inspectWire` kept and deprecated

- Good, because existing callers keep working for a while.
- Bad, because two classifiers coexist with different rules until removal.

### `decodeFrame` with `inspectWire` kept as a thin delegate

- Good, because callers keep working on one implementation.
- Bad, because the old result shape cannot express version refusals or owed
  responses, so the delegate would have to drop information or lie.

## More Information

Signed 2.0.1 and 2.1 CALL frames (five elements, action suffixed `-Signed`)
are decoded without extracting or verifying the signature (#54). Sending
owed responses belongs to the RPC engine
([ADR 0011](0011-rpc-engine-on-decoded-messages.md) and, for the CALLRESULTERROR,
[ADR 0013](0013-send-and-callresulterror.md), #21).

## Amendment 2026-12-08: a CALLRESULT whose id cannot be read (#112)

Until this amendment, a CALLRESULT whose message id cannot be read (missing,
not a string, empty, or longer than 36 characters) was due a CALLERROR `"-1"`
`RpcFrameworkError` on 2.0.1 and 2.1: an error response to a request, sent in
reply to a response. The owner decided (#112), and row 5 of the
[decoder decisions](../ocpp-j-codec.md#decoder-decisions) now shows:

- **2.0.1: the frame is dropped.** P4-201 §4.2.3 (`p4-201.txt:572`, a
  permission): "When a message contains any invalid OCPP and/or it is not
  conform the JSON schema, the system is allowed to drop the message." No
  SHALL asks for an answer: P2-201 FR.03 (`p2-201.txt:1174-1179`, SHALL) names
  "an invalid OCPP request message" only, and P4-201 Table 3
  (`p4-201.txt:418`, descriptive) describes a CALLERROR as an "Error response
  to a request message".
- **2.1: the frame is due a CALLRESULTERROR `"-1"` `RpcFrameworkError`.** P2-21
  FR.06 (`p2-21.txt:1453-1456`, SHALL): when a side "receives an invalid OCPP
  response message according to the JSON schemas / RPC Framework", it "SHALL
  respond with a RPC Framework: CALLRESULTERROR." The code is the one whose
  P4-21 §4.3 description fits, as on row 5 for a CALL.

The `"-1"` id on that CALLRESULTERROR is an **SDK interpretation**, not a
normative requirement. The pinned texts do not give it:

- P4-21 §4.1.4 (`p4-21.txt:453-454`, MUST): "A message ID for a CALLRESULTERROR
  message MUST be equal to that of the CALLRESULT message that caused the
  CALLRESULTERROR message to be sent." No id can meet it when the CALLRESULT's
  cannot be read.
- P4-21 §4.2.3 defines `"-1"` for a CALLERROR only (`p4-21.txt:596`, SHALL):
  "When also the MessageId cannot be read, the CALLERROR SHALL contain "-1" as
  MessageId." Its reporting sentence names the CALLERROR too
  (`p4-21.txt:592-593`, conditional SHALL): "When a server needs to report a
  'failure to process the message', the server SHALL use a Message Type:
  CALLERROR (MessageTypeNumber = 4)."
- P4-21 §4.2.3 (`p4-21.txt:581`, descriptive): "CALLERROR and CALLRESULTERROR
  are basically the same." The SDK reads it as extending the `"-1"` of the
  CALLERROR to the CALLRESULTERROR, so that FR.06 is met. P4-21 §4.2.3 also
  says that "the system is allowed to drop the message" (`p4-21.txt:598`): for
  a CALLRESULT whose id cannot be read, the SDK does not use that permission
  on 2.1, as FR.06 is the only duty that names a message type for an invalid
  response. It does use it on 2.1 for a duplicate or an unmatched CALLRESULT,
  which the session drops
  ([ADR 0013](0013-send-and-callresulterror.md#callresulterror-sent)): a
  duplicate has the id of a first reply that may have been processed, and an
  unmatched one answers no known CALL, so no schema says that it is invalid.
  The two cases are therefore not handled alike: an unreadable id is
  answered, a duplicate or unmatched one is not.

Unchanged: rows 1 and 2 (text that is not JSON, JSON that is not an array) and
a CALL whose id cannot be read keep their CALLERROR `"-1"` on 2.x, 1.6 ignores
every unreadable id, and an error frame or a SEND is never answered.

Consequences:

- Good, because 2.0.1 sends no request error in reply to a response, and 2.1
  sends the message type that FR.06 names.
- Good, because no loop follows: a CALLRESULTERROR is never answered.
- Bad, because the 2.1 answer carries an id that P4-21 §4.1.4 does not allow
  and §4.2.3 does not define for its type: a strict peer may drop it.
- Bad, because 2.0.1 tells the peer nothing, and its CALL waits for its
  timeout.
- Neutral, because `"-1"` is reserved, on every edition: the session never
  gives it to a CALL, and asks an id generator given by the application again
  when it returns `"-1"`, as for an id in use (the default and seeded
  generators produce UUIDs). No CALL in flight can therefore be settled by a
  CALLERROR `"-1"` from the peer, nor by a 2.1 CALLRESULTERROR `"-1"`. Pinned
  by `session-call-result-error.test.ts`.

Confirmation: `wire-refusals.test.ts` (the due response per edition),
`rpc-inbound.test.ts` (what the session writes, and that such a CALLRESULT
settles no CALL), `session-call-result-error.test.ts` (no CALL is given the
id `"-1"`), `websocket-malformed-frames.test.ts` and
`websocket-unreadable-id.test.ts` (real sockets, both roles, per edition, with
no error loop and a pending CALL left to its own reply).

## Amendment 2026-12-25: an id that is too long is answered with itself (#430)

Until this amendment, a message id over 36 characters was treated as one that cannot be
read: ignored on 1.6, answered `"-1"` on 2.x. The sender could not tell which of its CALLs
was refused, or, on 1.6, that one was. Row 5b of the
[decoder decisions](../ocpp-j-codec.md#decoder-decisions) now shows:

- **The frame is still refused**, as `invalid-message-id`: 36 characters is the limit of J16
  and P4 §4.1.4, and no handler sees the CALL.
- **A CALL is answered with a CALLERROR that carries its id**, `FormationViolation` on 1.6,
  1.5 and 1.2, `RpcFrameworkError` on 2.x, the codes of a wrong element count. J16 and P4
  §4.2.3 list "unique identifier too long" among the uses of a CALLERROR, and the id of the
  answer is "the exact same id" as the CALL's. `"-1"` is for an id that "cannot be read".
- **A 2.1 CALLRESULT is answered with a CALLRESULTERROR that carries its id** (P2-21 FR.06,
  P4-21 §4.1.4). A CALLRESULT of 1.6 or 2.0.1 is still dropped.

`encodeFrame` therefore accepts an id over 36 characters in the error frames, 4 and 5, and in
no other. `decodeFrame` refuses such a frame, and never answers it, so two endpoints
cannot loop. A sender that made the long id reads it back, or drops it, by its own rules.

Truncating the id was rejected: it could be that of another CALL. Accepting the long id was
too: the SDK would then hand a handler a message the standard forbids, and its own answers
would break the limit in every frame. Among the implementations read, ocpp-go echoes the id,
CitrineOS and SteVe do not check the length, and libocpp of EVerest answers `"-1"`.
