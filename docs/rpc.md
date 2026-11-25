# Sessions and RPC

A session exchanges the messages of one connection. This page says what it does
with each message, what its functions return or throw, and which events it emits.
[ADR 0011](decisions/0011-rpc-engine-on-decoded-messages.md) and
[ADR 0012](decisions/0012-outbound-scheduling-of-sessions.md) record why.

A session comes from a transport of this package. Today that is `connectMemory`
of `/transports/memory`, over JSON, for OCPP 1.6, 2.0.1 or 2.1. The functions of a
session are in `/rpc` and in the root entry point. The frames are those of the
[OCPP-J codec](ocpp-j-codec.md), and the payloads are checked as
[validation](validation.md) describes.

Section references use the abbreviations of the
[OCPP-J codec](ocpp-j-codec.md#ocpp-j-codec) page. "Implementation policy" marks a
choice of this project that no clause settles.

## Example

The expected output is in the comments.

```ts
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "@open-ocpp-stack/ocpp-ts";
import type { CallFailure, Result } from "@open-ocpp-stack/ocpp-ts";
import { createVirtualTime } from "@open-ocpp-stack/ocpp-ts/testing";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const offer = defineOffer({ version: "1.6", binding: "json", schemas });
const { clock } = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });
const connection = connectMemory(
  createStation({ offers: [offer] }),
  createCsms({ offers: [offer], clock }),
);
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;

function outcome(result: Result<unknown, CallFailure>): string {
  if (result.ok) return "ok";
  const { error } = result;
  switch (error.kind) {
    case "remote":
      return `remote ${error.code}`;
    case "invalid-request":
      return `invalid-request ${error.failure.code}`;
    case "canceled":
    case "closed":
    case "deadline":
    case "invalid-response":
    case "outcome-unknown":
    case "queue-full":
    case "transport":
    case "unsupported-action":
      return error.kind;
  }
}

onEvent(csms, "handler-error", ({ sequence, at, action }) => {
  // 2 2026-01-01T00:00:00.000Z Authorize
  console.log(sequence, at, action);
});
const removeHandler = onCall(csms, "Authorize", ({ idTag }) => {
  if (idTag === "BROKEN") throw new Error("The token database is down");
  return { idTagInfo: { status: "Accepted" } };
});

const failed = await call(station, "Authorize", { idTag: "BROKEN" });
// remote InternalError
console.log(outcome(failed));

const accepted = await call(station, "Authorize", { idTag: "TAG-1" });
// ok
console.log(outcome(accepted));

const invalid = await call(station, "Authorize", { idTag: "x".repeat(21) });
// invalid-request PropertyConstraintViolation
console.log(outcome(invalid));

removeHandler();
const unhandled = await call(station, "Authorize", { idTag: "TAG-1" });
// remote NotSupported
console.log(outcome(unhandled));
```

## Functions

Expected failures are `Result` values: `{ ok: false, error }`. Only programmer
errors throw ([ADR 0001](decisions/0001-functional-session-api.md)).

| Function                      | Returns                                                                                                                                            | Throws                                                                                                                                                                                                                           | Rejects                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `createStation`, `createCsms` | The endpoint.                                                                                                                                      | For its `limits` and `deadlines`: `TypeError` if one is not an object, `RangeError` if a limit is not a safe integer from 0, or a deadline a number from 0 or `null`.                                                            | Not a promise                  |
| `submit`                      | At once, the [operation](#states-of-an-operation) `{ messageId, state, outcome, cancel }`. `outcome` is a promise of a `Result` and never rejects. | `TypeError`: the session was not negotiated, a schema of its offer is malformed, or an option is not of its type. `RangeError`: a deadline. `Error`: `ids` gave 16 ids in a row that are used. What a port or the signal throws. | Never                          |
| `call`                        | The `outcome` of `submit`.                                                                                                                         | As `submit`, and at once: not through the promise.                                                                                                                                                                               | Never                          |
| `send`                        | A promise of a `Result` with the receipt `{ messageId, written: true }`.                                                                           | Never                                                                                                                                                                                                                            | With what `submit` would throw |
| `onCall`                      | A function that removes the handler.                                                                                                               | `TypeError`: not negotiated, or the peer may not send the action. `Error`: it already has a handler.                                                                                                                             | Not a promise                  |
| `onSend`                      | As `onCall`.                                                                                                                                       | As `onCall`.                                                                                                                                                                                                                     | Not a promise                  |
| `onEvent`                     | A function that removes the listener.                                                                                                              | `TypeError`: not negotiated.                                                                                                                                                                                                     | Not a promise                  |

- `call`, `submit` and `send` encode the payload, then check the text, before they
  return. A later change of the caller's object does not change the message.
- `submit` and `call` take options last: a `signal`, and `deadlines` that replace those of the
  endpoint one by one. An invalid option throws before anything is queued. `send` takes none
  ([#21][i21]).
- `send` is for the SEND actions of a 2.1 station. Its receipt says that the
  transport took the text. It says nothing about the peer.
- There is one handler per action. Removing a handler twice does nothing more.
- The functions that `onCall`, `onSend` and `onEvent` return never throw.

### Failure kinds

| `error.kind`         | Of             | Meaning                                                                                                                                                                                                                 | The peer may have it |
| -------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `unsupported-action` | `call`, `send` | The session may not send this action: version, binding, role or frame.                                                                                                                                                  | No                   |
| `invalid-request`    | `call`, `send` | The payload, as it would travel, is invalid. `failure` is the validation failure.                                                                                                                                       | No                   |
| `queue-full`         | `call`, `send` | There is no room for the text, or it is larger than `maxBytes` ([bounds](#bounds)).                                                                                                                                     | No                   |
| `canceled`           | `call`         | It was canceled before its write started. `cause` is the reason given.                                                                                                                                                  | No                   |
| `deadline`           | `call`, `send` | A deadline elapsed before its write started. `deadline` says which: `queue` or `total` of a CALL, `write` of a SEND.                                                                                                    | No                   |
| `closed`             | `call`, `send` | The connection ended before its write started, or had ended. `cause` is that of the transport.                                                                                                                          | No                   |
| `transport`          | `call`, `send` | The message cannot be encoded, the transport refused its text, or another connection took its id. `cause` says why.                                                                                                     | No                   |
| `outcome-unknown`    | `call`, `send` | Its write had started, and nothing settled it. `reason` says what ended it: `canceled` or `closed`, with a `cause`, `write-deadline`, `response-deadline` or `total-deadline`. Of a SEND: `closed` or `write-deadline`. | Perhaps              |
| `invalid-response`   | `call`         | The reply is refused. `message` says why. `failure` is there when the response is an object that the validator refuses.                                                                                                 | Yes                  |
| `remote`             | `call`         | The peer answered with a CALLERROR: `code`, `description` and `details`. The code is any string.                                                                                                                        | Yes                  |

`SendFailure` also has the `canceled` kind and the other reasons, which `send` cannot give yet
([#21][i21]). "No" means that the transport was not handed the text, or rejected it. After
`outcome-unknown`, the peer may have received the message and acted on it, or may still do so.
A cancellation or a deadline never says that it did not. The session never sends a message
again, whatever its action. No clause that we found forbids a retry, and P4 §4.1.4 and J16E §3.1
even say that the id of a retried message "MAY be identical": whether a command can be repeated
is known to the application only (implementation policy).

A normal response can carry a business rejection, such as `status: "Rejected"`. It
is a success here: `{ ok: true, value }`.

A reply settles only the CALL in flight that has its id, in the same session. Its
payload is checked with the response schema of the action of that CALL, and a
DataTransfer response with the `vendorId` and `messageId` of the request as it
travelled. A reply can settle a CALL before the write of the CALL has ended. If that
write fails afterwards, the outcome does not change.

## Scheduling

[ADR 0012](decisions/0012-outbound-scheduling-of-sessions.md) records why. Unless a clause is
cited, this section is implementation policy.

- A connection has at most one CALL in flight per direction, in every edition. J16 §4.1.1 says
  that a side "SHOULD NOT send a CALL message to the other party unless all the CALL messages it
  sent before have been responded to or have timed out". P4 §4.1.1 says "SHALL NOT". The rule "is
  per OCPP-J connection" (J16E §3.5, P4 §4.1.1): connections do not wait for each other.
- CALLs start in the order of their submission.
- Texts are written one at a time. Replies and SENDs go ahead of the CALLs that wait, in their
  own order. They do not wait for the CALL in flight: "CALL messages from both sides can always
  cross each other" (J16 and P4 §4.1.1), and "The sender MAY send a SEND message at any time"
  (P4-21 §4.2.4).
- The next CALL starts when the reply to the CALL in flight arrives, when its response deadline
  elapses, or when the transport rejects its write.

A CALL whose handler on the peer awaits a CALL of its own can wait for this side, and this side
for the peer, when other CALLs are ahead. Their deadlines end it.

### States of an operation

`submit` returns an operation. Read `state` on the operation itself: a copy does not follow it.

| `state`             | Meaning                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| `queued`            | It waits for its turn.                                                                |
| `writing`           | Its text was given to the transport, which has not answered yet.                      |
| `awaiting-response` | The transport took the text.                                                          |
| `completed`         | The peer answered with a valid response.                                              |
| `failed`            | Any failure but those of the next two rows, `remote` and `invalid-response` included. |
| `canceled`          | It was canceled before its write started.                                             |
| `outcome-unknown`   | Its write had started, and nothing settled it.                                        |

The last four are final, and go with the `outcome`.

### Deadlines

Milliseconds, in the `deadlines` of an endpoint and of a CALL. An omitted one takes the value of
the endpoint, then the default. `null` and `Infinity` set none. The editions leave the delay to
the implementation: "Implementations are free to choose this timeout interval", and it is
"RECOMMENDED" to take the network into account (J16 and P4 §4.1.1).

| Deadline     | Default | From                   | To                     | When it elapses                                                                                            |
| ------------ | ------- | ---------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `queueMs`    | 30,000  | The submission         | The start of the write | `deadline`, `queue`                                                                                        |
| `writeMs`    | 10,000  | The start of the write | Its end                | `outcome-unknown`, `write-deadline`. The place and the turn are kept.                                      |
| `responseMs` | 30,000  | The end of the write   | The reply              | `outcome-unknown`, `response-deadline`. The next CALL starts.                                              |
| `totalMs`    | none    | The submission         | The reply              | `deadline`, `total`, or `outcome-unknown`, `total-deadline` once the write has started. The place is kept. |

- `writeMs` of the endpoint also bounds its SENDs and its replies, from their submission to the
  end of their write: `deadline`, `write`, or `outcome-unknown`, `write-deadline` once the write
  has started. The other deadlines are of CALLs only.
- The default `queueMs` equals the default `responseMs`. So a CALL submitted together with one
  that is never answered ends by its queue deadline just before its turn. To have it sent, raise
  `queueMs`.
- With `responseMs: null`, only a reply or the end of the connection lets the next CALL start,
  even after a cancellation.
- A write that never ends keeps its turn. Its operation ends by its own deadline, and so does each
  text behind it. The connection is not closed ([#27][i27]).

### Cancellation

`cancel(reason)` and the `signal` do the same. A CALL that waits ends as `canceled` and is never
written. Once its write has started it ends as `outcome-unknown`: the peer is not told, and may
still act. Either way it ends at once, and a CALL that has already ended does not change.

A canceled CALL that was in flight keeps its place until its reply or its response deadline: the
peer has neither answered nor timed out, which is what P4 §4.1.1 asks before the next CALL. Its
reply is then a `late-response`.

### Bounds

`limits` of an endpoint apply to each of its connections. They bound what waits: not the text being
written, and not the CALL in flight.

| Limit         | Default   | Bounds                                                          |
| ------------- | --------- | --------------------------------------------------------------- |
| `maxMessages` | 64        | The messages that wait.                                         |
| `maxBytes`    | 1,048,576 | The bytes in UTF-8 of their texts, and those of any text alone. |

- CALLs, SENDs and replies are counted apart, so no kind takes the room of another, and at most
  three times the limits wait.
- A CALL or a SEND beyond them is refused at once, as `queue-full`. Nothing is kept of it.
- A response of a handler that is larger than `maxBytes` is answered `InternalError`, with a
  `handler-error` event.
- A reply beyond them is not sent: the peer gets none, and the session emits `write-failure`.
- What a listener of outgoing `frame` events sends waits, and is bounded, until the text of the
  event has given its turn.

### Message ids and late replies

The id of a CALL "MUST be different from all message IDs previously used by the same sender" for
CALLs "on any WebSocket connection using the same unique Charging Station identifier" (J16E §3.1,
which replaces J16 §4.1.4, and P4-201 §4.1.4). P4-21 §4.1.4 says so of CALLs and SENDs together. J16E
§3.7, a DRAFT, speaks of "the same 'connection URL'". The session applies the first scope to every
edition, and counts SENDs.

- The default `ids` are random UUIDs. An endpoint also remembers the last 256 ids it gave for each
  station identity, over successive and overlapping connections, as long as the endpoint itself. A
  generator that gives one of them, or one in use on the connection, is asked again, up to 16 times.
- The id enters that memory when its write starts. If another connection took it meanwhile, the
  text is not written, and the operation ends as `transport`.
- A reply settles only the CALL in flight with its id, on its connection. Any other CALLRESULT or
  CALLERROR gives a `late-response` event and nothing else (implementation policy: no clause that
  we found settles it). Its `reply` is `late` for the first reply to a CALL that had ended without one, or
  that is in flight on another connection, `duplicate` for a later one, and `unmatched` when its id
  is not remembered as that of a CALL, which includes one that was forgotten.

### End of the connection

A session ends with its connection. What it had not written ends as `closed`, and what it was
writing or awaiting the reply of as `outcome-unknown`, `closed`. No timer stays. What the
application sends later fails as `closed`, and what the transport still brings is ignored. Taking
a handler or a listener still works, without effect.

- A CALL submitted after the link has ended and before the transport says so can end as
  `outcome-unknown`: its write had started.
- A message whose own `frame` event ended the connection is processed to its end.
- A handler that was running goes on. Its reply is a `write-failure`.
- To reconnect, open other sessions. Nothing is sent again, and a reply to a CALL of the connection
  before is a `late-response` that settles nothing.

## Incoming messages

| Message              | What the session does                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CALL                 | Runs its handler once it has passed steps 1 to 5 below, and answers with a CALLRESULT or a CALLERROR.                                                                                                      |
| SEND (2.1)           | Runs its handler once it has passed steps 2 to 5. Never answers.                                                                                                                                           |
| CALLRESULT           | Settles the CALL in flight with its id, as a success or as `invalid-response`.                                                                                                                             |
| CALLERROR            | Settles the CALL in flight with its id, as `remote`.                                                                                                                                                       |
| CALLRESULTERROR      | Emits a `frame` event and does nothing else ([#21][i21]).                                                                                                                                                  |
| Signed CALL (2.x)    | Ignores it: no event and no answer, when it is valid and when only its extension or its payload is malformed ([#54][i54]). P4 §7.2 says that the receiver "SHALL extract the encapsulated normal message". |
| Refused by the codec | Emits `refused-frame`, settles the CALL in flight if it is a CALLRESULT or a CALLERROR with its id, and sends the answer that the codec reports as due.                                                    |

A reply that matches no CALL in flight settles nothing: a
[`late-response` event](#message-ids-and-late-replies) says so.

The steps of a CALL, in order. The first that fails decides of the answer. A SEND that
fails one is dropped:

1. its id is not that of a CALL whose handler is running;
2. the session may receive its action (`authorizeAction`, with the registries of the
   offer);
3. its payload is a JSON object. The codec also accepts `null`, which J16 Table 4 and
   P4 §4.1.5 mention as a JSON notation for no payload: the session refuses it
   (implementation policy);
4. its payload is valid;
5. it has a handler;
6. its handler returns;
7. the response is an object, can be encoded, is not larger than `maxBytes`, and is valid as
   its receiver reads it.

A CALL whose payload is an array or a scalar takes the same steps, though the codec
refuses it: it is authorized first. The order is implementation policy.

Handlers run at once, in the order of arrival, and not one after the other: several
can be running. Each reply is written when its handler ends. A handler only gets a
payload that its public type admits.

### Answers

| Cause                                                                                           | 1.6                            | 2.0.1                          | 2.1                                 | Source                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text that is not JSON, or a CALL without a usable id                                            | none                           | `RpcFrameworkError`, id `"-1"` | as 2.0.1                            | P4 §4.2.3: "When also the MessageId cannot be read, the CALLERROR SHALL contain "-1" as MessageId". The code is that of P4 §4.3 for "MessageId could not be read". 1.6: implementation policy.                                                                                                              |
| JSON that is not an array, or a CALLRESULT without a usable id                                  | none                           | `RpcFrameworkError`, id `"-1"` | as 2.0.1                            | Implementation policy.                                                                                                                                                                                                                                                                                      |
| Message type number that the edition does not define                                            | none                           | none                           | none                                | J16 §4.1.3: "When a server receives a message with a Message Type Number not in this list, it SHALL ignore the message payload". P4 §4.1.3 says so of "a system", and E201 §4.1 and E21 §4.1 add that the intention was to ignore the entire message. A type that is not an integer: implementation policy. |
| CALL with a wrong number of elements, or with a malformed action                                | `FormationViolation`           | `RpcFrameworkError`            | `RpcFrameworkError`                 | 2.x: P2-201 and P2-21 FR.03, "SHALL respond with a RPC Framework: CALLERROR"; code by its description in P4 §4.3. 1.6: implementation policy.                                                                                                                                                               |
| CALL whose id is that of a CALL being handled                                                   | `GenericError`                 | `GenericError`                 | `GenericError`                      | J16, P4-201 and P4-21 §4.2.3 list it among the uses of a CALLERROR, with no code and no modal verb. The code is implementation policy.                                                                                                                                                                      |
| CALL of an unknown action                                                                       | `NotImplemented`               | `NotImplemented`               | `NotImplemented`                    | J16 Table 7 and P4 §4.3: "Requested Action is not known by receiver". P4 §4.1.7: a message is valid only if its action is known, and otherwise "the server SHALL respond with a CALLERROR".                                                                                                                 |
| CALL of a known action that the session may not receive                                         | `NotSupported`                 | `NotSupported`                 | `NotSupported`                      | Implementation policy, from "Requested Action is recognized but not supported by the receiver" (J16 Table 7, P4 §4.3).                                                                                                                                                                                      |
| CALL whose payload is not an object                                                             | `FormationViolation`           | `ProtocolError`                | `ProtocolError`                     | J16 Table 7, "syntactically incorrect or not conform the PDU structure for Action". P4 §4.3, "not conform the PDU structure". `null`: implementation policy.                                                                                                                                                |
| CALL with an invalid payload                                                                    | code of the [validator][codes] | code of the [validator][codes] | code of the [validator][codes]      | 2.x: P2-201 and P2-21 FR.03, "SHALL respond with a RPC Framework: CALLERROR". P4 §4.2.3 also says that "the system is allowed to drop the message": the session answers. 1.6: J16E §3.3, "the server SHALL use a Message Type: CallError" to report a failure to process the message.                       |
| CALL of a known action that has no handler                                                      | `NotSupported`                 | `NotSupported`                 | `NotSupported`                      | "Requested Action is recognized but not supported by the receiver" (J16 Table 7, P4 §4.3). Another reading is possible: the note of P2-21 I07.FR.01 says "Or "NotImplemented" if the message has not been implemented". A vendor action counts as known once it is registered in the offer.                 |
| A validator that throws on the payload of a CALL                                                | `InternalError`                | `InternalError`                | `InternalError`                     | Implementation policy.                                                                                                                                                                                                                                                                                      |
| A handler that throws or rejects, or a response that is invalid, too large or cannot be encoded | `InternalError`                | `InternalError`                | `InternalError`                     | J16 Table 7 and P4 §4.3: "An internal error occurred and the receiver was not able to process the requested Action successfully". An invalid or too large response: implementation policy.                                                                                                                  |
| CALLRESULT with a wrong number of elements                                                      | none                           | none                           | CALLRESULTERROR `RpcFrameworkError` | 2.1: P2-21 FR.06, "SHALL respond with a RPC Framework: CALLRESULTERROR"; code by its description in P4-21 §4.3. 1.6 and 2.0.1 define no CALLRESULTERROR: implementation policy.                                                                                                                             |
| CALLRESULT whose payload is an array or a scalar                                                | none                           | none                           | CALLRESULTERROR `ProtocolError`     | As above.                                                                                                                                                                                                                                                                                                   |
| CALLRESULT whose payload is `null` or refused by the validator                                  | none                           | none                           | none                                | 2.1: a gap. P2-21 FR.06 asks for a CALLRESULTERROR when the response is invalid "according to the JSON schemas" ([#21][i21]). 1.6 and 2.0.1: implementation policy.                                                                                                                                         |
| SEND, whatever is wrong with it                                                                 | not applicable                 | not applicable                 | none                                | P4-21 §4.2.4: "The receiver SHALL NOT respond to a SEND message with a CALLRESULT or CALLERROR message". P2-21 FR.07: "CSMS SHALL NOT respond with a message".                                                                                                                                              |
| CALLERROR or CALLRESULTERROR, refused or not                                                    | none                           | none                           | none                                | Implementation policy: an error is never answered with an error.                                                                                                                                                                                                                                            |

- An answer is a CALLERROR unless the table says otherwise. Its description is empty
  and its details are `{}`: nothing of the failure, of the payload or of the exception
  travels.
- A refused CALLRESULT of 2.1 is answered even if no CALL waits for it.
- A 5-element CALL is an ordinary refusal when its id or its action is malformed, when
  its action does not end with `-Signed`, and on 1.6, which defines no signed message.
- [Decoder decisions](ocpp-j-codec.md#decoder-decisions) lists what the codec reports
  as due for each refusal.

### No reply loop

A session never answers a CALLERROR, a CALLRESULTERROR or a SEND, refused or not. All
that it answers is a CALL, a CALLRESULT that the codec refuses, or a text whose kind
cannot be read, and always with one message. So two sessions never answer each other's
errors for ever.

### Over-long descriptions

P4 Table 7 gives the description of an error the type `string[255]`. On 2.0.1 and 2.1 a
CALLERROR with a longer one is refused: the session emits `refused-frame`, and the
CALL in flight with its id settles as `invalid-response`, without the code of the peer.
1.6 sets no limit: such a CALLERROR is `remote`. A tolerance would be an opt-in rule
([#24][i24]).

### Duplicate ids

A CALL whose id is that of a CALL being handled is answered `GenericError` and does not
reach its handler, whatever the name of its action and its payload. If the codec refuses
its number of elements or its action, it gets the code of the codec instead:
`FormationViolation` on 1.6, `RpcFrameworkError` on 2.0.1 and 2.1. The id is free again
just before the reply to the first CALL is handed to the transport. A later CALL with that
id is handled again. A SEND takes no id.

The CALLERROR carries the id of the first CALL. A peer whose transport duplicated a CALL
therefore sees its call settle with `GenericError` while the handler still runs. The
CALLRESULT that follows is a `duplicate`.

## Events

`onEvent(session, type, listener)` gives every event of one type. Each event is frozen and
has these fields:

- `sequence`: the position of the event among all those of its session, from 1, whatever
  their types and whether they are observed or not. A listener of one type sees gaps.
- `at`: the time of the event, in ISO 8601 and UTC, from the `date()` of the clock of the
  endpoint. When `date()` throws or returns no valid date, the system clock dates the event.

| `type`             | Other fields                                   | When                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `frame`            | `direction`, `messageType`, `messageId`        | A message that the codec accepts was received, or a message was handed to the transport. Signed CALLs give none.                                                                                                                                                                                                                                                   |
| `refused-frame`    | `reason`, `messageType?`, `messageId?`         | The codec refused a text. `messageType` is absent when it cannot be read or is none of OCPP-J. `messageId` is as it was read: it can be empty or too long.                                                                                                                                                                                                         |
| `invalid-payload`  | `messageType`, `messageId`, `action`           | The payload of a CALL or a SEND that passed steps 1 and 2 is not an object or is invalid.                                                                                                                                                                                                                                                                          |
| `invalid-response` | `messageId`, `action`                          | A CALL in flight settled as `invalid-response`.                                                                                                                                                                                                                                                                                                                    |
| `handler-error`    | `messageId`, `action`                          | A handler threw or rejected, or its response is invalid, too large or cannot be encoded.                                                                                                                                                                                                                                                                           |
| `late-response`    | `messageType`, `messageId`, `action?`, `reply` | A CALLRESULT or a CALLERROR settles nothing: `late`, `duplicate` or `unmatched`, which has no `action`. Refused ones with a usable id too.                                                                                                                                                                                                                         |
| `write-failure`    | `messageType`, `messageId`                     | A reply was not handed over, or perhaps not: refused by the transport, no room, a deadline, a scheduler that throws, or the end of the connection. It is not tried again. After a write that had started, the peer may be left without it, and an outgoing `frame` event may still follow if the write ends late. Replies only: a CALL or a SEND has its `Result`. |
| `receive-error`    | none                                           | An incoming message could not be processed: the validator threw, or a reply could not be encoded.                                                                                                                                                                                                                                                                  |

- No event carries a payload, a description, the cause of a failure or an exception.
- The text that gives `refused-frame` gives no `frame` event. The event comes before the
  answer, and before `invalid-payload`, `invalid-response` or `late-response` if the text gives
  one.
- An `outgoing` `frame` event comes once the transport has taken the text, even of a CALL that
  was canceled or timed out meanwhile. The reply can
  already have been received then: `sequence` is the order of emission.
- A listener that throws or rejects changes nothing: the other listeners and the protocol
  go on. Listeners run on the stack of the session, so a slow one delays it.

## Not yet

- The lifecycle of real connections, a stuck write, and any retry after a reconnection
  ([#27][i27]).
- Events for the queue and its pressure ([#28][i28]).
- Options for `send`, the CALLRESULTERROR for a response that the schema refuses, and what a
  received CALLRESULTERROR means to the handler that answered ([#21][i21]).
- A handler gets its payload only: no context, no way to choose an error code, no deadline,
  no bound on running handlers, no middleware ([#22][i22]).
- Opt-in compatibility rules ([#24][i24]).
- Signed messages ([#54][i54]).
- SOAP sessions ([#30][i30], [#31][i31]).

[codes]: validation.md#error-codes
[i21]: https://github.com/open-ocpp-stack/ocpp-ts/issues/21
[i22]: https://github.com/open-ocpp-stack/ocpp-ts/issues/22
[i24]: https://github.com/open-ocpp-stack/ocpp-ts/issues/24
[i27]: https://github.com/open-ocpp-stack/ocpp-ts/issues/27
[i28]: https://github.com/open-ocpp-stack/ocpp-ts/issues/28
[i30]: https://github.com/open-ocpp-stack/ocpp-ts/issues/30
[i31]: https://github.com/open-ocpp-stack/ocpp-ts/issues/31
[i54]: https://github.com/open-ocpp-stack/ocpp-ts/issues/54
