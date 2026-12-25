# OCPP-J codec

The `/wire` entry point decodes and encodes OCPP-J frames (JSON over
WebSocket) for the OCPP `version` the caller passes: 1.2, 1.5, 1.6, 2.0.1 or
2.1. Sessions negotiate 1.6, 2.0.1 or 2.1 only. The codec checks the RPC envelope
only. Payload validation against the message schemas belongs to
[`/validation`](validation.md).

What this page says of 1.6 frames, including the 1.6 column of
[Frames per version](#frames-per-version), [Error codes](#error-codes) and
[Decoder decisions](#decoder-decisions), applies to 1.2 and 1.5 by the choice of
[ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#frames):
the cited sources do not specify it for them. See
[OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md).

The codec is pure. It never sends anything and never throws for a bad frame.
When a received frame is refused, the result describes what the receiver owes
the peer as data. A [session](rpc.md#answers) sends it.

Section references use these abbreviations for the pinned OCA documents (see
[normative provenance](normative-provenance.md)):

| Abbreviation | Document                                                 |
| ------------ | -------------------------------------------------------- |
| J16          | OCPP-J 1.6 specification                                 |
| J16E         | OCPP-J 1.6 errata sheet                                  |
| P4-201       | OCPP 2.0.1 Edition 4, Part 4 (OCPP-J)                    |
| E201         | OCPP 2.0.1 Edition 4 errata, 2026-11                     |
| P4-21        | OCPP 2.1 Edition 2, Part 4 (OCPP-J)                      |
| E21          | OCPP 2.1 Edition 2 errata, 2026-11                       |
| P2-201       | OCPP 2.0.1 Edition 4, Part 2 (specification)             |
| P2-21        | OCPP 2.1 Edition 2, Part 2 (specification)               |
| P4           | P4-201 and P4-21, when both say the same at that section |

## API

```ts
import { decodeFrame, encodeFrame, rpcErrorCodes } from "@open-ocpp-stack/ocpp-ts/wire";
import type { FrameFor } from "@open-ocpp-stack/ocpp-ts/wire";

const received = decodeFrame(text, { version: "2.1" });
if (received.ok) {
  const frame: FrameFor<"2.1"> = received.frame;
} else {
  received.diagnostic.response; // { kind: "ignore" } or the error frame owed
}

const sent = encodeFrame([2, "19223201", "Heartbeat", {}], { version: "2.1" });
if (sent.ok) socket.send(sent.raw);
```

- `decodeFrame(raw, { version })` returns `{ ok: true, raw, frame }` or
  `{ ok: false, raw, diagnostic, value }`. `raw` is always the input string, unchanged,
  so the received text stays available as evidence. A decoded frame is equal by
  value to the parsed JSON: whitespace, key order, unicode escapes and vendor
  fields are not normalised, and a `null` payload stays `null`. `value` is the
  parsed JSON of a refused text, unchecked, and absent when it is not JSON.
- `diagnostic` carries a `reason`, a human-readable `message`, the
  `messageType` when element 0 is a number, the `messageId` when element 1 is a
  string (even a refused one), and the due `response`: `{ kind: "ignore" }`,
  `{ kind: "call-error", messageId, code }`, or, on 2.1 only,
  `{ kind: "call-result-error", messageId, code }`.
- `encodeFrame(frame, { version })` returns `{ ok: true, raw }` with compact
  JSON, or `{ ok: false, reason, message }`. The frame type only admits the
  message kinds and error codes of `version`, and the same checks run at
  runtime for callers that bypass the types.
- `FrameFor<V>` is the union of frames `V` defines. `OcppFrame` is the union
  over all versions.
- `rpcErrorCodes[V]` is the frozen error code table of `V`, and
  `RpcErrorCode<V>` its union type.
- `isRpcErrorCode(version, code)` is a type guard: it returns whether `code`
  is exactly in `rpcErrorCodes[version]` and narrows a `string` to
  `RpcErrorCode<V>`. A 1.6 spelling such as `FormationViolation` is refused
  for 2.x, and `FormatViolation` or `RpcFrameworkError` for 1.6.
- An unknown `version` value is a programmer error: both functions throw
  `TypeError`.

`decodeFrame` is the only decoder: the session decodes incoming text with it
for its negotiated version and encodes outgoing frames with `encodeFrame`. The
codec accepts a `null` CALL or SEND payload, but the session never hands a
payload that is not an object to a typed handler. It refuses first an action
that it may not receive, with the code of `authorizeAction`, and first of all a CALL whose
id is still being handled; otherwise it reports an
`invalid-payload` session event and answers a CALL with the version's payload
code (`FormationViolation` for 1.6, `ProtocolError` for 2.x). The
M0 `inspectWire` prototype and its `Frame` and `WireInspection` types were
removed. Passive observation of frames, built on `decodeFrame`, is described
in [wire inspection](wire-inspection.md).

### The parts of a frame

`decodeFrame` answers for a receiver: is this frame valid for the version, and what is
owed for it. A log, a viewer or a trace archive asks something else, what the frame
contains, and wants an answer for a frame that no receiver accepts
([ADR 0022](decisions/0022-what-a-passive-consumer-reads.md)):

```ts
import { decodeFrame, readFrameParts } from "@open-ocpp-stack/ocpp-ts/wire";

const result = decodeFrame('[4,"id","GenericError","boom"]', { version: "1.6" });
if (!result.ok) {
  result.diagnostic.reason; // "invalid-arity"
  readFrameParts(result.value);
  // { messageType: 4, messageId: "id", errorCode: "GenericError", errorDescription: "boom" }
}
```

`readFrameParts(value)` takes a parsed value, such as the `frame` or the `value` of a
result, and gives what it finds at the places of the message type, for any version:

| Part                                            | Of                         | Present when                                               |
| ----------------------------------------------- | -------------------------- | ---------------------------------------------------------- |
| `messageType`                                   | any                        | element 0 is an integer, or its decimal text (`"3"`)       |
| `messageId`                                     | any                        | element 1 is a string, empty or too long included          |
| `action`                                        | CALL, SEND                 | it is a string, empty included                             |
| `payload`                                       | CALL, CALLRESULT, SEND     | the frame has the element: any JSON value, `null` included |
| `errorCode`, `errorDescription`, `errorDetails` | CALLERROR, CALLRESULTERROR | a string for the first two, any JSON value for the last    |

It gives no verdict and invents nothing: a numeric id is absent, not converted. Elements
past the last place are not read, nor reported, and an unknown message type has its type and id only. A
CALL whose element 2 is an object and whose element 3 is a string is read as a
[signed one](#signed-messages). The strings are those of the peer, of any length:
`boundText(text, limit)` cuts them as the inspector does. A consumer whose output must
match the text exactly, as an Open OCPP Trace record matches its `raw`, checks the type of
element 0 and the number of elements on the value itself. A receiver never uses this
reader to accept a frame that `decodeFrame` refuses.

### The version of a subprotocol

The codec, the inspector and the validator take a `version`; a consumer with its own
WebSocket stack has the subprotocol the handshake negotiated. `/wire` has the table
of the [WebSocket transport](websocket.md), in both directions, and loads no transport:

```ts
import { subprotocolOf, versionOfSubprotocol } from "@open-ocpp-stack/ocpp-ts/wire";

const version = versionOfSubprotocol(socket.protocol); // "2.0.1" for "ocpp2.0.1"
if (version !== undefined) decodeFrame(text, { version });

subprotocolOf("1.6"); // "ocpp1.6"
```

`versionOfSubprotocol` gives `undefined` for every other token: `ocpp2.0`, which this
SDK does not support, an unknown one, and an empty or absent one. A connection that
negotiated none has no version, and nothing here guesses one. The match is exact, case
included, and on one token, not on a `Sec-WebSocket-Protocol` list.

## Frames per version

| Type | Frame                  | Shape                                              | 1.6 | 2.0.1 | 2.1 | Source                |
| ---- | ---------------------- | -------------------------------------------------- | --- | ----- | --- | --------------------- |
| 2    | `CallFrame`            | `[2, messageId, action, payload]`                  | yes | yes   | yes | J16 §4.2.1, P4 §4.2.1 |
| 2    | `SignedCallFrame`      | `[2, messageId, extension, signedAction, payload]` | no  | yes   | yes | P4 §7.1               |
| 3    | `CallResultFrame`      | `[3, messageId, payload]`                          | yes | yes   | yes | J16 §4.2.2, P4 §4.2.2 |
| 4    | `CallErrorFrame`       | `[4, messageId, code, description, details]`       | yes | yes   | yes | J16 §4.2.3, P4 §4.2.3 |
| 5    | `CallResultErrorFrame` | `[5, messageId, code, description, details]`       | no  | no    | yes | P4-21 §4.1.3, §4.2.3  |
| 6    | `SendFrame`            | `[6, messageId, action, payload]`                  | no  | no    | yes | P4-21 §4.2.4          |

Common field rules:

- The message id is a non-empty string of at most 36 characters (J16 §4.1.4,
  P4 §4.1.4). An empty id is refused; the specification only states the maximum.
- An action is a non-empty, case-sensitive string (J16 §4.2.1, P4 §4.1.6). A
  signed action ends with the case-sensitive suffix `-Signed` after a non-empty
  name (P4 §7.1).
- A payload is a JSON object or `null`. J16 Table 4 and P4 §4.1.5 allow `null`
  for an empty payload and recommend `{}`.
- Error details, the signed `extension` and the signed payload are JSON
  objects; `null` and arrays are refused. J16 Table 6 and P4 Table 7 require
  "an empty object" when there are no details.
- An error description is a string. 2.0.1 and 2.1 limit it to 255 characters
  (P4 Table 7 `string[255]`); 1.6 sets no limit.

## Error codes

| Code                            | 1.6 | 2.0.1 | 2.1 | Note                                             |
| ------------------------------- | --- | ----- | --- | ------------------------------------------------ |
| `NotImplemented`                | yes | yes   | yes |                                                  |
| `NotSupported`                  | yes | yes   | yes |                                                  |
| `InternalError`                 | yes | yes   | yes |                                                  |
| `ProtocolError`                 | yes | yes   | yes |                                                  |
| `SecurityError`                 | yes | yes   | yes |                                                  |
| `PropertyConstraintViolation`   | yes | yes   | yes |                                                  |
| `TypeConstraintViolation`       | yes | yes   | yes |                                                  |
| `GenericError`                  | yes | yes   | yes |                                                  |
| `FormationViolation`            | yes | no    | no  | 1.6 spelling, kept on the wire by J16E §5.1/§5.2 |
| `OccurenceConstraintViolation`  | yes | no    | no  | 1.6 spelling, kept on the wire by J16E §5.1/§5.2 |
| `FormatViolation`               | no  | yes   | yes |                                                  |
| `OccurrenceConstraintViolation` | no  | yes   | yes |                                                  |
| `RpcFrameworkError`             | no  | yes   | yes |                                                  |
| `MessageTypeNotSupported`       | no  | yes   | yes | deprecated by E201 §4.2 and E21 §4.3             |

Sources: J16 §4.2.3 Table 7, P4-201 §4.3 Table 8, P4-21 §4.3 Table 9.
CALLERROR and CALLRESULTERROR share the table on 2.1 (P4-21 Table 7).

`MessageTypeNotSupported` stays in the 2.x tables so that a peer still using it
can be encoded and decoded. The decoder never proposes it as a due response:
after the errata, an unknown message type is ignored (E201 §4.1, E21 §4.1).

The code table is enforced on encode only. On decode any string code is
accepted, because 2.x peers send the 1.6 spelling
`OccurenceConstraintViolation` that P2-201 and P2-21 requirements use.

## Decoder decisions

The decoder runs these checks in order; the first failure wins. "id" in a due
response is the message id of the received frame; `"-1"` is the id the
specification prescribes for a CALLERROR when the message id cannot be read
(P4 §4.2.3). An id that is only too long can be read, so its answer carries it
([ADR 0005](decisions/0005-versioned-ocpp-j-codec.md)). The 2.1 CALLRESULTERROR of row 5a carries `"-1"` too, which is this
SDK's interpretation ([ADR 0005](decisions/0005-versioned-ocpp-j-codec.md)).
Rows marked _not specified_ are cases the specification leaves open; the cell
states the choice this codec makes.

| #   | Check                                                                                                      | Reason                     | 1.6                                                                                                                                | 2.0.1                                                                                                                                                              | 2.1                                                                                                                                                                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Text is not valid JSON                                                                                     | `invalid-json`             | ignore (_not specified_: J16 has no `"-1"` rule)                                                                                   | CALLERROR `"-1"` `RpcFrameworkError` (P4-201 §4.2.3; code by the §4.3 table description)                                                                           | as 2.0.1 (P4-21 §4.2.3, §4.3)                                                                                                                                                                                                                                           |
| 2   | JSON value is not an array                                                                                 | `not-an-array`             | ignore (_not specified_)                                                                                                           | CALLERROR `"-1"` `RpcFrameworkError` (_not specified_; closest table description)                                                                                  | as 2.0.1                                                                                                                                                                                                                                                                |
| 3   | Element 0 missing, not an integer, or outside 2 to 6                                                       | `unknown-message-type`     | ignore (J16 §4.1.3; a non-number type is _not specified_)                                                                          | ignore (E201 §4.1; a non-number type is _not specified_)                                                                                                           | ignore (E21 §4.1; a non-number type is _not specified_)                                                                                                                                                                                                                 |
| 4   | Type 5 or 6 on a version that does not define it                                                           | `unsupported-message-type` | ignore (J16 §4.1.3)                                                                                                                | ignore (E201 §4.1)                                                                                                                                                 | not applicable                                                                                                                                                                                                                                                          |
| 5a  | Message id not a string, or empty                                                                          | `invalid-message-id`       | ignore (_not specified_)                                                                                                           | type 2: CALLERROR `"-1"` `RpcFrameworkError` (P4-201 §4.2.3, §4.3); type 3: ignore (P4-201 §4.2.3 "is allowed to drop"; FR.03 names requests only); type 4: ignore | type 2: as 2.0.1 (P4-21 §4.2.3, §4.3); type 3: CALLRESULTERROR `"-1"` `RpcFrameworkError` (P2-21 FR.06; the `"-1"` id is an SDK interpretation: P4-21 §4.1.4 requires the id of the CALLRESULT, and P4-21 §4.2.3 defines `"-1"` for a CALLERROR); types 4, 5, 6: ignore |
| 5b  | Message id longer than 36 characters                                                                       | `invalid-message-id`       | type 2: CALLERROR id `FormationViolation` (J16 §4.2.3 names it among the uses of a CALLERROR; code _not specified_); others ignore | type 2: CALLERROR id `RpcFrameworkError` (P4-201 §4.2.3; code by table description); others ignore                                                                 | type 2: as 2.0.1; type 3: CALLRESULTERROR id `RpcFrameworkError` (P2-21 FR.06, P4-21 §4.1.4); others ignore                                                                                                                                                             |
| 6   | Wrong element count (CALL 4, or 5 when signed; CALLRESULT 3; error frames 5; SEND 4)                       | `invalid-arity`            | type 2: CALLERROR id `FormationViolation` (_not specified_); others ignore                                                         | type 2: CALLERROR id `RpcFrameworkError` (by table description); others ignore                                                                                     | type 2: as 2.0.1; type 3: CALLRESULTERROR id `RpcFrameworkError` (P2-21 FR.06; code by table description); others ignore                                                                                                                                                |
| 7   | Action not a non-empty string (types 2, 6); signed action not ending with `-Signed` after a non-empty name | `invalid-action`           | type 2: CALLERROR id `FormationViolation` (_not specified_)                                                                        | type 2: CALLERROR id `RpcFrameworkError` (by table description)                                                                                                    | type 2: as 2.0.1; type 6: ignore (P4-21 §4.2.4)                                                                                                                                                                                                                         |
| 8   | Payload not an object or `null` (types 2, 3, 6); signed extension or payload not an object                 | `invalid-payload`          | type 2: CALLERROR id `FormationViolation` (J16 Table 7); others ignore                                                             | type 2: CALLERROR id `ProtocolError` (P4-201 §4.3); others ignore                                                                                                  | type 2: as 2.0.1; type 3: CALLRESULTERROR id `ProtocolError` (P2-21 FR.06; code by the P4-21 §4.3 table description: not conform the PDU structure); type 6: ignore (P4-21 §4.2.4)                                                                                      |
| 9   | Error frame (4, 5): code or description not a string, description over 255 on 2.x, details not an object   | `invalid-error`            | ignore (_not specified_: an error is never answered with an error)                                                                 | ignore (_not specified_)                                                                                                                                           | ignore (_not specified_)                                                                                                                                                                                                                                                |

Notes:

- A malformed CALLRESULT is ignored on 1.6 and 2.0.1: CALLERROR answers
  requests, and CALLRESULTERROR (P2-21 FR.06) exists on 2.1 only. The codec does not
  know the CALL: a session sends the CALLRESULTERROR only for the
  [first reply](rpc.md#invalid-responses) to one of its CALLs.
- SEND is never answered, valid or not: "The receiver SHALL NOT respond to a
  SEND message" (P4-21 §4.2.4). CALLRESULTERROR is never answered either.
- A 5-element CALL on 1.6 has the wrong arity: 1.6 defines no signed messages.
- Where the specification gives no code, the code is the one whose table
  description fits the case ("by table description"): `RpcFrameworkError` for an
  envelope that is not a valid RPC request, `ProtocolError` (2.x) or
  `FormationViolation` (1.6) for a payload that does "not conform the PDU
  structure".
- The 2.x specifications also allow a receiver to drop a message that is not
  conform the JSON schema (P4 §4.2.3). The due response is what the codec
  proposes; a [session](rpc.md#answers) sends it, except for a malformed signed CALL
  (#54) and for a CALL that it refuses first for its id or its action.
- The OCPP CP Simulator answers differently on rows 1, 2 and 5 on 1.6 (D1), the
  code of rows 6 and 7 on 1.6 (D2), row 3 (D3), row 5a for a CALLRESULT (D4) and an
  id over 36 characters (row 5b, D5), and the 2.1 CALLRESULTERROR of rows 6 and 8 (D6).
  [Upstream simulator regressions (#112)](#upstream-simulator-regressions-112) gives
  the pinned text for each case and the verdict proposed for it. The owner
  decided D4 as a change, which row 5a now shows.

### Upstream simulator regressions (#112)

The [OCPP CP Simulator](https://github.com/shiv3/ocpp-cp-simulator) answers
malformed frames since its #1124 (commit `c77e17f9`) and checks the subprotocol a
CSMS selects since its #1122 (commit `a8cb9066`). This section compares its choices
with this codec's, re-derived from the pinned sources; no upstream code is copied.
The upstream tests are `malformedFrames.bun.test.ts` ("malformed frames from the
CSMS (#1060)") and `RpcEndpoint.test.ts` ("answers %s %s with a CALLERROR",
"reports %s %s to onProtocolError and sends nothing") at `c77e17f9`, and
`selectedSubprotocol.bun.test.ts` ("selected subprotocol (#1061)") at `a8cb9066`.

The verdicts are proposals that the owner reviewed case by case. "Ships today" is
the behaviour of this codec and of the session; only D4 changed it.
A verdict is _keep_ when the text is silent or permissive, _change_ when it
mandates another behaviour, and _tolerance_ when it is ambiguous.

| #   | Frame received                                                              | Upstream                                     | Ships today                                                                                                              | Pinned text                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Proposed verdict                                                                                                                                                                             |
| --- | --------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | 1.6: text that is not JSON, not an array, or a CALL whose id cannot be read | CALLERROR `"-1"` `GenericError`              | ignore (rows 1, 2 and 5)                                                                                                 | J16E §3.3 adds "When a server needs to report a 'failure to process the message', the server SHALL use a Message Type: CallError": the SHALL fixes the form of a report, not a duty to send one. J16 has no rule for the id of an unreadable message, and its Table 6 says the id "must be the exact same id that is in the call request". The `"-1"` id is a 2.x rule (P4 §4.2.3).                                                                                                                                                                                                                                                                  | keep                                                                                                                                                                                         |
| D2  | 1.6: CALL with a malformed action or the wrong number of elements           | CALLERROR id `GenericError`                  | CALLERROR id `FormationViolation` (rows 6 and 7)                                                                         | J16 Table 6: the code "must contain a string from the ErrorCode table"; no code is named for this case. Table 7 describes `FormationViolation` as "Payload for Action is syntactically incorrect or not conform the PDU structure for Action" and `GenericError` as "Any other error not covered by the previous ones".                                                                                                                                                                                                                                                                                                                              | keep: both codes are allowed                                                                                                                                                                 |
| D3  | element 0 missing or not a number, every version                            | CALLERROR, with the id if readable or `"-1"` | ignore (row 3)                                                                                                           | J16 §4.1.3 and P4 §4.1.3: "When a [server, system] receives a message with a Message Type Number not in this list, it SHALL ignore the message payload". E201 §4.1 and E21 §4.1: "the intention was to ignore the entire message". P2-201 and P2-21 FR.03 ("SHALL respond with a RPC Framework: CALLERROR") apply to "an invalid OCPP request message", and a frame whose type cannot be read is not known to be a request.                                                                                                                                                                                                                          | keep                                                                                                                                                                                         |
| D4  | 2.x: CALLRESULT whose id cannot be read                                     | ignore                                       | 2.0.1: ignore; 2.1: CALLRESULTERROR `"-1"` `RpcFrameworkError` (row 5, type 3); before #112, CALLERROR `"-1"` on both    | 2.0.1: no SHALL covers an invalid response (FR.03 names requests), and P4-201 §4.2.3 says "the system is allowed to drop the message"; P4-201 Table 3 describes a CALLERROR as an "Error response to a request message". 2.1: P2-21 FR.06, on "an invalid OCPP response message according to the JSON schemas / RPC Framework", "SHALL respond with a RPC Framework: CALLRESULTERROR"; P4-21 §4.2.3: "A CALLERROR, rather than a CALLRESULT, is sent in response to a CALL message type". The `"-1"` sentence of P4-21 §4.2.3 names the CALLERROR only, and a CALLRESULTERROR's id "MUST be equal to that of the CALLRESULT message" (P4-21 §4.1.4). | change, decided by the owner (#112): 2.0.1 ignores the frame; 2.1 answers a CALLRESULTERROR `"-1"`, whose id is an SDK interpretation ([ADR 0005](decisions/0005-versioned-ocpp-j-codec.md)) |
| D5  | message id longer than 36 characters                                        | not checked: handled as a valid id           | 1.6 CALL: CALLERROR `FormationViolation`; 2.x CALL: CALLERROR `RpcFrameworkError`; both with the id as received (row 5b) | J16 §4.1.4 and P4 §4.1.4 limit the id to 36 characters. J16 and P4 §4.2.3 list "unique identifier too long" among the uses of a CALLERROR, with no modal verb; FR.03 "SHALL respond" with a CALLERROR to an invalid request on 2.x. The answer cannot both carry "the exact same id" (J16 Table 6 "must", P4 Table 7 "MUST") and keep to 36 characters; the first lets the sender correlate it. The 2.x `"-1"` applies "When also the MessageId cannot be read", and a long id can be read.                                                                                                                                                          | changed by #430: the answer carries the id. The refusal of the frame is kept                                                                                                                 |
| D6  | 2.1: malformed CALLRESULT with a readable id, the first reply to a CALL     | ignore                                       | CALLRESULTERROR (rows 6 and 8, [invalid responses](rpc.md#invalid-responses))                                            | P2-21 FR.06: "SHALL respond with a RPC Framework: CALLRESULTERROR". P4-21 §4.2.3 also allows the receiver to drop it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | keep                                                                                                                                                                                         |

Both sides agree on these cases, and the verdict for each is _keep_:

- An unknown numeric message type is ignored: J16 §4.1.3 and P4 §4.1.3 "SHALL
  ignore the message payload". E201 §4.3 removes P4-201 §4.4, which said "it SHALL
  respond with an CALLERROR with errorCode: MessageTypeNotSupported", as
  "contradictory to section 4.1". E201 §4.2 and E21 §4.3 deprecate the code.
- A SEND, valid or malformed, is never answered: "The receiver SHALL NOT respond
  to a SEND message with a CALLRESULT or CALLERROR message" (P4-21 §4.2.4), and
  "CSMS SHALL NOT respond with a message" (P2-21 FR.07).
- A CALLERROR or a CALLRESULTERROR is never answered. No pinned text says so: it is
  implementation policy, which also rules out a reply loop.
- A valid CALL of an unknown action gets `NotImplemented`, "Requested Action is not
  known by receiver" (J16 Table 7, P4 §4.3). P4 §4.1.7 makes "Action is a known
  Action" a condition of validity: "When a message is not valid, the server SHALL
  respond with a CALLERROR".

Subprotocol negotiation agrees as well. On the server side, J16 §3.2, P4-201 §3.2
and P4-21 §3.3 say that a server that "does not agree to using one of the
subprotocols offered by the client" "MUST complete the WebSocket handshake with a
response without a Sec-WebSocket-Protocol header and then immediately close the
WebSocket connection". The SDK does so (`websocket-listen.test.ts`). On the station
side, the simulator closes with 1002 when the CSMS selects no subprotocol, or one it
did not offer, compared case-sensitively. The SDK compares the token exactly and
opens no session for either (`websocket-handshake.test.ts`); it closes with 1002
(`websocket-connect.test.ts`), or the WHATWG client fails the handshake itself, as
`network` (`websocket-sessions.test.ts`). The pinned sources do not say what a
client does in that case: on both sides it is implementation policy.

## Encoder checks

`encodeFrame` refuses, with the same reasons as the decoder:

- a value that is not an array, or a type outside 2 to 6:
  `unknown-message-type`;
- a kind the version does not define (types 5 and 6 before 2.1, a signed CALL
  on 1.6): `unsupported-message-type`;
- a wrong element count: `invalid-arity`;
- a message id that is not a string of 1 to 36 characters: `invalid-message-id`.
  Error frames (types 4 and 5) take a longer id, because the decoder owes such an
  answer to an id it can read; `decodeFrame` still refuses them;
- an empty or non-string action, or a signed action without `-Signed`:
  `invalid-action`;
- a payload that is not an object or `null`, or a signed extension or payload
  that is not an object: `invalid-payload`;
- an error code outside `rpcErrorCodes[version]`, a description that is not a
  string or exceeds 255 characters on 2.x, or details that are not an object:
  `invalid-error`;
- anywhere in the frame (payloads, error details, signed extension and
  payload), a value JSON would drop, rewrite or write unchecked: `undefined` as
  a property or an array element (holes included), `NaN` or `±Infinity`, a
  function, a symbol, a bigint, a cycle, an object whose prototype is neither
  `Object.prototype` nor `null` (a `Date`, a `Map`, a class instance, a boxed
  primitive), or a `JSON.rawJSON` value: `invalid-payload`;
- a callable `toJSON` on an object or an array, the frame itself included,
  whether it is an own property, a hidden (non-enumerable) one or an inherited
  one: `invalid-payload`. A `toJSON` that is not callable is like any other
  property: data when enumerable on an object, left out otherwise. A `toJSON`
  getter on `Array.prototype` or `Object.prototype` is refused whatever it
  returns, because `JSON.stringify` would call it on the checked values.

For these two, the message names the value's JSON pointer in the frame, for
example `/3/meterValue/0/timestamp` or `/3/toJSON`. A throwing getter or Proxy
trap, or a frame that nests past the limit of the runtime's `JSON.stringify`, is
refused as `invalid-payload` without a pointer. Objects with a `null` prototype
nest as deep as plain ones.

The envelope is checked first, on the values read. The walk of all the values
comes next, then the `toJSON` methods that the keys do not show. The text is
written from the checked values, so it is not checked again. Sessions turn a
refusal into a `TypeError` carrying its message: `call` resolves with a
`transport` failure, and a handler response is answered with an `InternalError`
CALLERROR.

### JSON projection

`encodeFrame` sends the JSON projection of a frame, not its JavaScript objects:

- the projection holds the own enumerable string-keyed properties of each object
  (an own `__proto__` key included) and the indices 0 to `length - 1` of each
  array. Each one is read once, and the text is that of the values read;
- left out without a refusal: symbol-keyed properties, non-enumerable properties
  and non-index properties of arrays (metadata). Only a `toJSON` among them is
  read;
- `-0` is written `0`;
- not kept, because JSON has no word for it: a `null` prototype or an array
  subclass (it decodes as an ordinary object or array), an accessor (its value
  is sent) and a shared reference (the object is written once per reference; it
  is not a cycle).

Encoding is lossless for this projection: the text decodes, for the same
version, to a frame equal to it. A frame that is its own projection decodes to
an equal frame.

`encodeFrame` does not bound the size of the text. It reads a shared object once
but writes it once per reference, so objects that share others at each level
double the text per level: 25 such levels are 928 Mi characters, which Bun 1.4.5
writes and Node.js 26.13.1 refuses as `invalid-payload`, without a pointer.
Bounding outgoing messages belongs to the session, which
[refuses a text beyond its `maxBytes`](rpc.md#bounds), and to the transport, which does
not do it yet: [#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39) tracks huge payloads.
A limit on the text applies only after `encodeFrame` has built it.

Text that `encodeFrame` wrote decodes then encodes to the same text. Other JSON
text does not have to: `-0`, the spelling of numbers, escapes, whitespace,
duplicate keys and the place of integer-like keys can change.

This is about active encoding only. [Passive wire inspection](wire-inspection.md)
stays lossless for the observed text: the forwarding path never parses that text
to encode it again.

## Asymmetries between decode and encode

- Decoded error frames carry `code: string`, because any string code is
  accepted on decode. Encoding takes `RpcErrorCode<V>`, so a decoded CALLERROR
  must be narrowed with `isRpcErrorCode(version, code)` before it can be
  passed to `encodeFrame`, as a new tuple built from the narrowed code (a
  guard on `frame[2]` does not narrow `frame` itself). A code outside the
  table is refused at runtime.
- A 5-element CALL on 1.6 is `invalid-arity` when decoded, but
  `unsupported-message-type` when encoded. The decoder only knows it received
  five elements; the encoder's caller asked for a signed frame the version
  lacks.
- The decoder checks the message id before the element count, so that a frame
  with an unreadable id gets the `"-1"` answer where its edition and message
  type have one (row 5a); the encoder checks the element
  count first. A frame wrong in both ways gets a different reason on each side.
- The encoder has no `invalid-json` or `not-an-array` reason: it receives a
  value, not text.

## Signed messages

On 2.0.1 and 2.1 a 5-element CALL whose element 3 ends with `-Signed` decodes
as a `SignedCallFrame` (P4 §7.1). The codec checks its shape only. It does not
extract the encapsulated message, which P4 §7.2 asks the receiver to do, and
it does not verify the JWS signature. Both are tracked by #54.

## Adding a version

The rules that differ between versions are data: message types, signed CALL
support, the `"-1"` answer and the message types that get it, the codes for malformed wrappers and payloads,
CALLRESULTERROR support, the description limit and the error code table live
in one entry per version of `versionRules` and `rpcErrorCodes` in
`packages/sdk/src/wire/frames.ts`. The frame union of each version is one entry
of a type map in the same file, from which `FrameFor` and the encodable frame
type are derived. A new version is a new entry in each, not a new branch
in the decoder or encoder.
