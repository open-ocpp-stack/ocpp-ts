# Sessions and RPC

A session exchanges the messages of one connection. This page says what it does
with each message, what its functions return or throw, and which events it emits.
[ADR 0011](decisions/0011-rpc-engine-on-decoded-messages.md) records why.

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

| Function  | Returns                                                                                    | Throws                                                                                                 | Rejects                        |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `submit`  | At once, `{ messageId, outcome }`. `outcome` is a promise of a `Result` and never rejects. | `TypeError`: the session was not negotiated, or a schema of its offer is malformed. What `ids` throws. | Never                          |
| `call`    | The `outcome` of `submit`.                                                                 | As `submit`, and at once: not through the promise.                                                     | Never                          |
| `send`    | A promise of a `Result` with the receipt `{ messageId, written: true }`.                   | Never                                                                                                  | With what `submit` would throw |
| `onCall`  | A function that removes the handler.                                                       | `TypeError`: not negotiated, or the peer may not send the action. `Error`: it already has a handler.   | Not a promise                  |
| `onSend`  | As `onCall`.                                                                               | As `onCall`.                                                                                           | Not a promise                  |
| `onEvent` | A function that removes the listener.                                                      | `TypeError`: not negotiated.                                                                           | Not a promise                  |

- `call`, `submit` and `send` encode the payload, then check the text, before they
  return. A later change of the caller's object does not change the message.
- `send` is for the SEND actions of a 2.1 station. Its receipt says that the
  transport took the text. It says nothing about the peer.
- There is one handler per action. Removing a handler twice does nothing more.
- The functions that `onCall`, `onSend` and `onEvent` return never throw.

### Failure kinds

| `error.kind`         | Of             | Meaning                                                                                                                 | Written |
| -------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------- | ------- |
| `unsupported-action` | `call`, `send` | The session may not send this action: version, binding, role or frame.                                                  | No      |
| `invalid-request`    | `call`, `send` | The payload, as it would travel, is invalid. `failure` is the validation failure.                                       | No      |
| `transport`          | `call`, `send` | The message cannot be encoded, or the transport refused its text. `cause` says why.                                     | No      |
| `invalid-response`   | `call`         | The reply is refused. `message` says why. `failure` is there when the response is an object that the validator refuses. | Yes     |
| `remote`             | `call`         | The peer answered with a CALLERROR: `code`, `description` and `details`. The code is any string.                        | Yes     |

A normal response can carry a business rejection, such as `status: "Rejected"`. It
is a success here: `{ ok: true, value }`.

A reply settles only the CALL in flight that has its id, in the same session. Its
payload is checked with the response schema of the action of that CALL, and a
DataTransfer response with the `vendorId` and `messageId` of the request as it
travelled. A reply can settle a CALL before the write of the CALL has ended. If that
write fails afterwards, the outcome does not change.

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

A reply that matches no CALL in flight is ignored: a `frame` event is all that
shows. No clause settles it (implementation policy).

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
7. the response is an object, can be encoded, and is valid as its receiver reads it.

A CALL whose payload is an array or a scalar takes the same steps, though the codec
refuses it: it is authorized first. The order is implementation policy.

Handlers run at once, in the order of arrival, and not one after the other: several
can be running. Each reply is written when its handler ends. A handler only gets a
payload that its public type admits.

### Answers

| Cause                                                                                | 1.6                            | 2.0.1                          | 2.1                                 | Source                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | ------------------------------ | ------------------------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text that is not JSON, or a CALL without a usable id                                 | none                           | `RpcFrameworkError`, id `"-1"` | as 2.0.1                            | P4 §4.2.3: "When also the MessageId cannot be read, the CALLERROR SHALL contain "-1" as MessageId". The code is that of P4 §4.3 for "MessageId could not be read". 1.6: implementation policy.                                                                                                              |
| JSON that is not an array, or a CALLRESULT without a usable id                       | none                           | `RpcFrameworkError`, id `"-1"` | as 2.0.1                            | Implementation policy.                                                                                                                                                                                                                                                                                      |
| Message type number that the edition does not define                                 | none                           | none                           | none                                | J16 §4.1.3: "When a server receives a message with a Message Type Number not in this list, it SHALL ignore the message payload". P4 §4.1.3 says so of "a system", and E201 §4.1 and E21 §4.1 add that the intention was to ignore the entire message. A type that is not an integer: implementation policy. |
| CALL with a wrong number of elements, or with a malformed action                     | `FormationViolation`           | `RpcFrameworkError`            | `RpcFrameworkError`                 | 2.x: P2-201 and P2-21 FR.03, "SHALL respond with a RPC Framework: CALLERROR"; code by its description in P4 §4.3. 1.6: implementation policy.                                                                                                                                                               |
| CALL whose id is that of a CALL being handled                                        | `GenericError`                 | `GenericError`                 | `GenericError`                      | J16, P4-201 and P4-21 §4.2.3 list it among the uses of a CALLERROR, with no code and no modal verb. The code is implementation policy.                                                                                                                                                                      |
| CALL of an unknown action                                                            | `NotImplemented`               | `NotImplemented`               | `NotImplemented`                    | J16 Table 7 and P4 §4.3: "Requested Action is not known by receiver". P4 §4.1.7: a message is valid only if its action is known, and otherwise "the server SHALL respond with a CALLERROR".                                                                                                                 |
| CALL of a known action that the session may not receive                              | `NotSupported`                 | `NotSupported`                 | `NotSupported`                      | Implementation policy, from "Requested Action is recognized but not supported by the receiver" (J16 Table 7, P4 §4.3).                                                                                                                                                                                      |
| CALL whose payload is not an object                                                  | `FormationViolation`           | `ProtocolError`                | `ProtocolError`                     | J16 Table 7, "syntactically incorrect or not conform the PDU structure for Action". P4 §4.3, "not conform the PDU structure". `null`: implementation policy.                                                                                                                                                |
| CALL with an invalid payload                                                         | code of the [validator][codes] | code of the [validator][codes] | code of the [validator][codes]      | 2.x: P2-201 and P2-21 FR.03, "SHALL respond with a RPC Framework: CALLERROR". P4 §4.2.3 also says that "the system is allowed to drop the message": the session answers. 1.6: J16E §3.3, "the server SHALL use a Message Type: CallError" to report a failure to process the message.                       |
| CALL of a known action that has no handler                                           | `NotSupported`                 | `NotSupported`                 | `NotSupported`                      | "Requested Action is recognized but not supported by the receiver" (J16 Table 7, P4 §4.3). Another reading is possible: the note of P2-21 I07.FR.01 says "Or "NotImplemented" if the message has not been implemented". A vendor action counts as known once it is registered in the offer.                 |
| A validator that throws on the payload of a CALL                                     | `InternalError`                | `InternalError`                | `InternalError`                     | Implementation policy.                                                                                                                                                                                                                                                                                      |
| A handler that throws or rejects, or a response that is invalid or cannot be encoded | `InternalError`                | `InternalError`                | `InternalError`                     | J16 Table 7 and P4 §4.3: "An internal error occurred and the receiver was not able to process the requested Action successfully". An invalid response: implementation policy.                                                                                                                               |
| CALLRESULT with a wrong number of elements                                           | none                           | none                           | CALLRESULTERROR `RpcFrameworkError` | 2.1: P2-21 FR.06, "SHALL respond with a RPC Framework: CALLRESULTERROR"; code by its description in P4-21 §4.3. 1.6 and 2.0.1 define no CALLRESULTERROR: implementation policy.                                                                                                                             |
| CALLRESULT whose payload is an array or a scalar                                     | none                           | none                           | CALLRESULTERROR `ProtocolError`     | As above.                                                                                                                                                                                                                                                                                                   |
| CALLRESULT whose payload is `null` or refused by the validator                       | none                           | none                           | none                                | 2.1: a gap. P2-21 FR.06 asks for a CALLRESULTERROR when the response is invalid "according to the JSON schemas" ([#21][i21]). 1.6 and 2.0.1: implementation policy.                                                                                                                                         |
| SEND, whatever is wrong with it                                                      | not applicable                 | not applicable                 | none                                | P4-21 §4.2.4: "The receiver SHALL NOT respond to a SEND message with a CALLRESULT or CALLERROR message". P2-21 FR.07: "CSMS SHALL NOT respond with a message".                                                                                                                                              |
| CALLERROR or CALLRESULTERROR, refused or not                                         | none                           | none                           | none                                | Implementation policy: an error is never answered with an error.                                                                                                                                                                                                                                            |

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
CALLRESULT that follows matches no CALL in flight.

## Events

`onEvent(session, type, listener)` gives every event of one type. Each event is frozen and
has these fields:

- `sequence`: the position of the event among all those of its session, from 1, whatever
  their types and whether they are observed or not. A listener of one type sees gaps.
- `at`: the time of the event, in ISO 8601 and UTC, from the `date()` of the clock of the
  endpoint. When `date()` throws or returns no valid date, the system clock dates the event.

| `type`             | Other fields                            | When                                                                                                                                                       |
| ------------------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frame`            | `direction`, `messageType`, `messageId` | A message that the codec accepts was received, or a message was handed to the transport. Signed CALLs give none.                                           |
| `refused-frame`    | `reason`, `messageType?`, `messageId?`  | The codec refused a text. `messageType` is absent when it cannot be read or is none of OCPP-J. `messageId` is as it was read: it can be empty or too long. |
| `invalid-payload`  | `messageType`, `messageId`, `action`    | The payload of a CALL or a SEND that passed steps 1 and 2 is not an object or is invalid.                                                                  |
| `invalid-response` | `messageId`, `action`                   | A CALL in flight settled as `invalid-response`.                                                                                                            |
| `handler-error`    | `messageId`, `action`                   | A handler threw or rejected, or its response is invalid or cannot be encoded.                                                                              |
| `write-failure`    | `messageType`, `messageId`              | The transport did not take a reply: the peer is left without it. Replies only: a CALL or a SEND has its `Result`.                                          |
| `receive-error`    | none                                    | An incoming message could not be processed: the validator threw, or a reply could not be encoded.                                                          |

- No event carries a payload, a description, the cause of a failure or an exception.
- The text that gives `refused-frame` gives no `frame` event. The event comes before the
  answer, and before `invalid-payload` or `invalid-response` if the text gives one.
- An `outgoing` `frame` event comes once the transport has taken the text. The reply can
  already have been received then: `sequence` is the order of emission.
- A listener that throws or rejects changes nothing: the other listeners and the protocol
  go on. Listeners run on the stack of the session, so a slow one delays it.

## Not yet

- A CALL is written at once. There is no queue, no bound, no deadline and no cancellation,
  and the end of a connection settles nothing: a CALL whose peer never answers, or whose
  connection ends, stays pending ([#20][i20]). The scheduling rules of J16 §4.1.1 ("SHOULD
  NOT send a CALL message to the other party unless all the CALL messages it sent before
  have been responded to or have timed out") and P4 §4.1.1 ("SHALL NOT") are therefore left
  to the application: wait for an outcome before the next call.
- An id generator that repeats the id of a CALL in flight leaves the first CALL pending,
  unless its write fails. [#20][i20] is to refuse it.
- The scheduling of SEND, the CALLRESULTERROR for a response that the schema refuses, and
  what a received CALLRESULTERROR means to the handler that answered ([#21][i21]).
- A handler gets its payload only: no context, no way to choose an error code, no deadline,
  no bound on running handlers, no middleware ([#22][i22]).
- Opt-in compatibility rules ([#24][i24]).
- Signed messages ([#54][i54]).
- SOAP sessions ([#30][i30], [#31][i31]).

[codes]: validation.md#error-codes
[i20]: https://github.com/open-ocpp-stack/ocpp-ts/issues/20
[i21]: https://github.com/open-ocpp-stack/ocpp-ts/issues/21
[i22]: https://github.com/open-ocpp-stack/ocpp-ts/issues/22
[i24]: https://github.com/open-ocpp-stack/ocpp-ts/issues/24
[i30]: https://github.com/open-ocpp-stack/ocpp-ts/issues/30
[i31]: https://github.com/open-ocpp-stack/ocpp-ts/issues/31
[i54]: https://github.com/open-ocpp-stack/ocpp-ts/issues/54
