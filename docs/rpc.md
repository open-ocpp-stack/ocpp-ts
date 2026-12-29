# Sessions and RPC

A session exchanges the messages of one connection. This page says what it does
with each message, what its functions return or throw, and which events it emits.
[ADR 0011](decisions/0011-rpc-engine-on-decoded-messages.md),
[ADR 0012](decisions/0012-outbound-scheduling-of-sessions.md),
[ADR 0013](decisions/0013-send-and-callresulterror.md) and
[ADR 0014](decisions/0014-opt-in-compatibility-profiles.md) record why.

A session comes from a transport of this package: `connectMemory` of
`/transports/memory`, or a WebSocket connection of
[`/transports/websocket`](websocket.md), over JSON, for OCPP 1.6, 2.0.1 or 2.1. OCPP 1.2 and 1.5
have sessions over the memory link only, on the JSON binding this project derives, not an OCA one
([legacy OCPP over JSON](legacy-ocpp-json.md#sessions)). The functions of a
session are in `/rpc` and in the root entry point. The frames are those of the
[OCPP-J codec](ocpp-j-codec.md), and the payloads are checked as
[validation](validation.md) describes.

M3 delivered [endpoint events](#endpoint-events) and bounded
[event streams](#event-streams) in
[0.0.1-alpha.3](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.3).
SOAP sessions remain part of the [M4 handoff](../ROADMAP.md#m4-execution-handoff).
Session API stabilization still requires SOAP evidence under ADR 0001.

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
    case "invalid-payload":
      return `invalid-payload ${error.failure.code}`;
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
// invalid-payload PropertyConstraintViolation
console.log(outcome(invalid));

removeHandler();
const unhandled = await call(station, "Authorize", { idTag: "TAG-1" });
// remote NotSupported
console.log(outcome(unhandled));
```

## Functions

Expected failures are `Result` values: `{ ok: false, error }`. Only programmer
errors throw ([ADR 0001](decisions/0001-functional-session-api.md)).

| Function                      | Returns                                                                                                                                            | Throws                                                                                                                                                                                                                                      | Rejects                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `createStation`, `createCsms` | The endpoint.                                                                                                                                      | For its `limits` and `deadlines`: `TypeError` if one is not an object, `RangeError` if a limit is not a safe integer from 0, or a deadline a number from 0 or `null`. For its `middleware` and `handlers`: `TypeError` ([limits](#limits)). | Not a promise                  |
| `submit`                      | At once, the [operation](#states-of-an-operation) `{ messageId, state, outcome, cancel }`. `outcome` is a promise of a `Result` and never rejects. | `TypeError`: the session was not negotiated, a schema of its offer is malformed, or an option is not of its type. `RangeError`: a deadline. `Error`: `ids` gave 16 ids in a row that are used. What a port or the signal throws.            | Never                          |
| `call`                        | The `outcome` of `submit`.                                                                                                                         | As `submit`, and at once: not through the promise.                                                                                                                                                                                          | Never                          |
| `submitUnchecked` ¹           | As `submit`, with the `failure` of the payload if it is [invalid](#relaxed-validation).                                                            | As `submit`.                                                                                                                                                                                                                                |
| `send`                        | A promise of a `Result` with the receipt `{ messageId, taken: true }`.                                                                             | Never                                                                                                                                                                                                                                       | With what `submit` would throw |
| `sendRaw` ¹                   | A promise of a `Result` with `{ taken: true }` ([raw frames](#raw-frames)).                                                                        | Never                                                                                                                                                                                                                                       |
| `callResultError`             | The receipt of `send` with `replaced` ([refusing a valid response](#refusing-a-valid-response)).                                                   | Never                                                                                                                                                                                                                                       | As `send`                      |
| `onCall`                      | A function that removes the handler.                                                                                                               | `TypeError`: not negotiated, the handler is not a function, or the peer may not send the action. `Error`: it already has a handler.                                                                                                         | Not a promise                  |
| `onSend`                      | As `onCall`.                                                                                                                                       | As `onCall`.                                                                                                                                                                                                                                | Not a promise                  |
| `onInvalidCall` ¹             | As `onCall`.                                                                                                                                       | `TypeError`: not negotiated, or the handler is not a function. `Error`: the session already has one.                                                                                                                                        |
| `claimFrames` ¹               | As `onCall`.                                                                                                                                       | `TypeError`: not negotiated, not a JSON session, or not given a function. `Error`: the session already has one.                                                                                                                             |
| `onEvent`                     | A function that removes the listener.                                                                                                              | `TypeError`: not negotiated.                                                                                                                                                                                                                | Not a promise                  |
| `events`                      | At once, a bounded [stream](#event-streams) of the events of an endpoint.                                                                          | `TypeError`: not an endpoint, or an option is not of its type. `RangeError`: the buffer or `bufferBytes`.                                                                                                                                   | Not a promise                  |

¹ Exported by `/rpc/testing` only, for a simulator or a test peer.

- `call`, `submit` and `send` encode the payload, then check the text, before they
  return. A later change of the caller's object does not change the message.
- `submit` and `call` take options last: a `signal`, and `deadlines` that replace those of the
  endpoint one by one. An invalid option throws before anything is queued.
- `send` takes a `signal` too, and `deadlines` with `writeMs` only: the other deadlines do not
  compile, and are not read. An invalid option rejects before anything is queued.
- `send` is for the SEND actions of a 2.1 station. Its receipt says that the
  transport took the text: `taken: true` means that, not that the peer or the socket
  confirmed the text was written. A socket that does not tell when it wrote may still hold
  it unsent ([WebSocket limits](websocket.md#limits)).
- There is one handler per action. Removing a handler twice does nothing more.
- The functions that `onCall`, `onSend` and `onEvent` return never throw.

### Functions around a session

These types, exported by `/rpc`, name what the functions take:

| Type                  | Meaning                                                              |
| --------------------- | -------------------------------------------------------------------- |
| `OutgoingAction<S>`   | The CALL actions that a session `S` may send.                        |
| `CallArguments<S, A>` | What `call` and `submit` take after the session, for the action `A`. |
| `CallResult<S, A>`    | What `call` resolves to, for the action `A`.                         |
| `CallHandlers<S>`     | The map that `onCalls` takes.                                        |

A function that wraps `call` keeps the request and the response of each action:

```ts
import { call } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { CallArguments, OutgoingAction, Session } from "@open-ocpp-stack/ocpp-ts/rpc";

type Station = Session<"1.6", "json", "station">;

export const requestOf =
  (session: Station) =>
  <const A extends OutgoingAction<Station>>(...args: CallArguments<Station, A>) =>
    call<Station, A>(session, ...args);
```

In a package that emits declarations, write the return type of a function that returns the
operation of `submit`: `ReturnType<typeof submit<Station, A>>`. The compiler cannot name it.
TypeScript 5.7 cannot name the arrow function above either: write it as a `function`
declaration that takes the session first, or use 5.8.

A session of several versions, bindings or roles is refused by `call`, `submit`, `onCall`
and `onCalls`: narrow it first, on `session.version` for instance. The payloads of two
versions could be mixed otherwise.

### Failure kinds

| `error.kind`         | Of             | Meaning                                                                                                                                                                                                                                                                                             | The peer may have it |
| -------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `unsupported-action` | `call`, `send` | The session may not send this action: version, binding, role or frame.                                                                                                                                                                                                                              | No                   |
| `invalid-payload`    | `call`, `send` | The payload, as it would travel, is invalid. `failure` is the validation failure.                                                                                                                                                                                                                   | No                   |
| `queue-full`         | `call`, `send` | There is no room for the text, or it is larger than `maxBytes` ([bounds](#bounds)).                                                                                                                                                                                                                 | No                   |
| `canceled`           | `call`, `send` | It was canceled before its write started. `cause` is the reason given.                                                                                                                                                                                                                              | No                   |
| `deadline`           | `call`, `send` | A deadline elapsed before its write started. `deadline` says which: `queue` or `total` of a CALL, `write` of a SEND.                                                                                                                                                                                | No                   |
| `closed`             | `call`, `send` | The connection ended before its write started, or had ended. `cause` is that of the transport.                                                                                                                                                                                                      | No                   |
| `transport`          | `call`, `send` | The message cannot be encoded, the transport proved with a `NotTransmittedError` that its text did not leave, or another connection took its id. `cause` says why.                                                                                                                                  | No                   |
| `outcome-unknown`    | `call`, `send` | Its write had started, and nothing settled it. `reason` says what ended it: `canceled`, `closed` or `transport` (a write that failed without a proof), with a `cause`, `write-deadline`, `response-deadline` or `total-deadline`. Of a SEND: `canceled`, `closed`, `transport` or `write-deadline`. | Perhaps              |
| `invalid-response`   | `call`         | The reply is refused. `message` says why. `failure` is there when the response is an object that the validator refuses.                                                                                                                                                                             | Yes                  |
| `remote`             | `call`         | The peer answered with a CALLERROR: `code`, `description` and `details`. The code is any string.                                                                                                                                                                                                    | Yes                  |

The type `SendFailure` also has the reasons that only a CALL can have. "No" means that the transport was not handed the text, or proved that it did not leave. After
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

## Vendor extensions

A negotiation settles the OCPP version, as the subprotocol of a WebSocket
connection does (J16 §3.1.2, P4 §3.1.2), and nothing else. The extensions of an
offer, its vendor actions, DataTransfer and CustomData registrations, are what the
endpoint knows. The session never learns or negotiates which of them the peer
supports, and the two ends may hold different registries (implementation policy).

- A peer that does not know a vendor action answers its CALL with the CALLERROR
  `NotImplemented`, "Requested Action is not known by receiver", and one that knows it
  without supporting it with `NotSupported` (J16 Table 7, P4 §4.3). The call fails
  as `remote` with that code. This package answers the same way ([answers](#answers)).
- A peer that has no implementation for the `vendorId` of a DataTransfer gives a
  normal response, a success here, with the status `UnknownVendorId`, or
  `UnknownMessageId` for its `messageId`: OCPP 1.6 Edition 2 §4.3, and P2-201 and
  P2-21 P01.FR.05 to .06 and P02.FR.06 to .07, say that it "SHALL return" them (the
  first written `UnknownVendor` there). A session hands a DataTransfer it receives to
  its handler, which gives that status.
- No clause makes a peer act on a `customData` object: P4 chapter 9 defines only its
  `vendorId`.

Which extensions both ends support is an agreement between their parties, as OCPP
1.6 Edition 2 §4.3 says of the data of a DataTransfer. The application owns it: the
session neither checks nor records it.

## Specification divergences

An offer of OCPP 1.2 or 1.5 takes `specificationDivergences`, the level at which
its validator applies the
[specification divergence rules](validation.md#specification-divergences) to
the payloads its sessions send and receive: `"ignore"`, `"warn"` (the default) or
`"block"`. On any other version the option does not compile, and `defineOffer`
throws a `TypeError` when it is given anyway.

- At `"block"`, a payload that only a rule refuses is invalid, as any invalid
  payload: `call` and `submit` fail with `invalid-payload`, whose diagnostics
  name the rule in `rule`, and an incoming CALL gets a CALLERROR before any
  handler ([incoming messages](#incoming-messages)). An incoming CALLRESULT
  that breaks a rule settles the call as `invalid-response`, and a handler
  response that breaks one is replaced by `InternalError`.
- At `"warn"`, the payload is valid, and a session drops the warnings of the
  validator: it emits no event for them and returns none. Validate the payload
  with `createValidator` to read them.
- At `"ignore"`, the rules are not evaluated.

```ts
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
} from "@open-ocpp-stack/ocpp-ts";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v15";

const offer = defineOffer({
  version: "1.5",
  binding: "json",
  schemas,
  specificationDivergences: "block",
});
const connection = connectMemory(
  createStation({ offers: [offer] }),
  createCsms({ offers: [offer] }),
);
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;
// Never called: the station does not send what a rule refuses.
onCall(csms, "DataTransfer", () => ({ status: "Rejected" }));

// The schema accepts this vendorId, and a divergence rule refuses it.
const result = await call(station, "DataTransfer", { vendorId: "x".repeat(256) });
if (!result.ok && result.error.kind === "invalid-payload") {
  const [diagnostic] = result.error.failure.diagnostics;
  // PropertyConstraintViolation 1.5-data-transfer-request-vendor-id
  console.log(result.error.failure.code, diagnostic && "rule" in diagnostic && diagnostic.rule);
}
```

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
  elapses, or when the transport proves that its write did not leave. Another failure of the write
  keeps the place, as a cancellation does: the peer may have the CALL.

### Writes the transport refuses

A `Transport` may fail a write after it has sent all or part of the text. So a write that rejects,
or throws, ends its message as `outcome-unknown`, `transport`, with the error as `cause`: the peer
may have acted on it, a remote start for instance. Only a write that rejects or throws a
`NotTransmittedError`, exported by `/rpc`, ends it as `transport`, not handed over. A transport
throws one only when it knows that no part of the text left, such as on a connection already
closed. A session recognizes it with `instanceof`, so a transport that imports another installed
copy of the package throws one the session does not recognize: the message then ends as
`outcome-unknown`, the safe side. This holds for CALLs, SENDs and replies; a refused reply gives a `write-failure` event either
way. That a failed write leaves the outcome unknown is an implementation policy: no clause that we
found says what a refused write means. The memory link proves every write it refuses: it never
delivers part of one. Only a `reject` delivery leaves the outcome unknown.

The `intercept` of `createMemoryLink` (`/transports/memory`) returns one delivery per write:

- `deliver`: the frame arrives.
- `drop`: the frame is lost, and its write resolves.
- `delay`: the frame arrives `ms` milliseconds later, on the scheduler of the link.
- `duplicate`: the frame arrives, then `copies` more of it, at once or `ms` milliseconds later.
- `reject`: the frame arrives if `delivered` is `true`, then the write rejects with an `Error`,
  never a `NotTransmittedError`, whose `cause` is the given `cause`. The message ends as
  `outcome-unknown`, `transport`, whether or not the peer got it.

An `intercept` that throws, or returns a delivery the link does not know or cannot apply (a
`delay` or `duplicate` with `ms` on a link without a scheduler, `copies` that is not an integer
from 1, a `reject` whose `delivered` is not a boolean), refuses the write with a
`NotTransmittedError`, and nothing arrives.

A CALL whose handler on the peer awaits a CALL of its own can wait for this side, and this side
for the peer, when other CALLs are ahead. Their deadlines end it, or that of the
[handler](#limits).

### A client that is no endpoint

`acceptMemory(csms, link, { version, identity })`, of `/transports/memory`, opens the session of a
CSMS alone on `link.csms`, for a station that is not one of `createStation`, such as the client
that a simulator tests. `link.station` stays a raw `Transport`, on which that client writes and
reads text:

```ts
import { onCall } from "@open-ocpp-stack/ocpp-ts";
import { acceptMemory, createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import type { Endpoint, Offer, Transport } from "@open-ocpp-stack/ocpp-ts";

/** Serves OCPP 1.6 to a client of the caller, on the transport returned. */
export function serve(csms: Endpoint<"csms", readonly [Offer<"1.6">]>): Transport {
  const link = createMemoryLink();
  const accepted = acceptMemory(csms, link, { version: "1.6", identity: "CP001" });
  if (!accepted.ok) throw new Error(accepted.error.kind);
  onCall(accepted.value, "Heartbeat", () => ({ currentTime: new Date().toISOString() }));
  // The client writes '[2,"1","Heartbeat",{}]' on it, and reads the reply there.
  return link.station;
}
```

Nothing is negotiated: the caller names the version, as the subprotocol does over WebSocket, and the
`identity` of the station, which a listener reads from the URL. Both are required: give each station
its own identity, since the CSMS keys its message ids and its orphaned handlers on it. A
version that the CSMS does not offer gives `no-common-offer`. The ids, the events, the end and
its `initiator` are those of the CSMS session of `connectMemory`, and `compatibility` is that of
the CSMS side, given directly. Frames that the client wrote before are read then, in order. The
link is claimed: neither function opens another session on it. There is no such function for a
station session.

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

| Deadline     | Default | From                                                           | To                     | When it elapses                                                                                            |
| ------------ | ------- | -------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `queueMs`    | 60,000  | The submission                                                 | The start of the write | `deadline`, `queue`                                                                                        |
| `writeMs`    | 10,000  | The start of the write, or the submission of a SEND or a reply | Its end                | `outcome-unknown`, `write-deadline`. The place and the turn are kept.                                      |
| `responseMs` | 30,000  | The end of the write                                           | The reply              | `outcome-unknown`, `response-deadline`. The next CALL starts.                                              |
| `totalMs`    | none    | The submission                                                 | The reply              | `deadline`, `total`, or `outcome-unknown`, `total-deadline` once the write has started. The place is kept. |

- The `writeMs` of a SEND or of a reply runs from its submission, and not from the start of the
  write, to the end of the write: `deadline`, `write`, or `outcome-unknown`, `write-deadline` once
  the write has started. A SEND can have its own, and a reply has that of the endpoint. The other
  deadlines are of CALLs only.
- The default `queueMs` is twice the default `responseMs` (implementation policy). So a CALL
  submitted together with one that is never answered is still sent once the first one times out.
  One submitted behind two such CALLs ends by its queue deadline: raise `queueMs` to have it sent.
- With `responseMs: null`, only a reply or the end of the connection lets the next CALL start,
  even after a cancellation.
- A write that never ends keeps its turn. Its operation ends by its own deadline, and so does each
  text behind it. Over the `ws` adapters, the WebSocket transport terminates the connection
  once the write has been pending `writeTimeoutMs` ([limits](websocket.md#limits), [#219][i219]).
- An operation that ends while the scheduler sets one of its deadlines leaves none behind,
  except the response deadline of a canceled CALL. What the cancel function of a scheduler
  throws or rejects is ignored.
- The write of a CALL starts once its write deadline is set. A CALL that ends while the
  scheduler sets it is not written: it ends as one that waited, `canceled` or `closed`, and its
  id stays free. When the scheduler throws there, the CALL ends as `transport`, not handed over,
  and the next text starts. Until then, a reply to that CALL is `unmatched` (implementation
  policy). A SEND or a reply has its write deadline set when it is submitted: when the scheduler
  throws there, the submission throws and nothing is kept of it.

### Cancellation

`cancel(reason)` and the `signal` do the same. A CALL that waits ends as `canceled` and is never
written. Once its write has started it ends as `outcome-unknown`: the peer is not told, and may
still act. Either way it ends at once, and a CALL that has already ended does not change. A SEND
has its `signal` only, with the same two outcomes.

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
  three times the limits wait, or four with [raw frames](#raw-frames).
- A CALL or a SEND beyond them is refused at once, as `queue-full`, with a `queue-full`
  [event](#events). Nothing is kept of it.
- A response or a [call error](#call-errors) that is larger than `maxBytes` is answered
  `InternalError`, with a `handler-error` event.
- A reply beyond them is not sent: the peer gets none, and the session emits `queue-full`,
  then `write-failure`.
- The `bound` of a `queue-full` event is `bytes` when the text alone is larger than
  `maxBytes`, or would make those that wait larger, and `messages` otherwise.
- What a listener of outgoing `frame` events sends waits, and is bounded, until the text of the
  event has given its turn.
- What a scheduler sends while a CALL that would start at once sets its deadlines is counted
  as waiting: with a bound of 0, it is refused and the CALL is written. With room, a SEND or a
  reply is written before that CALL, like any of them ahead of the CALLs that wait.

#### Transport limits

The bounds above are limits of the session: they protect its memory, bounding what it holds
before the transport takes a text. A `queue-full` refuses a message ([#280][i280]) and leaves the
connection open. What the transport holds once it took a text is bounded by the transport, and
protects another resource: the socket. Over WebSocket ([limits](websocket.md#limits)),
`writeTimeoutMs` bounds a socket that tells when it wrote (the `ws` adapters), and
`maxBufferedBytes` one that takes the text at once and holds it unsent (WHATWG, Bun):

- a text that would take the socket beyond `maxBufferedBytes` is not handed over: its operation
  ends as `transport`, with a `NotTransmittedError`, never as `queue-full`;
- the endpoint emits a `limit` event with the `bound` `write`, and the connection ends: the
  operations pending end as `outcome-unknown`;
- a text the socket took is only taken: no event or result says it was sent.

The two kinds are configured apart (`limits` of the endpoint, `limits` of `connectWebSocket` and
`listenWebSocket`) and neither replaces the other ([#283][i283]).

### Message ids and late replies

The id of a CALL "MUST be different from all message IDs previously used by the same sender" for
CALLs "on any WebSocket connection using the same unique Charging Station identifier" (J16E §3.1,
which replaces J16 §4.1.4, and P4-201 §4.1.4). P4-21 §4.1.4 says so of CALLs and SENDs together. J16E
§3.7, a DRAFT, speaks of "the same 'connection URL'". The session applies the first scope to every
edition, and counts SENDs.

- An `ids` generator given to an endpoint must not repeat an id in that scope: the rule is its
  own, and the endpoint does not prove it. The default `ids` are random version 4 UUIDs, which
  make a repeat improbable, not impossible. `createSeededIds` of `/testing` is for tests only: two
  generators with one seed give the same ids.
- `"-1"` is reserved, in every edition: it is the id of the answers to a frame whose own id
  cannot be read (P4 §4.2.3, see [wire](ocpp-j-codec.md)), so a CALLERROR `"-1"` of the peer must
  never settle a CALL. A generator that gives `"-1"` is asked again, as for an id in use, and the
  same limit of 16 applies.
- An endpoint also remembers the last 256 ids it gave for each station identity, over successive
  and overlapping connections. It keeps the memories of the identities with a connection, and of
  the last 1,024 that disconnected. Beyond, it forgets the identity disconnected first: when that
  station connects again, nothing of its ids is remembered. A generator that gives one of the ids remembered, or one in use on the connection,
  is asked again, up to 16 times. An id repeated after 256 others is not caught: it is sent, and a
  late reply to the first message with it may settle the new CALL.
- A CSMS keys that memory, and its [orphaned handlers](#limits), on the identity as
  `identityCase` says, alike over WebSocket (`listenWebSocket`) and over memory (`connectMemory`):
  a 2.x identity in ASCII lowercase, as 2.0.1 and 2.1 make it case-insensitive (P2-201 §2.1.4,
  P2-21 §2.1.4), and any other version too by default, `"insensitive"`, so `CP1` and `cp1` share
  them; `"sensitive"` keeps the case of a 1.6 identity (implementation policy, see
  [a second connection of an identity](websocket.md#a-second-connection-of-an-identity)). A
  station keys them on the identity as given, over both transports. Events carry the identity as
  given on either side.
- That memory is one endpoint's. Endpoints in several processes or hosts that send for one station
  identity, one after the other or side by side, share none of it: only their generators keep the
  scope, so they must not repeat each other's ids either.
- The id enters that memory when its write starts. If another connection took it meanwhile, the
  text is not written, and the operation ends as `transport`.
- A reply settles only the CALL in flight with its id, on its connection. Any other CALLRESULT or
  CALLERROR gives a `late-response` event and settles nothing (implementation policy: no clause that
  we found settles it). An [invalid one](#invalid-responses) that is `late` is answered on 2.1.
- A reply is matched only against the exchanges of its connection: the last 256 CALLs written on
  it. The memory of ids above is shared by the connections of an identity, the exchanges are not
  (implementation policy): an id that another connection used does not make a reply on this one
  part of an exchange of this one. P4-21 §4.1.1 counts a CALL as responded to "per OCPP-J
  connection".
- Its `reply` is `late` for the first reply to a CALL of the connection that had ended without
  one, `duplicate` for a later one, and `unmatched` otherwise: an id that no CALL of the
  connection had, one that it forgot, or that of a CALL of another connection, earlier or
  overlapping, in flight or not. An `unmatched` reply has no `action`.

### End of the connection

A session ends with its connection. What it had not written ends as `closed`, and what it was
writing or awaiting the reply of as `outcome-unknown`, `closed`. Then the messages being handled
end: the [signal](#context) of each aborts, and its slot and its id are free. No timer stays, that
of a handler included. What the application sends later fails as `closed`, also from a listener of
such a signal, and what the transport still brings is ignored. Taking a handler or a listener
still works, without effect.

- A CALL submitted after the link has ended and before the transport says so can end as
  `outcome-unknown`: its write had started.
- A handler that ignores its signal goes on: nothing can stop it. What it or a middleware gives,
  throws or rejects afterwards is ignored: no text, no event, and no unhandled rejection.
- The [bounds](#limits) are for each session: the next connection of the same station counts
  none of the handlers of this one, in flight or [overdue](#limits), even while they run.
- A message whose treatment a listener interrupts by ending the connection, from its `frame`,
  `refused-frame`, `compatibility`, `invalid-payload`, `overload` or `handler-error` event, is
  given up: no handler starts, nothing answers it, and no other event tells it. The memory link
  tells its end later: a reply made meanwhile is a `write-failure`.
- A reply that settles a CALL still settles it when the write of the next CALL, which starts at
  once, ends the connection, but no event tells it: no `compatibility` report and no
  `invalid-response`.
- A reply that was handed over before the end, and not written yet, is a `write-failure`.
- To reconnect, open other sessions. Nothing is sent again, and a reply to a CALL of the connection
  before is a `late-response` that settles nothing.

## Incoming messages

| Message               | What the session does                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CALL                  | Runs its handler once it has passed steps 1 to 6 below, and answers with a CALLRESULT or a CALLERROR.                                                                                                                                      |
| SEND (2.1)            | Runs its handler once it has passed steps 2 to 6. Never answers.                                                                                                                                                                           |
| CALLRESULT            | Settles the CALL in flight with its id, as a success or as `invalid-response`. On 2.1, an [invalid one](#invalid-responses) may be answered.                                                                                               |
| CALLERROR             | Settles the CALL in flight with its id, as `remote`.                                                                                                                                                                                       |
| CALLRESULTERROR (2.1) | Emits `call-result-error` and does nothing else ([received CALLRESULTERROR](#received-callresulterror)).                                                                                                                                   |
| Signed CALL (2.x)     | Ignores it: no event and no answer, when it is valid and when only its extension or its payload is malformed: signed messages wait for [#54][i54] (M6). P4 §7.2 says that the receiver "SHALL extract the encapsulated normal message".    |
| Refused by the codec  | Emits `refused-frame`, settles the CALL in flight if it is a CALLRESULT or a CALLERROR with its id, and sends the answer that the codec reports as due. A CALLRESULTERROR is due only for the [first reply](#invalid-responses) to a CALL. |

A reply that matches no CALL in flight settles nothing: a
[`late-response` event](#message-ids-and-late-replies) says so.

The steps of a CALL, in order. The first that fails decides of the answer. A SEND that
fails one is dropped:

1. its id is not that of a CALL being handled ([duplicate ids](#duplicate-ids)): a copy of that
   CALL is ignored, and another CALL is refused;
2. the session may receive its action (`authorizeAction`, with the registries of the
   offer);
3. its payload is a JSON object. J16 §4.2.1 and §4.2.2, and P4 §4.1.5, allow `null` as well
   when there is no payload, and only recommend `{}`; the codec accepts it. That the session refuses
   it is the strict validation policy of the SDK, not a requirement of OCPP;
4. its payload is valid, or the rules of the offer make it so
   ([compatibility](#compatibility), never for a SEND);
5. it has a handler. When the endpoint has [middleware](#middleware), the handler is looked up
   in step 7 instead;
6. fewer messages than the [bound](#limits) are being handled, fewer handlers than
   `maxOverdue` are overdue, and fewer handlers than the bounds of the
   [orphaned handlers](#limits) outlived their connection;
7. its middleware and its handler end, without throwing, before the [deadline](#limits);
8. what they give is a [call error](#call-errors) that the edition admits, or a response that is
   an object and is valid as its receiver reads it. Either can be encoded, and is not larger
   than `maxBytes`.

A CALL whose payload is an array or a scalar takes the same steps, though the codec
refuses it: it is authorized first. The order is implementation policy.

The events of steps 3 and 4 come once step 6 has decided: the id and the place of a CALL are taken before
a listener runs, so another CALL that it has received changes nothing for the first one.

Handlers run at once, in the order of arrival, and not one after the other: several
can be running, up to the [bound](#limits). Each reply is written when its handler ends. A handler only gets a
payload that its public type admits: a CALL refused at steps 3 or 4 goes to the handler of
[`onInvalidCall`](#relaxed-validation) if there is one, whose request is `unknown`.

### Answers

| Cause                                                                                                       | 1.6                            | 2.0.1                          | 2.1                                             | Source                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text that is not JSON, or a CALL without a usable id                                                        | none                           | `RpcFrameworkError`, id `"-1"` | as 2.0.1                                        | P4 §4.2.3: "When also the MessageId cannot be read, the CALLERROR SHALL contain "-1" as MessageId". The code is that of P4 §4.3 for "MessageId could not be read". 1.6: implementation policy.                                                                                                                                                                                                |
| JSON that is not an array                                                                                   | none                           | `RpcFrameworkError`, id `"-1"` | as 2.0.1                                        | Implementation policy.                                                                                                                                                                                                                                                                                                                                                                        |
| CALLRESULT without a usable id                                                                              | none                           | none                           | CALLRESULTERROR `RpcFrameworkError`, id `"-1"`  | 2.0.1: P4-201 §4.2.3, "the system is allowed to drop the message"; FR.03 names requests only. 2.1: P2-21 FR.06, "SHALL respond with a RPC Framework: CALLRESULTERROR"; the id `"-1"` is an SDK interpretation, since P4-21 §4.2.3 defines it for a CALLERROR and §4.1.4 asks for the id of the CALLRESULT ([ADR 0005](decisions/0005-versioned-ocpp-j-codec.md)). 1.6: implementation policy. |
| CALL whose id is over 36 characters                                                                         | `FormationViolation`, that id  | `RpcFrameworkError`, that id   | as 2.0.1                                        | J16 and P4 §4.2.3 list "unique identifier too long" among the uses of a CALLERROR. The id can be read, so the answer carries it and the sender can correlate it. The code is implementation policy.                                                                                                                                                                                           |
| CALLRESULT whose id is over 36 characters                                                                   | none                           | none                           | CALLRESULTERROR `RpcFrameworkError`, that id    | As the row above for 1.6 and 2.0.1. 2.1: P2-21 FR.06, and P4-21 §4.1.4, "MUST be equal to that of the CALLRESULT message".                                                                                                                                                                                                                                                                    |
| Message type number that the edition does not define                                                        | none                           | none                           | none                                            | J16 §4.1.3: "When a server receives a message with a Message Type Number not in this list, it SHALL ignore the message payload". P4 §4.1.3 says so of "a system", and E201 §4.1 and E21 §4.1 add that the intention was to ignore the entire message. A type that is not an integer: implementation policy.                                                                                   |
| CALL with a wrong number of elements, or with a malformed action                                            | `FormationViolation`           | `RpcFrameworkError`            | `RpcFrameworkError`                             | 2.x: P2-201 and P2-21 FR.03, "SHALL respond with a RPC Framework: CALLERROR"; code by its description in P4 §4.3. 1.6: implementation policy.                                                                                                                                                                                                                                                 |
| Another CALL whose id is that of a CALL being handled, not a [copy](#duplicate-ids) of it                   | `GenericError`                 | `GenericError`                 | `GenericError`                                  | J16, P4-201 and P4-21 §4.2.3 list it among the uses of a CALLERROR, with no code and no modal verb. The code is implementation policy.                                                                                                                                                                                                                                                        |
| CALL of an unknown action                                                                                   | `NotImplemented`               | `NotImplemented`               | `NotImplemented`                                | J16 Table 7 and P4 §4.3: "Requested Action is not known by receiver". P4 §4.1.7: a message is valid only if its action is known, and otherwise "the server SHALL respond with a CALLERROR".                                                                                                                                                                                                   |
| CALL of a known action that the session may not receive                                                     | `NotSupported`                 | `NotSupported`                 | `NotSupported`                                  | Implementation policy, from "Requested Action is recognized but not supported by the receiver" (J16 Table 7, P4 §4.3).                                                                                                                                                                                                                                                                        |
| CALL whose payload is not an object                                                                         | `FormationViolation`           | `ProtocolError`                | `ProtocolError`                                 | J16 Table 7, "syntactically incorrect or not conform the PDU structure for Action". P4 §4.3, "not conform the PDU structure". `null`: implementation policy.                                                                                                                                                                                                                                  |
| CALL with an invalid payload                                                                                | code of the [validator][codes] | code of the [validator][codes] | code of the [validator][codes]                  | 2.x: P2-201 and P2-21 FR.03, "SHALL respond with a RPC Framework: CALLERROR". P4 §4.2.3 also says that "the system is allowed to drop the message": the session answers. 1.6: J16E §3.3, "the server SHALL use a Message Type: CallError" to report a failure to process the message.                                                                                                         |
| CALL of a known action that has no handler                                                                  | `NotSupported`                 | `NotSupported`                 | `NotSupported`                                  | "Requested Action is recognized but not supported by the receiver" (J16 Table 7, P4 §4.3). Another reading is possible: the note of P2-21 I07.FR.01 says "Or "NotImplemented" if the message has not been implemented". A vendor action counts as known once it is registered in the offer.                                                                                                   |
| A validator that throws on the payload of a CALL                                                            | `InternalError`                | `InternalError`                | `InternalError`                                 | Implementation policy.                                                                                                                                                                                                                                                                                                                                                                        |
| A handler that throws or rejects, or a response that is invalid, too large or cannot be encoded             | `InternalError`                | `InternalError`                | `InternalError`                                 | J16 Table 7 and P4 §4.3: "An internal error occurred and the receiver was not able to process the requested Action successfully". An invalid or too large response: implementation policy.                                                                                                                                                                                                    |
| CALL above the bound of the messages being handled, of the overdue or of the orphaned handlers              | `GenericError`                 | `GenericError`                 | `GenericError`                                  | Implementation policy: [limits](#limits).                                                                                                                                                                                                                                                                                                                                                     |
| CALL whose handler returns a call error                                                                     | its code                       | its code                       | its code                                        | The application. A code that the edition does not have, or a content that cannot be encoded or is too large, gives `InternalError`: implementation policy ([call errors](#call-errors)).                                                                                                                                                                                                      |
| Middleware that throws or rejects, or that gives an outcome that is invalid, too large or cannot be encoded | `InternalError`                | `InternalError`                | `InternalError`                                 | As a handler.                                                                                                                                                                                                                                                                                                                                                                                 |
| CALL that is not handled before its deadline                                                                | `InternalError`                | `InternalError`                | `InternalError`                                 | Implementation policy: [limits](#limits).                                                                                                                                                                                                                                                                                                                                                     |
| CALLRESULT that is the first reply to a CALL, with a wrong number of elements                               | none                           | none                           | CALLRESULTERROR `RpcFrameworkError`             | 2.1: P2-21 FR.06, "SHALL respond with a RPC Framework: CALLRESULTERROR"; code by its description in P4-21 §4.3. 1.6 and 2.0.1 define no CALLRESULTERROR: implementation policy.                                                                                                                                                                                                               |
| CALLRESULT that is the first reply to a CALL, whose payload is an array or a scalar                         | none                           | none                           | CALLRESULTERROR `ProtocolError`                 | As above.                                                                                                                                                                                                                                                                                                                                                                                     |
| CALLRESULT that is the first reply to a CALL, whose payload is `null`                                       | none                           | none                           | CALLRESULTERROR `ProtocolError`                 | 2.1: P2-21 FR.06, as above. That `null` is refused, and its code: implementation policy.                                                                                                                                                                                                                                                                                                      |
| CALLRESULT that is the first reply to a CALL, whose payload is refused by the validator                     | none                           | none                           | CALLRESULTERROR, code of the [validator][codes] | 2.1: P2-21 FR.06, when the response is invalid "according to the JSON schemas". P4-21 §4.2.5 and P2-21 I08 show `FormatViolation` as an example. 1.6 and 2.0.1: implementation policy.                                                                                                                                                                                                        |
| A validator that throws on a CALLRESULT that is the first reply to a CALL                                   | none                           | none                           | CALLRESULTERROR `InternalError`                 | Implementation policy.                                                                                                                                                                                                                                                                                                                                                                        |
| CALLRESULT that is duplicate or unmatched                                                                   | none                           | none                           | none                                            | Implementation policy: P4-21 §4.2.3, "the system is allowed to drop the message" ([invalid responses](#invalid-responses)).                                                                                                                                                                                                                                                                   |
| SEND, whatever is wrong with it                                                                             | not applicable                 | not applicable                 | none                                            | P4-21 §4.2.4: "The receiver SHALL NOT respond to a SEND message with a CALLRESULT or CALLERROR message". P2-21 FR.07: "CSMS SHALL NOT respond with a message".                                                                                                                                                                                                                                |
| CALLERROR or CALLRESULTERROR, refused or not                                                                | none                           | none                           | none                                            | Implementation policy: an error is never answered with an error.                                                                                                                                                                                                                                                                                                                              |

- An answer is a CALLERROR unless the table says otherwise. Its description is empty
  and its details are `{}`, except those of a call error: nothing of the failure, of the
  payload or of the exception travels.
- A 5-element CALL is an ordinary refusal when its id or its action is malformed, when
  its action does not end with `-Signed`, and on 1.6, which defines no signed message.
- [Decoder decisions](ocpp-j-codec.md#decoder-decisions) lists what the codec reports
  as due for each refusal.
- [Upstream simulator regressions (#112)](ocpp-j-codec.md#upstream-simulator-regressions-112)
  compares these answers with the OCPP CP Simulator's, with the pinned text and a
  proposed verdict for each case. The answer to a CALLRESULT whose id cannot be read
  was decided there by the owner (#112): the table above ships it.

### No reply loop

A session never answers a CALLERROR, a CALLRESULTERROR or a SEND, refused or not. All
that it answers is a CALL, the first reply to one of its CALLs when it is an
[invalid CALLRESULT](#invalid-responses), or a text whose kind or whose id cannot be read,
and always with one message. So two sessions never answer each other's errors for ever.

### Invalid responses

On 2.1, an invalid CALLRESULT is answered with one CALLRESULTERROR when it is the first reply
to a CALL that its connection remembers. [ADR 0013](decisions/0013-send-and-callresulterror.md)
records why.

| The CALLRESULT is for                                          | Events                                                  | Answer          |
| -------------------------------------------------------------- | ------------------------------------------------------- | --------------- |
| The CALL in flight                                             | `invalid-response`, then the outgoing `frame` of type 5 | CALLRESULTERROR |
| A CALL that has no reply yet, as a `late` one                  | `late-response`, then the outgoing `frame` of type 5    | CALLRESULTERROR |
| A CALL that had its reply (`duplicate`), or none (`unmatched`) | `late-response`                                         | none            |

- P2-21 FR.06 says "SHALL respond with a RPC Framework: CALLRESULTERROR", with no condition on
  the CALL. P4-21 §4.1 says "can respond", and §4.2.3 that "the system is allowed to drop the
  message". The last row is implementation policy, under that clause. P2-21 §2.1.2 gives
  requirements precedence over narrative text, without saying whether that covers Part 4.
- A late CALLRESULT is a reply to a CALL of its own connection, so of its version. It is checked
  with the [rules of the offer](#compatibility), as the first reply would have been. One for a
  CALL of another connection is `unmatched`, and not answered, even when the codec refuses it.
- So at most one CALLRESULTERROR is sent for a CALL, on its connection, while the CALL is
  remembered, whatever the peer does.
- A CALLRESULT whose id cannot be read reaches no CALL: it settles none and gets its own
  CALLRESULTERROR `"-1"`, one per text, as in [answers](#answers). The session never answers
  an error frame that the peer sends back, so this cannot loop either.
- A CALL that waits may be written before the CALLRESULTERROR, since the settled CALL frees its
  place first.
- A valid response that the application fails to process is refused with
  [`callResultError`](#refusing-a-valid-response).

### Refusing a valid response

On 2.1, `callResultError(session, messageId, code, description?, details?)` answers with a
CALLRESULTERROR a CALLRESULT that is valid but that the application cannot process. P2-21 I08
is such a case: a station that "fails to parse tariff (for whatever reason)" of an
AuthorizeResponse "will respond with an RPC Framework CALLRESULTERROR(FormatViolation or
InternalError)". The id comes from `submit`:

```ts
import { callResultError, submit } from "@open-ocpp-stack/ocpp-ts";
import type { Session } from "@open-ocpp-stack/ocpp-ts";

/**
 * Authorizes `idToken` from a station, and refuses a tariff that it cannot apply,
 * which then allows no charging (P2-21 I08).
 */
export async function authorize(
  session: Session<"2.1", "json", "station">,
  idToken: string,
  canApply: (tariff: object) => boolean,
): Promise<boolean> {
  const operation = submit(session, "Authorize", { idToken: { idToken, type: "ISO14443" } });
  const outcome = await operation.outcome;
  if (!outcome.ok) return false;
  const { idTokenInfo, tariff } = outcome.value;
  if (tariff && !canApply(tariff)) {
    await callResultError(session, operation.messageId, "FormatViolation", "Tariff not supported");
    return false;
  }
  return idTokenInfo.status === "Accepted";
}
```

- It takes a 2.1 session over JSON, of either role, and a code of the RPC Framework Error Codes
  table of 2.1 (P4-21 §4.2.3: the code "MUST contain a string from" it). Other sessions and
  codes do not compile.
- It resolves to the receipt of [`send`](#functions) with `replaced`,
  `{ messageId, taken: true, replaced }`: the transport took the text, and nothing is known
  of the peer. The CALL keeps its outcome.
- The id must be that of a CALL of this session whose CALLRESULT gave the caller its value, among
  the last 256 such CALLs of the connection not yet refused. The limit counts the CALLs settled
  with a value, not the CALLs written: a CALL still awaiting its reply, or one that got a
  CALLERROR, takes no place, and one refused frees its place (implementation policy). Anything
  else is `not-correlated`: an id that the session never sent, that of
  another connection, a CALL still awaiting its reply, or one that got a CALLERROR, an invalid
  CALLRESULT (already answered) or a late one. Once by CALL, even when the first write failed
  (implementation policy).
- Another edition, at runtime, is `unsupported-version`, and nothing is written.
- It is written as a reply: in the lane, bounds and write deadline of the replies. Its other
  failures are those of a SEND: `closed`, `queue-full`, `deadline`, `canceled`, `transport` and
  `outcome-unknown`.
- An error that the codec refuses (a description over 255 characters, a code of no table at
  runtime, details that are not an object) or larger than `maxBytes` is written as
  `InternalError`, empty, as the [call error](#call-errors) of a handler is. The receipt, a
  `CallResultErrorReceipt`, tells it with `replaced: true`.
- It rejects as `send` does, on a session that no negotiation gave.

### Received CALLRESULTERROR

The session emits `call-result-error` after the incoming `frame`, and does nothing else: no
answer, nothing for the handler that gave the response, and nothing settles, even a CALL in
flight with the same id (implementation policy: no clause that we found settles it). Each copy
is told.

- `action` is that of the CALLRESULT when its id is among the last 256 that the session
  remembers, and absent otherwise. A CALLRESULT is remembered from the start of its write, even if
  the transport then rejects it, by its session only, and apart from the ids of CALLs: one
  received on another connection has no `action`.
- The event has neither the description nor the details: they are content of the peer, which
  only the [capture](#captured-content) of the offer gets. Its `code` is the one the peer sent
  when it is in the RPC Framework Error Codes of 2.1 (`rpcErrorCodes["2.1"]`, P4-21 §4.3
  Table 9; the sender's code "MUST contain a string from" the table, P4-21 §4.2.3), so that the
  application can tell why its response was refused, and `non-standard` otherwise: any other
  string, a spelling of 1.6 or an empty one. The capture gets the code as sent, unchecked and
  bounded only by the size of the frame. The type of `code` is that union, no longer `string`.
- One that the codec refuses is a `refused-frame` and no more.

### Over-long descriptions

P4 Table 7 gives the description of an error the type `string[255]`. On 2.0.1 and 2.1 a
CALLERROR with a longer one is refused: the session emits `refused-frame`, and the
CALL in flight with its id settles as `invalid-response`, without the code of the peer.
1.6 sets no limit: such a CALLERROR is `remote`.

The rule `accept-long-error-description` of a [profile](#compatibility) accepts it, in
answer to the CALLs of its action, on 2.0.1 and 2.1. It is for a CALLERROR with the id of
the CALL in flight, whose length is its only defect. Then `refused-frame` is still emitted.
In `apply` the CALL settles as `remote`, with the full description, code and details, and
without `invalid-response`. In `audit` nothing changes but the `compatibility` event. A
CALLERROR with another defect, or that is late, duplicate or unmatched, is as without the
rule. The first rule for the action applies, and the others are `skipped`. No rule concerns a
CALLRESULTERROR.

### Duplicate ids

[ADR 0021](decisions/0021-duplicated-calls.md) records why. All three editions let a retried
message keep its id (J16E §3.1, P4 §4.1.4), and list an id "being handled already" among the
uses of a CALLERROR (§4.2.3). What follows is implementation policy.

| A CALL whose id is                                             | What the session does                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| that of a CALL being handled, with the same action and payload | Ignores it, with a `duplicate-call` event. The reply to the first answers both. |
| that of a CALL being handled, with another action or payload   | Answers `GenericError`. No second handler runs.                                 |
| that of a CALL whose handler has ended                         | Handles it again: the handler may run twice.                                    |
| that of a CALL of another session                              | Handles it: sessions share nothing here.                                        |

- The payloads are compared as they arrived, as JSON values: the order of the properties of an
  object does not count, nor does what a handler or a compatibility rule changed.
- If the codec refuses the number of elements or the action of the second CALL, it gets the code
  of the codec instead: `FormationViolation` on 1.6, `RpcFrameworkError` on 2.0.1 and 2.1. One
  whose payload is no JSON object is never a copy.
- The id is free again just before the reply to the first CALL is handed to the transport, or at
  its [deadline](#limits). A copy that comes while that reply is queued or being written is handled
  again, and has a reply of its own. No reply is kept to be sent again. A peer that retries after the reply
  was lost has its CALL handled again: a handler that must not act twice has to recognize it,
  by what the payload identifies (a transaction, a sequence number) or by the `messageId` of its
  context.
- The CALLERROR of another CALL with the id carries the id of the first one, whose sender sees
  its call settle with `GenericError` while the handler still runs. The CALLRESULT that follows is
  a `duplicate`.
- A SEND takes no id. Over SOAP, each request has its own HTTP exchange, which owes its own
  answer: a `MessageID` in progress is refused with a Fault ([SOAP](soap.md)), and none is ignored.

## Handlers

A handler gets the payload and a context. The handler of a CALL returns a response or a
call error, or a promise of one. What the handler of a SEND returns is dropped.

### Context

The context is frozen. The object is the same for all the middleware and the handler of
one message.

- `session`: the session that received the message. The handler can call back on it.
- `messageId` and `action`.
- `failure`: only on a CALL that the handler of the [invalid ones](#relaxed-validation) gets, for
  its middleware and that handler. A handler of `onCall` or `onSend` never sees it.
- `connection`: `{ identity }`, the station of the connection, on both sides of it. It
  is frozen, and one object for all the messages of a connection. Its `identity` is what
  the transport gives: the memory transport authenticates nothing.
- `signal`: an `AbortSignal`. It aborts at the [deadline](#limits), with a
  `TimeoutError`, and at the [end of the connection](#end-of-the-connection), with the
  cause that the transport gives, or an `AbortError` when it gives none. It does not
  abort when the handler ends before. What a listener of
  `abort` throws does not reach the session: it is an uncaught exception of the runtime,
  which can end the process.
- `receivedAt`: the time of the message, in ISO 8601 and UTC, by the same rule as the
  `at` of an [event](#events). It is read once the message is admitted.
- `afterReply(task)`: runs `task` [after the reply](#after-the-reply).

### Call errors

`callError(code, description?, details?)` gives a call error. The handler that returns
it has the CALL answered with a CALLERROR of that code, description and details. The
description is empty and the details are `{}` by default.

- The codes are those of the edition: `FormationViolation` and
  `OccurenceConstraintViolation` exist on 1.6 only, for example. A code of another
  edition does not compile in the handler of a session that returns `callError(…)`.
  Where the response has no required property, as that of StatusNotification, a
  call error of another edition that comes from a variable or a function may compile
  beside `{}`, and is answered `InternalError`.
- `callError` never throws. What it carries is read and checked when the CALL is
  answered. A code of another edition, a description of more than 255 characters on
  2.0.1 and 2.1 (P4 Table 7), details that are not a JSON object, or a text larger than
  [`maxBytes`](#bounds) give `InternalError` and a `handler-error` event.
- An object with the fields of a call error is not one, nor is a copy or a proxy of one.
  It is checked as a response, even where it compiles: `structuredClone` and
  `Object.assign` keep the type of what they copy. A copy for an empty response gives
  `InternalError` and a `handler-error` event.
- A call error that is thrown is an exception like any other: the peer gets
  `InternalError`.
- Nothing of an exception travels: not its message, not its cause. Only what
  `callError` is given does, so give it nothing that the peer must not read.

### After the reply

A `call` or a `send` made in a handler goes on the wire before the reply of that handler, which
does not exist yet. A handler that awaits it even answers after its result. To send something
that must come after the reply, give it to `afterReply`:

```ts
import { call, onCall } from "@open-ocpp-stack/ocpp-ts";
import type { Session } from "@open-ocpp-stack/ocpp-ts";

type Station = Session<"1.6", "json", "station">;

/** Answers a remote start, then reports the connector. */
export function takeRemoteStarts(station: Station, canStart: (idTag: string) => boolean) {
  return onCall(station, "RemoteStartTransaction", ({ idTag, connectorId = 1 }, { afterReply }) => {
    if (!canStart(idTag)) return { status: "Rejected" };
    afterReply(async (reply) => {
      // The CSMS was told of an error, or perhaps of nothing: it expects no transaction.
      if (reply.kind !== "result") return;
      const status = { connectorId, errorCode: "NoError", status: "Preparing" } as const;
      await call(station, "StatusNotification", status);
    });
    return { status: "Accepted" };
  });
}
```

- A task runs once the reply has been handed over to the transport: what it sends is queued
  behind it. On OCPP-S the reply and the next request are two HTTP exchanges, so the peer may
  still read them in the other order.
- Each task runs once, whatever happens, with what became of the reply:

  | `kind`     | Meaning                                                                                                                                                                            |
  | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `result`   | A CALLRESULT was handed over.                                                                                                                                                      |
  | `error`    | A CALLERROR was, with its `code`: that of the handler or of a middleware, or `InternalError` for a response that the session refuses, an exception or the [deadline](#limits).     |
  | `none`     | The message is a SEND, which has no reply. Its handler has ended, or passed its deadline.                                                                                          |
  | `withheld` | The handler or a middleware gave [`noReply`](#relaxed-validation): nothing was written, by design.                                                                                 |
  | `failed`   | No reply is known to have left: the connection ended, or the write failed, which a `write-failure` event tells. As with that event, the peer may have it when a write had started. |

- Tasks start in the order they were given, and none waits for the one before. A task given once
  the reply has left, by a handler that goes on, starts soon after, with the same outcome.
- They are outside the [limits](#limits) and the deadline of the handlers, and the signal of the
  context does not tell their end.
- A task that throws or rejects gives a `handler-error` event with the reason `after-reply`, and
  stops no other one.
- A middleware has the same `afterReply`.

### Several handlers at once

`onCalls(session, handlers)` takes a map of CALL actions to handlers. It registers them
all or none. The map is read once, before anything is registered, and only its own
enumerable string keys count. The function that it returns removes these handlers, and
none that was registered since. It throws a `TypeError` when the session was not
negotiated, the map is not a plain object, a handler is not a function or the peer may
not send an action, and an `Error` when an action already has a handler. An instance of
a class compiles and is refused: its methods are not its own keys.

There is one handler per action, and no way to add one for several sessions: register on
each session.

A map written on its own, away from `onCalls`, takes `satisfies CallHandlers<S>`: its
requests are inferred, and its responses keep their literal types.

```ts
import type { CallHandlers, Session } from "@open-ocpp-stack/ocpp-ts/rpc";

export const handlers = {
  Reset: ({ type }) => ({ status: type === "Hard" ? "Accepted" : "Rejected" }),
} satisfies CallHandlers<Session<"1.6", "json", "station">>;
```

### Limits

`createStation` and `createCsms` take
`handlers: { maxInFlight, maxOverdue, maxOrphanedPerIdentity, maxOrphaned, deadlineMs }`.
They bound the messages that the endpoint handles, middleware included. The defaults are
implementation policy.

- `maxInFlight`: the CALLs and the SENDs handled at a time, together, in each session.
  An integer of at least 1, 16 by default.
- `maxOverdue`: the handlers past their deadline that have not ended yet, in each session.
  An integer of at least 1, 64 by default.
- `maxOrphanedPerIdentity`: the handlers that have not ended yet, of one station identity:
  those that outlived their connection, and those still running in its other open
  sessions. An integer of at least 1, 64 by default.
- `maxOrphaned`: the handlers that outlived their connection and have not ended yet, over
  all the connections of the endpoint. An integer of at least 1, 4,096 by default.
- `deadlineMs`: the milliseconds to handle a message, more than 0, 30,000 by default.
  `null` or `Infinity` is no deadline.

The four bounds need a finite value: `Infinity` is refused for each, and none can be
turned off.

A value out of these ranges is a `TypeError` at the creation of the endpoint.

**Above the bound.** The CALL is answered `GenericError` and the SEND is dropped.
Neither the handler nor the middleware runs, and the session emits `overload` with the
`bound` `in-flight`. No clause
gives a code to this case. The code is implementation policy: `GenericError` is for "Any
other error not covered by the previous ones" (J16 §4.2.3 Table 7), or "Any other error
not covered by the more specific error codes in this table" (P4-201 and P4-21 §4.3).
`InternalError` says that "An internal error occurred", and none did. Dropping the SEND is
implementation policy too. The peer cannot
tell this answer from that to a [duplicate id](#duplicate-ids). The bound comes after
the checks of the message: a message that they refuse takes no slot and keeps its own
code.

**At the deadline.** It runs from the admission of the message, on the scheduler of the
endpoint, and it covers the middleware and the handler together. When it expires:

1. the slot and the id are free;
2. the signal aborts;
3. the session emits `handler-error` with the reason `deadline`;
4. the CALL is answered `InternalError`. A SEND is not answered.

What the handler or the middleware gives later is ignored: no answer, no event, and no
unhandled rejection.

The default is also that of the [response deadline](#deadlines) of the peer. With both
defaults, the `InternalError` may reach a caller that has already given up, as a
`late-response`. To have it answered in time, set a `deadlineMs` shorter than the
deadline of the callers.

The slot is free while the handler may still run. If it stayed taken, 16 handlers that
never end would have the session refuse everything for good. JavaScript cannot stop a
handler that ignores its signal: it is overdue until its promise settles.

**Overdue handlers.** While at least `maxOverdue` handlers are overdue, a new CALL is
answered `GenericError` and a new SEND is dropped, as above the bound, and the session
emits `overload` with the `bound` `overdue`. Messages are handled again once fewer than
`maxOverdue` are overdue. The messages admitted before may still pass their deadline: up to
`maxOverdue + maxInFlight - 1` handlers can be overdue, 79 with the defaults, and as many run
at most in a session, overdue or not. Without this second bound, handlers that never end
would pile up, 16 more for each deadline with the defaults, about 1,920 an hour. It bounds what each session keeps; it
does not stop the handlers. A handler that starts long work should stop it when its
signal aborts.

With `deadlineMs: null`, a handler that never ends keeps its slot and its id until its
connection ends.
Once as many as `maxInFlight` do so, the session refuses every other message that it
would handle.

**Handlers that outlive their connection.** When a connection ends, the handlers that
have not ended, overdue or not, are orphaned: their signal aborts, and what they give is
ignored, but JavaScript cannot stop them. The endpoint keeps counting them, by station
identity and in all, until each one ends. A CSMS counts an identity under the key of its
[message ids](#message-ids-and-late-replies), which folds its case by default, a station
under the identity as given. The count of an identity also holds the handlers
still running in its open sessions. While at least `maxOrphanedPerIdentity` are left of an
identity, not counting those of the session that receives the message, that session
answers a new CALL `GenericError` and drops a new SEND, as above the bound, and emits
`overload` with the `bound` `orphaned-per-identity`. While at least `maxOrphaned` are left of the endpoint, every
session of the endpoint does the same, with the `bound` `orphaned`. A handler that ends
frees its place at once. The connection itself is not refused, and other identities are
not affected by the bound of one identity; the bound of the endpoint is shared by all of
them. Handlers that never end keep their place for good: the
identity, or the endpoint, refuses what it would handle until it is created again.

Without these bounds, a station that reconnects in a loop would start each session with
fresh per-session bounds, and add up to 79 handlers that never end each time. A single
session reaches the bound of its identity only by handlers that outlived its connections
before, and the handlers running when a connection ends are all counted, even past a
bound. The default per identity is that of
`maxOverdue`: an identity keeps at most as many orphaned handlers as one of its sessions
may keep overdue. The default of the endpoint is 64 times that. Both are implementation
policy.

**Not hard limits.** The bounds are checked when a message is admitted. A session runs at
most `maxInFlight + maxOverdue - 1` handlers, 79 with the defaults, and its own bounds hold
them, so they are not counted against its identity when it admits.

The bound of an identity counts every other handler of that identity as soon as it starts,
whatever session runs it: its sessions open at once share it. The count of an identity
reaches at most `maxOrphanedPerIdentity - 1 + maxInFlight + maxOverdue - 1`, 142 with the
defaults, however many sessions it opens: one below the bound (63), plus the 79 of the
session that admits last. One identity alone cannot reach the bound of the endpoint, as
long as `maxOrphaned` is above that cap.

The bound of the endpoint counts a handler only when its connection ends. Sessions open at
the same time all admit while its count is below it, and each adds what it runs when it
ends, past the bound too: the count can reach `maxOrphaned - 1 + 79 × S`, where S is the
number of all its sessions open at once. The endpoint does not
bound S: the host accepts the connections. With the cap of 142 per identity, the default of
the endpoint holds 28 identities at their worst, not 64.

**A trade-off, not a protection.** Once the bound of the endpoint is reached, every
session of the endpoint refuses what it would handle, those of healthy stations
included, and for good if the orphaned handlers ignore their signal and never end. The
bounds keep handlers that never end from piling up without limit across reconnections;
they do not protect the endpoint against resource exhaustion. One identity cannot take the
bound of the endpoint alone, but a few dozen can: 29 identities at their worst reach it with
the defaults. Both answers, `GenericError` for a CALL and a dropped SEND,
are implementation policy, as above the bound.

**A faulty scheduler.** When it throws instead of taking the deadline, the handler does
not run: the session emits `receive-error` and answers the CALL `InternalError`, which is a
`write-failure` when the scheduler does not take the deadline of that write either. A
deadline that it cannot cancel, or that it runs twice, changes nothing.

## Middleware

`createStation` and `createCsms` take `middleware`, a list of functions. The list is
copied when the endpoint is created, and no function can be added later. All the
sessions of the endpoint run them, the first one outermost, around the handler of each
received CALL and SEND.

A middleware gets the [context](#context) of the message and `next`, and returns a
promise of an outcome:

| Outcome                         | Meaning                                        |
| ------------------------------- | ---------------------------------------------- |
| `{ kind: "response", payload }` | The CALL is answered with this payload.        |
| A call error of `callError`     | The CALL is answered with this error.          |
| `{ kind: "none" }`              | What `next` gives for a SEND that was handled. |

### Placement

Middleware runs after the authorization and the validation of the message (or once the handler of
the [invalid CALLs](#relaxed-validation) takes it) and after the bound, and around the lookup of the handler. So:

- a message that is refused before step 7 never reaches it;
- an action that the session may receive and that has no handler does reach it. The
  innermost step then gives the call error `NotSupported`, and middleware can answer
  before it;
- the handler is the one registered when the innermost step runs.

The placement is implementation policy.

### `next`

`next()` runs what is inside: the next middleware, or the handler. It takes no argument.

- A middleware that does not call it answers alone: the handler does not run.
- It never rejects. What throws inside gives a call error `InternalError`, and one
  `handler-error` event.
- It runs once. Called again, or after its middleware has ended, it throws a `TypeError`
  at once. Called in a `then` that the middleware put on the promise it returns, it can
  still run the handler: the answer waits for it, and stays that of the middleware.
- A middleware ends only once what it called has ended too. One that does not await
  `next()` can therefore neither answer before the handler has ended nor free its slot.
- After the deadline it runs nothing, and gives a call error `InternalError`.

### Outcomes

The outcome of each step is checked before the one outside sees it. For a CALL, it must
be a call error of the edition that can be encoded, or a response that is valid for the
action, and not be larger than `maxBytes`. Anything else becomes a call error `InternalError`, with a `handler-error` event.
What `next()` gives is the payload as its receiver reads it, deeply frozen. A middleware
that returns it as it is has it accepted without a second check. One that returns
another outcome has it checked: an outcome kept from another message too.

Middleware may turn the `InternalError` of a handler into another outcome. The event of
the failure was already emitted.

On a SEND nothing is answered, whatever the outcome. `next()` gives a call error when the
SEND has no handler or its handler throws. A middleware that does not call `next` drops
the SEND.

### What middleware cannot do

- Read or change the payload of the request: it is not in the context.
- Change the action, the id or the session: the context is frozen, and `next` takes no
  argument.
- Bypass the authorization, the validation of the request or of the response, the bound
  or the deadline.
- Answer twice, or answer a SEND.

### Example: refuse a station before boot acceptance

This middleware of a CSMS answers `SecurityError` to a station that it has not accepted.
Put it first in the list. It is a policy that illustrates what middleware can do, not an
implementation of OCPP provisioning: the refusal before acceptance is not universal, and
the boot state of a station stays with the application. The editions exempt some messages,
listed below, and the example only covers the triggered messages, through its `triggered`
parameter.

```ts
import { callError } from "@open-ocpp-stack/ocpp-ts";
import type { HandlerContext, Middleware } from "@open-ocpp-stack/ocpp-ts";

/**
 * Outermost middleware of a CSMS: answers SecurityError to what a station sends
 * while its last BootNotification, aborted ones aside, is not answered Accepted.
 *
 * @param triggered Whether the CSMS asked for this message, which a station may
 * then send while Pending.
 */
export function refuseBeforeBoot(
  triggered: (context: HandlerContext) => boolean = () => false,
): Middleware {
  const statuses = new Map<string, unknown>();
  return async (context, next) => {
    const { action, connection } = context;
    if (action === "BootNotification") {
      const outcome = await next();
      // The station may have booted on a new connection since.
      if (context.signal.aborted) return outcome;
      const status = outcome.kind === "response" ? outcome.payload["status"] : undefined;
      statuses.set(connection.identity, status);
      return outcome;
    }
    const status = statuses.get(connection.identity);
    if (status === "Accepted") return next();
    if (status === "Pending" && triggered(context)) return next();
    return callError("SecurityError");
  };
}
```

What the editions ask of the CSMS, read for each:

- 1.6: J16E §3.10 adds §5.6. To the CALL messages "(other then BootNotification)"
  received before the Charge Point is accepted, the Central System "is RECOMMENDED to
  respond" with `SecurityError`. It exempts no message, yet Core 1.6 §4.2 lets a Pending
  Charge Point send the request messages that a TriggerMessage.req instructed it to send
  ("SHALL NOT ... unless"). The RECOMMENDED leaves room for them, and the example takes
  them through `triggered`, as on 2.x.
- 2.0.1 and 2.1, in the same words: once the CSMS rejected the BootNotificationRequest,
  it "SHALL respond" `SecurityError` to a message other than BootNotificationRequest
  (P2-201 and P2-21 FR.04 and B03.FR.07). B03.FR.03 says that it "SHALL NOT initiate any
  messages", so it triggers none meanwhile.
- 2.0.1 and 2.1, in the same words: while the status is Pending, it "SHALL respond"
  `SecurityError` to a CALL that is not a BootNotificationRequest (P2-201 and P2-21
  B02.FR.09, and B01.FR.10 for a status that is not Accepted). The messages triggered by
  TriggerMessageRequest, GetBaseReportRequest or GetReportRequest are exempted.
  `triggered` tells them: the application knows what it asked for.

What is the policy of this example, which no clause settles: on 2.0.1 and 2.1, the same
answer before any BootNotification and after one whose handler failed. On every edition,
an acceptance that outlives its connection, or a later BootNotification that is aborted.
On 2.1, a SEND before acceptance is dropped:
P2-21 FR.07 says "CSMS SHALL NOT respond with a message".

Its limits:

- It must be outermost: a middleware outside it could change the status that it
  recorded.
- It is for a CSMS. B03.FR.08 asks a 2.x station for the same code, and the example does
  not do it.
- A message that is refused before step 7 keeps its code: an invalid payload, an unknown
  action, a duplicate id or the bound. FR.03 and FR.04 of 2.x can both apply to an
  invalid payload, and no clause read here orders them: implementation policy.
- The `Map` of statuses grows with each identity that sends a message called
  BootNotification, and is never emptied. An application bounds or persists it.
- A BootNotification whose handler threw or gave an invalid response, or that is rejected,
  cancels an earlier acceptance. One that is aborted, at its deadline or by the end of its
  connection, changes nothing: the status stays what it was, even if its handler answers
  later. The station may have been accepted on a new connection since.
- The status is recorded before the response is written: a write that fails leaves the
  station accepted here.

## Relaxed validation

A session refuses an invalid payload in both directions, and no option of an offer or an endpoint
changes it. A simulator or a test peer needs more, to be driven by a product that is wrong, or to be
wrong itself. These functions relax one session, one message at a time
([ADR 0023](decisions/0023-relaxed-validation-and-raw-frames.md)). A charging station
or a CSMS needs none, so they have an entry point apart, `/rpc/testing`, which shares the engine of
`/rpc`. Its name tells what they are for, not how stable they are: a simulator that ships may depend on
it as on any other entry point.

- `onInvalidCall(session, handler)` gives the handler the CALLs whose payload steps 3 and 4 refuse,
  whatever their action: the ones that `onCall` never sees.
- `submitUnchecked(session, action, request, options?)` sends a CALL whose payload the validator
  refuses. The operation is that of `submit`, with `failure`, why the payload is invalid.
- `uncheckedResponse(payload)` and `uncheckedCallError(code, description?, details?)` give a reply
  that a handler returns, or a middleware, to have it sent whether it is valid or not.
- `noReply()` leaves the CALL unanswered, for a station that stays silent or answers with
  [`sendRaw`](#raw-frames) (#482).

```ts
import { createCsms, createStation, defineOffer, onCall } from "@open-ocpp-stack/ocpp-ts";
import { onInvalidCall, submitUnchecked } from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import { connectMemory } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
const connection = connectMemory(createStation({ offers }), createCsms({ offers }), {
  identity: "CP-001",
});
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;

// What a simulated station does of an invalid request.
let mode: "handle" | "refuse" = "handle";
const reset = () => ({ status: "Accepted" }) as const;
onCall(station, "Reset", reset);
onInvalidCall(station, (request, { action }) => {
  // Left to the session, which refuses it as it does without this handler.
  if (mode === "refuse" || action !== "Reset") return undefined;
  return reset();
});

const sendInvalid = () => submitUnchecked(csms, "Reset", { type: "Sideways" });

const handled = sendInvalid();
// PropertyConstraintViolation /type
console.log(handled.failure?.code, handled.failure?.diagnostics[0]?.instancePath);
// {"ok":true,"value":{"status":"Accepted"}}
console.log(JSON.stringify(await handled.outcome));

mode = "refuse";
const refused = await sendInvalid().outcome;
// PropertyConstraintViolation
console.log(!refused.ok && refused.error.kind === "remote" && refused.error.code);
```

Of the handler of the invalid CALLs:

- There is one for each session, and a second registration throws an `Error`. It returns the
  function that removes it.
- Its `request` is `unknown`: `null`, or an object that breaks the schema. Its context has
  `failure`, the validation failure with the paths of its diagnostics.
- It gives a response, a [call error](#call-errors), or `undefined`, and then the peer gets the
  code that it would get without the handler. A response is validated as any other, unless
  `uncheckedResponse` gives it.
- The CALL goes on through steps 6 to 8 as a valid one does, middleware included, whose context has
  `failure` too. One without a handler for its action reaches it all the same.
- It does not get what is refused for another reason: an unknown action or a duplicate id, nor a
  payload that is an array or a scalar, which the codec refuses. Nor a SEND, nor a CALL that the
  [compatibility rules](#compatibility) make valid.

The `invalid-payload` event comes first in every case, once the session has admitted the CALL or not.
`delivered` is true when it has, for this handler: only a middleware that does not call `next`, or the
end of the connection, then keeps the CALL from it. It is false without such a handler, and for a CALL
refused for a [bound](#limits), whose `overload` event follows.

Of `submitUnchecked`: the action must still be one that the session may send, and the payload one
that the binding can carry: a plain object or `null` on JSON, the elements of the WSDL on SOAP, where
a required one may be absent and a required list empty, which XML writes alike. A payload that it cannot carry is not sent: the outcome is `transport` on JSON, and `invalid-payload` on
SOAP, whose failure the operation has too. The response is validated, and an invalid one ends as
`invalid-response`.

```ts
import { onCall } from "@open-ocpp-stack/ocpp-ts";
import { uncheckedCallError, uncheckedResponse } from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import type { Session } from "@open-ocpp-stack/ocpp-ts";

/** What a scenario has the station answer a Reset with. */
export type Answer = { response: unknown } | { errorCode: string } | undefined;

export function answerResets(station: Session<"1.6", "json", "station">, next: () => Answer) {
  return onCall(station, "Reset", () => {
    const answer = next();
    // Checked, as every other response.
    if (answer === undefined) return { status: "Accepted" };
    return "response" in answer
      ? uncheckedResponse(answer.response)
      : uncheckedCallError(answer.errorCode);
  });
}
```

Of the replies that are not checked:

- The type of a handler still refuses an invalid response, and `callError` a code of another edition:
  only what these two functions gave is sent as it is, and a copy of it is not.
- The code and the description may be any text, of any length. The details are a JSON object.
- The binding must still carry the reply: a CALLRESULT of an array, a scalar or `null` on JSON, or an
  element that the WSDL has not on SOAP, is answered `InternalError`, with a `handler-error` event, as
  is a text larger than [`maxBytes`](#bounds). On SOAP, a response that lacks a required element is
  sent without it. The code, then the description if there is one, are the reason of the Fault, and
  the details are not sent.
- They pass through the [middleware](#middleware) as outcomes of the kinds `unchecked-response` and
  `unchecked-call-error`, and keep the action of their CALL. [`message-observed`](#observed-messages)
  says `tolerated` for one that the session would have refused. No other event tells it.
- For a text that is no reply of OCPP-J at all, see [raw frames](#raw-frames).

Of a CALL left unanswered with `noReply()`:

- The session writes nothing for it, frees the place of its handler at once, so that it counts
  toward no [limit](#limits), and forgets it: a frame that answers it, by `sendRaw` or not, is the
  application's. The tasks of [`afterReply`](#after-the-reply) get `withheld`, and no event tells it.
- A handler or a middleware returns it, in place of the outcome that it was given too. Only what
  the function gave counts, and not a copy of it, which is a response like any other. Of a SEND it is
  a SEND handled.
- On SOAP the exchange still waits for its reply, as one whose reply cannot be written: the channel
  answers it with its `Receiver` Fault at `requestMs`.

## Raw frames

A session of the JSON binding can also carry texts that are none of its messages, for a simulator
that is wrong on purpose while its boot, its heartbeats and its transactions go on
([ADR 0023](decisions/0023-relaxed-validation-and-raw-frames.md)). The [Lab](lab.md) is the tool of
a test that needs no session beside them: [which one to use](lab.md#the-lab-or-a-session). The two
functions below are in `/rpc/testing` too.

- `sendRaw(session, text, options?)` writes any text, and resolves to a `Result` with
  `{ taken: true }` as `send` does. It rejects as `send` does, and with a `TypeError` for what is
  not a string or for a SOAP session.
- `claimFrames(session, claim)` asks `claim` first of each frame received, given as `raw`, its text,
  and `decoded`, what `decodeFrame` makes of it. On `true`, the session does nothing of the frame.

```ts
import { onEvent } from "@open-ocpp-stack/ocpp-ts";
import { claimFrames, sendRaw } from "@open-ocpp-stack/ocpp-ts/rpc/testing";
import type { Endpoint, Offers, Session } from "@open-ocpp-stack/ocpp-ts";
import type { RawFailure, ReceivedFrame } from "@open-ocpp-stack/ocpp-ts/rpc/testing";

/** What came of a raw exchange. An end of the connection is no silence of the peer. */
export type RawOutcome =
  | { readonly kind: "reply"; readonly frame: ReceivedFrame }
  | { readonly kind: "aborted" | "closed" }
  | { readonly kind: "send-failed"; readonly error: RawFailure };

/** Whether a frame is a CALLRESULT or a CALLERROR, malformed or not, with this id. */
function isReplyTo(messageId: string, { decoded }: ReceivedFrame): boolean {
  const [type, id] = decoded.ok
    ? decoded.frame
    : [decoded.diagnostic.messageType, decoded.diagnostic.messageId];
  return (type === 3 || type === 4) && id === messageId;
}

/**
 * Sends any CALL on the connection of a running session, and gives the first reply to
 * it as it came, which the session then ignores. The station has this connection only.
 */
export async function exchangeRaw(
  station: Endpoint<"station", Offers>,
  session: Session<"1.6", "json", "station">,
  messageId: string,
  text: string,
  signal: AbortSignal,
): Promise<RawOutcome> {
  let settled = false;
  let settle!: (outcome: RawOutcome) => void;
  const outcome = new Promise<RawOutcome>((resolve) => {
    settle = (value) => {
      settled = true;
      resolve(value);
    };
  });
  const abort = () => settle({ kind: "aborted" });
  const release = claimFrames(session, (frame) => {
    // The CALLs of the peer have ids of their own, which may be the same.
    if (settled || !isReplyTo(messageId, frame)) return false;
    settle({ kind: "reply", frame });
    return true;
  });
  const unsubscribe = onEvent(station, "session-ended", () => settle({ kind: "closed" }));
  signal.addEventListener("abort", abort);
  try {
    const sent = await sendRaw(session, text, { signal });
    if (sent.ok) return await outcome;
    const { error } = sent;
    const why = error.kind === "outcome-unknown" ? error.reason : error.kind;
    if (why === "canceled") return { kind: "aborted" };
    return why === "closed" ? { kind: "closed" } : { kind: "send-failed", error };
  } finally {
    signal.removeEventListener("abort", abort);
    unsubscribe();
    release();
  }
}
```

The SDK has no such helper of its own: which frame answers a text that is no valid CALL, and what ends
the wait, is what a test decides. What to keep from the sample:

- It claims a CALLRESULT or a CALLERROR only, one that breaks the format included, and one frame at most.
  A CALL of the peer may have the same id, and is the session's to handle.
- It gives `aborted` for a signal aborted before the text was written, during its write, or after: the
  peer may have received the text or not.
- The end of the connection ends no claim. Without the `session-ended` event, a peer that closes on a
  wrong frame looks like one that ignores it.
- A peer that cannot read the id answers with another one, `"-1"` or `null`: a `claim` that only looks for
  the id sent leaves such a reply to the session, which tells it as `refused-frame` or `late-response`.
- A valid CALL sent afterwards, and answered, shows that the peer is alive, not that it will never
  answer the first text: a peer may handle messages at the same time, and answer them in another order.
  A test that expects a silence needs a time limit, here the `signal`, and says that nothing came within it.

Of `sendRaw`:

- The text waits its turn with the SENDs and the replies, ahead of the CALLs that wait, whatever
  CALL is in flight: a peer that allows one CALL at a time sees two if the text is one. It has the
  [bounds](#bounds) of the endpoint, counted apart. It is refused as `closed` once the connection
  drains or has ended.
- The session checks nothing, remembers no id and expects no reply. Choose the id of a raw CALL apart
  from those of the session: its reply is otherwise a `late-response`, or settles a CALL of the
  session.

Of `claimFrames`:

- There is one function for each session, and a second registration throws an `Error`. It returns the
  function that removes it.
- Only `true` claims, and at once: a promise, any other value or an exception leaves the frame to the
  session. The function runs for every frame, on the stack of the session.
- A claimed frame is neither answered, handled nor matched, and gives no `frame`, `refused-frame` nor
  `late-response`. A claimed CALL is the application's to answer, with `sendRaw`. A claimed reply to a
  CALL of the session leaves it in flight, until its deadline.
- The frame is frozen, and `decoded` is a copy, frozen at every depth: nothing that `claim` does to it
  changes what the session goes on with. The copy is made when `decoded` is first read, so a `claim` that
  reads `raw` alone costs none, nor does a session without a `claim`.

Either gives a `raw-frame` [event](#events), and a [`message-observed`](#observed-messages) one, with
the text and the verdict `unchecked`, on an endpoint that observes its messages.

## Compatibility

A session is strict by default: it refuses a payload that the schema of its action refuses. An
application that knows a deviation of its peers can accept it, with named rules in a profile.
[ADR 0014](decisions/0014-opt-in-compatibility-profiles.md) records why. No clause of the pinned
editions speaks of such rules: this section is implementation policy.

### Profiles in an offer

`defineOffer` takes `compatibility: { mode, profiles }`, a `CompatibilityOptions`. Both sides of a connection have their own.

| `mode`            | What the rules do                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `strict`, default | None runs, and a `compatibility` event is never emitted. The profiles are still checked.                                             |
| `audit`           | The outcome is that of `strict`. The event says what `apply` would do.                                                               |
| `apply`           | A payload that the rules make valid takes the place of the refused one. Otherwise the outcome is that of `strict`, with its failure. |

`defineCompatibilityProfile` of `/compatibility` checks a profile and gives a frozen copy of it. A
profile is for 1.6, 2.0.1 or 2.1. A rule concerns one CALL action, that every version of the
profile has, and one direction:

| `behavior`                      | Direction                               | What it changes                                                                                                                                                              |
| ------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `remove-null-optional-property` | `incoming-request`, `incoming-response` | Takes away the property at `path` when its value is `null` and strict validation finds it wrong there.                                                                       |
| `rename-property`               | `incoming-request`, `incoming-response` | Renames the property at `path` to `to`. It is rejected, for all the objects of the path, when one of them already has `to`. The property becomes the last one of its object. |
| `accept-long-error-description` | `incoming-response`, 2.0.1 and 2.1      | Nothing in a payload: see [long descriptions](#over-long-descriptions).                                                                                                      |

[Package boundaries](package-boundaries.md) describes the paths.

- The profiles, their list and the mode are read once, when the offer is defined, and copied. A
  malformed one is a `TypeError` at `defineOffer` in every mode, `strict` included: a bad mode, a
  `profiles` that is not a list, a profile that is malformed or does not list the version of the
  offer, or two with the same `id`. Another property of `compatibility` is refused by the types only.
- Nothing that the peer says selects a profile, in BootNotification included. The application
  chooses the offers that a station can get. A profile is not negotiated.
- The profiles run in the order of the offer, and the rules in the order of each profile, each on
  what the one before left. Two rules that meet on one property depend on that order.
- A rule for a direction or an action that the endpoint never receives is accepted, and never runs.

### Profiles of a connection

A CSMS that serves stations of several kinds on one endpoint selects their profiles per
connection, once it has authenticated the station. `connectMemory` takes `compatibility`, by side:
what replaces the `compatibility` of the offer that the side negotiated, for this connection alone:
`compatibility: { csms: { mode: "apply", profiles: [vendorA] } }` beside the `identity` of the
station.

- It replaces the whole option: its profiles, and its mode, `strict` by default and not that of
  the offer. A side without it keeps that of its offer, and an offer without `compatibility`
  takes one this way too.
- It is checked as that of an offer, and a `TypeError` leaves the link free: a property other than
  `station` and `csms`, a mode, a list or a profile is refused before negotiation, and a profile
  that does not list the version negotiated after it, before the sessions open. With several
  common versions, the application gives profiles for the version that the connection will
  negotiate.
- The validator, the registries and the `capture` stay those of the offer: the capture gets the
  events of every connection of the offer.

### When rules run

Rules run on the payload of a CALL that the session receives, at step 4 of
[incoming messages](#incoming-messages), and on that of a CALLRESULT to one of its CALLs. The
steps and their order do not change. They run only when:

- strict validation refuses the payload. A payload that it accepts is never touched;
- the payload is an object, and the validator did not throw;
- a rule of the offer is for the action and the direction;
- no object or list of the payload is more than 64 levels below it, the `maxDepth` that a
  validator has by default;
- the payload holds at most 50,000 values, counting its properties and items at every level.

A deeper or larger payload gets its strict answer, without a `compatibility` event. Both limits are
implementation policy, and bound what a refused payload costs.

The rules see the diagnostics of strict validation, and the validator of an offer keeps the first
100 of them, its default `maxIssues` ([bounds and diagnostics](validation.md#bounds-and-diagnostics)).
A rename runs only on a property that one of those diagnostics names, missing or one too
many. Every violation of the payload counts towards those 100, not only the misspelt properties.
A property named past the first 100 is not renamed: the payload stays invalid, and the
message is refused, with its strict answer and a `compatibility` event of verdict `refused`, in
`apply` as in `audit`. A payload with 51 meter values that each spell `timestamp` as `time` is one
(`session-compatibility-properties.test.ts`). This bound is implementation policy, not normative.

Four more bounds, implementation policy too. A profile holds at most 64 rules: `defineCompatibilityProfile`
throws a `TypeError` beyond. The profiles of an offer, or of one side of a connection, hold at most
256 rules in all: `defineOffer` and the connection throw a `TypeError` beyond, whatever the mode.
Each rule selected for a message walks its payload, even one that changes nothing. The rules of
one message, those of all the profiles of the offer or of one side of the connection, change at
most 256 objects. Each rule counts the objects it would change before it changes any, and a
rejected rule counts none. One that would go beyond stops them all: nothing is applied, the
message gets its strict answer, in `apply` as in `audit`, and the `compatibility` event has the
verdict `too-many-matches` and no rule.

The rules selected for one message, times the values of its payload, are at most 300,000
rule-value pairs: 6 rules on a payload of 50,000 values, or 256 on one of 1,171. Beyond, no rule
runs: the message gets its strict answer, in `apply` as in `audit`, and the `compatibility` event
has the verdict `over-budget` and no rule. The rules come from the application, but the payload
comes from the peer. Measured at the budget with `scripts/measure-compatibility.mjs` (Apple M3 Pro,
median per message of 7 processes, on a loaded machine), the worst rules cost:

| Rules of one message                                       | Rules | Values | Node 26.13.1 | Bun 1.4.5 |
| ---------------------------------------------------------- | ----: | -----: | -----------: | --------: |
| Renames, each walking the values it would move, rejected   |   256 |  1,171 |       4.6 ms |    7.7 ms |
| Renames, each walking the values it would move, rejected   |     6 | 49,999 |       7.2 ms |   11.8 ms |
| Generic paths, reaching every value and matching nothing   |   256 |  1,162 |       7.8 ms |    5.8 ms |
| Generic paths, reaching every value and matching nothing   |     6 | 49,992 |      10.5 ms |   14.0 ms |
| One generic path, the cost of the largest payload's review |     1 | 49,992 |       6.0 ms |    9.9 ms |

The limit in bytes of the texts received belongs to the transport: `maxFrameBytes` of the
[WebSocket adapters](websocket.md#limits); huge payloads stay with issue #39.

A rule matches only where strict validation finds the payload wrong: a diagnostic at or under the
property, or, for `rename-property`, one at its object that says the property is one too many or
its new name is missing. A rename leaves alone a property beside the one that diagnostic is about.
The session reads that name internally: it is in no diagnostic, so in no event either. A `null`
that the schema accepts, such as `data` of a 2.0.1 `DataTransfer`, stays when a rule removes a
`messageId: null` beside it. The diagnostics name the payload as received: a rule after a rename
finds none in what was renamed, except a new name still missing.

When a rule changed something, the result is validated once more, by the validator of the offer with
its registries. If it is valid, `apply` hands it over. If it is not, or that validation throws, the
answer and the failure are those of the first one.

- A handler gets a copy of the normalized request, which it may change. The caller of `call` gets
  a copy of the normalized response. The response that a handler gives to a normalized
  DataTransfer is checked with the `vendorId` and `messageId` of the normalized request.
- On 2.1, a `late` CALLRESULT that would be checked for its
  [CALLRESULTERROR](#invalid-responses) is checked with the rules too. In `apply`, one that they
  make valid is not answered.
- A listener of the event may have had a CALL of the same id handled. A CALL that `apply` would
  accept is then refused as a [duplicate](#duplicate-ids).

### What never changes

- What the session sends: requests, SENDs and the responses of its handlers are checked strictly.
- A SEND, a signed CALL, a CALLRESULTERROR, a duplicate or unmatched reply, a payload that is
  not an object, a frame that the codec refuses (but for the
  [long description](#over-long-descriptions)), and an action that the peer may not send: no rule
  runs on them.
- The transport, TLS, authentication, the limits and the deadlines. A profile has no option for
  them. No CALL replaces a SEND that a peer refuses.
- The version. A rule never translates between versions.
- The text of a frame: nothing rewrites it.
- Signed data, and what holds it: see [integrity](#integrity).

### Integrity

`defineCompatibilityProfile` refuses a payload rule that would change signed data or what holds it,
in any version of the profile. A rename is checked at the path it leaves and at the one it makes.
In doubt, the rule is refused. The inventory, by version and action, comes from the schemas, and a
test fails when a schema has a signed property that it misses:

| Versions   | Actions                                                                                                                      | Signed data                                                                          | Refused                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------- |
| 1.6        | `SignedUpdateFirmware`                                                                                                       | `/firmware/signature`, `/firmware/signingCertificate`                                | on, above and into                  |
| 2.0.1, 2.1 | `UpdateFirmware`                                                                                                             | `/firmware/signature`, `/firmware/signingCertificate`                                | on, above and into                  |
| 2.0.1, 2.1 | `MeterValues`, `TransactionEvent`                                                                                            | `/meterValue/*/sampledValue/*/signedMeterValue`                                      | on, above and into, `null` included |
| 2.1        | `NotifyChargingLimit`, `NotifyEVChargingSchedule`, `ReportChargingProfiles`, `RequestStartTransaction`, `SetChargingProfile` | `signatureId` of a charging schedule, `priceScheduleSignature` of a charging profile | on, above and into                  |
| 1.5, 1.6   | `MeterValues`, `StopTransaction`                                                                                             | `value` and `format` of a SampledValue                                               | on, above and into                  |
| all        | all                                                                                                                          | any property whose name has `signature`, `signed` or `signing`, in any case          | on and into                         |

- On 1.5 and 1.6, the `value` of a SampledValue is signed when its `format` is `SignedData`, which
  only the payload tells. Rules are checked before any payload, so both are kept off whatever the
  format: a removed `format: null` would make the value `Raw`, the default (1.6 Core §7.43).
- A rename of a list that holds signed data is refused, since it makes a path above it, such as
  `MeterValue` to `meterValue` in 1.6, 2.0.1 or 2.1. The one exception is the two 1.5 renames of
  the [table below](#corrections-the-protection-blocks), exactly, on an incoming request
  (`LIST_RENAMES`, internal): each moves the list as it is, and the `value` and `format` of the
  SampledValues of the list it renames are kept off as those of the list it makes.
- The schemas leave some content open: a `customData` object takes any property, and so does what
  a vendor defines. No path of the inventory knows what it holds, so a rename is also checked when
  a message is received: one whose moved value holds, at any depth, a property whose name has
  `signature`, `signed` or `signing` is rejected for `signed-data`, in `audit` as in `apply`, and
  changes nothing. Names only: a property named otherwise is moved as it is, even when it holds
  signed content.

#### Corrections the protection blocks

The vendor corrections that the integrity rules above refuse, collected as a need appears
([#174](https://github.com/open-ocpp-stack/ocpp-ts/issues/174)). A row names the version, the
action, the path a rule would leave and the one it would make, what refuses it, and the source of
the need. "Observed" means a source shows a peer or a published binding using that spelling;
"none" means no source has been found yet, and the row records the cost of the protection only.

| Version    | Action                            | Correction                                                                                                                         | Refused by                                                                     | Source                                                                                                                                                                                                                                            |
| ---------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.5        | `MeterValues` request             | rename `/values/*/values` to `/values/*/value`, the samples of a meter value                                                       | allowed, exactly (#174); otherwise above `/values/*/value/*`                   | observed: the informative [GIR OCPP-J 1.5 page](https://www.gir.fr/ocppjs/ocpp_1.5.shtml), example and schema, read 2026-12-24; SteVe 3.15.0 reads both names (`MeterValue15Deserializer`), see [legacy OCPP-J](legacy-ocpp-json.md) and ADR 0008 |
| 1.5        | `StopTransaction` request         | rename `/transactionData/*/values/*/values` to `/transactionData/*/values/*/value`                                                 | allowed, exactly (#174); otherwise above `/transactionData/*/values/*/value/*` | observed: the same GIR page, example and schema, read 2026-12-24. SteVe 3.15.0 does not read this spelling: its mixin covers `MeterValuesRequest` only                                                                                            |
| 1.6        | `MeterValues`, `StopTransaction`  | rename of a container of SampledValues, such as `MeterValue` to `meterValue`                                                       | above `/meterValue/*/sampledValue/*` or `/transactionData/*/sampledValue/*`    | none ([ADR 0014](decisions/0014-opt-in-compatibility-profiles.md), consequences)                                                                                                                                                                  |
| 2.0.1, 2.1 | `MeterValues`, `TransactionEvent` | rename `MeterValue` to `meterValue`; removal of a `"signedMeterValue": null`                                                       | above, or on, `/meterValue/*/sampledValue/*/signedMeterValue`                  | none ([ADR 0014](decisions/0014-opt-in-compatibility-profiles.md), consequences)                                                                                                                                                                  |
| all        | all, received                     | rename of an open object, such as a `customData`, whose moved value holds a property named with `signature`, `signed` or `signing` | the `signed-data` check of a rename when a message is received                 | none: the protection [#181](https://github.com/open-ocpp-stack/ocpp-ts/pull/181) added, recorded on #174                                                                                                                                          |

Only the two 1.5 rows have a source. Both rename a list of SampledValues and move it as it is:
no item, `value` or `format` is read or rewritten. They are allowed as they are written here and
in no other form: another name, another case, another path, another version or an incoming
response stays refused, a meter value that has both spellings is rejected for `target-exists`, and
a moved list holding a signed-looking name for `signed-data`. Every other row stays refused.

### The compatibility event

One `compatibility` [event](#events) at most for each message, and only when at least one rule
ran, or when none did because of the [budget](#when-rules-run) (`over-budget`). Its content is
deeply frozen.

| Field         | Content                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messageType` | 2 (CALL), 3 (CALLRESULT) or 4 (CALLERROR).                                                                                                                                                                                                                                                                                                                                                                                |
| `messageId`   | That of the message.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `action`      | That of the CALL, also for a reply.                                                                                                                                                                                                                                                                                                                                                                                       |
| `mode`        | `audit` or `apply`.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `verdict`     | `accepted` when what the rules make of the message is valid, else `refused`. In `audit` it is what `apply` would do. It says nothing of the handler: an accepted CALL can still be refused, above the [bound](#limits) for example. `too-many-matches` when the rules would change more than 256 objects: none is applied. `over-budget` when the rules times the values of the payload are more than 300,000: none runs. |
| `failure`     | Why strict validation refuses it, each diagnostic with only its `keyword`, `category`, `code` and `rule`: no `instancePath` nor `missingProperty`. Absent for a CALLERROR.                                                                                                                                                                                                                                                |
| `rules`       | Empty for `too-many-matches` and `over-budget`. Else one entry for each rule that ran, in order: `profile`, `rule` and its `status`: `applied`, `would-apply`, `skipped` or `rejected`. For the first two, `matches` counts the objects that it changed or would change. For `skipped`, `reason` is `no-match`. For `rejected`, it is `signed-data` or `target-exists`.                                                   |

The event carries no payload. The [capture](#captured-content) of the offer gets the payload as
received, `original`, the `failure` as validation gave it, paths included, and the payload as the
rules make it, `normalized`, in `audit` too, when a rule changes it. A CALLERROR gives nothing to
capture.

The diagnostics of the event have no `instancePath`, structural ones included: a path is made of
the keys of the peer's payload. The schema alone cannot tell which segments are safe to keep: the
CustomData walk builds its paths from every key on the way to a `customData` object, keys of open
objects included, as does the depth bound, and a registry schema checks free-form areas
(implementation policy: [#28][i28]). The failure in the `Result` of an operation and in a
`ValidationError` keeps its paths.

The event comes before the handler, and before `invalid-payload`. For a reply it comes after the
CALL has settled, and before `invalid-response`. For a late CALLRESULT it comes after `late-response`,
and for a long description after `refused-frame`.

### Example: a null property

The profile is hypothetical. The 1.6 schema gives `iccid` the type `string`, so strict refuses a
`null`.

```ts
import {
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "@open-ocpp-stack/ocpp-ts";
import { defineCompatibilityProfile } from "@open-ocpp-stack/ocpp-ts/compatibility";
import { createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const profile = defineCompatibilityProfile({
  id: "example-station",
  appliesTo: { versions: ["1.6"] },
  rules: [
    {
      id: "null-iccid",
      action: "BootNotification",
      direction: "incoming-request",
      path: "/iccid",
      behavior: "remove-null-optional-property",
      reason: "The vendor documents it: without a SIM card, iccid is null",
    },
  ],
});

const link = createMemoryLink();
const connection = connectMemory(
  createStation({ offers: [defineOffer({ version: "1.6", binding: "json", schemas })] }),
  createCsms({
    offers: [
      defineOffer({
        version: "1.6",
        binding: "json",
        schemas,
        compatibility: { mode: "apply", profiles: [profile] },
      }),
    ],
  }),
  { link },
);
if (!connection.ok) throw new Error(connection.error.kind);
const { csms } = connection.value;

onEvent(csms, "compatibility", ({ mode, verdict, failure, rules }) => {
  // apply accepted TypeConstraintViolation
  console.log(mode, verdict, failure?.code);
  for (const { profile: name, rule, status } of rules) {
    // example-station null-iccid applied
    console.log(name, rule, status);
  }
});
onCall(csms, "BootNotification", (request) => {
  // {"chargePointVendor":"Example","chargePointModel":"One"}
  console.log(JSON.stringify(request));
  return { status: "Accepted", currentTime: new Date().toISOString(), interval: 300 };
});
const answered = new Promise<void>((resolve) => {
  onEvent(csms, "frame", ({ direction }) => {
    if (direction === "outgoing") resolve();
  });
});

// A session refuses to send it, so it is written on the link as a station would.
await link.station.write(
  '[2,"1","BootNotification",{"chargePointVendor":"Example","chargePointModel":"One","iccid":null}]',
);
await answered;
```

### Left to the product

The package has no rule for these, and the application keeps them:

- **Length tolerance**, such as a 1.6 GetConfiguration `value` over 500 characters. A longer one is
  refused in every mode;
- **coercions**, such as a number written as a string, and **default** values;
- **unknown properties**: dropping those that the schema forbids;
- **vendor actions** and the payloads of **SENDs**;
- **matching a peer to a profile**, by its vendor, model, firmware, tenant or identity: the
  application gives the offers to its endpoint, or [profiles to a connection](#profiles-of-a-connection).
  The package reads no field of BootNotification for it;
- **manifests** of profiles, and their trust and loading;
- **forwarding**: a normalized payload is not written back to a frame;
- **translation** between versions.

## Events

`onEvent(session, type, listener)` gives every event of one type. Each event is frozen and
has these fields:

- `sequence`: the position of the event among all those of its session, from 1, whatever
  their types and whether they are observed or not. A listener of one type sees gaps.
- `at`: the time of the event, in ISO 8601 and UTC, from the `date()` of the clock of the
  endpoint. When `date()` throws or returns no valid date, the system clock dates the event.
  `date()` is not called for an event of a session that no one gets: no listener, of any type,
  on the session or its endpoint, and no [capture](#captured-content) of it. The event still
  takes its `sequence`.

New event types may be added in a minor release: a `switch` on `type` keeps a default branch.

| `type`              | Other fields                                                                                                     | When                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message-queued`    | `messageType`, `messageId`                                                                                       | An outgoing message was taken into the queue of the session, before its write starts: a CALL, a SEND, or a reply (CALLRESULT, CALLERROR, CALLRESULTERROR). One refused before, by its encoding, its validation, a bound or the end of the session, has none: its `Result` tells why, and a bound of the queue gives `queue-full`.                                                                                   |
| `frame`             | `direction`, `messageType`, `messageId`                                                                          | A message that the codec accepts was received, or a message was handed to the transport. Signed CALLs give none.                                                                                                                                                                                                                                                                                                    |
| `refused-frame`     | `reason`, `messageType?`, `messageId?`                                                                           | The codec refused a text. `messageType` is absent when it cannot be read or is none of OCPP-J. `messageId` is as it was read, possibly empty, but an id beyond the 36 UTF-16 code units of a message id is cut to them and marked with `…`.                                                                                                                                                                         |
| `message-observed`  | `direction`, `messageType?`, `messageId?`, `action?`, `errorCode?`, `raw?`, `addressing?`, `payload?`, `verdict` | The connection carried a message. Only on an endpoint that [observes](#observed-messages) its messages.                                                                                                                                                                                                                                                                                                             |
| `raw-frame`         | `direction`, `messageType?`, `messageId?`                                                                        | A [raw frame](#raw-frames) was handed to the transport, or a frame received was claimed. The type and the id are as in `refused-frame`, there when the text has them.                                                                                                                                                                                                                                               |
| `invalid-payload`   | `messageType`, `messageId`, `action`, `failure`, `delivered`                                                     | The payload of a CALL or a SEND that passed steps 1 and 2 is not an object or is refused. `failure` says why, as that of `compatibility`: no path. `delivered` is true when the CALL is admitted for the handler of the [invalid CALLs](#relaxed-validation).                                                                                                                                                       |
| `invalid-response`  | `messageId`, `action`                                                                                            | A CALL in flight settled as `invalid-response`.                                                                                                                                                                                                                                                                                                                                                                     |
| `compatibility`     | `messageType`, `messageId`, `action`, `mode`, `verdict`, `failure?`, `rules`                                     | [Rules](#compatibility) ran on a message that strict validation refuses.                                                                                                                                                                                                                                                                                                                                            |
| `call-result-error` | `messageId`, `action?`, `code`                                                                                   | The peer sent a [CALLRESULTERROR](#received-callresulterror). `code` is one of 2.1, or `non-standard`.                                                                                                                                                                                                                                                                                                              |
| `handler-error`     | `messageId`, `action`, `reason`, `failure` or none                                                               | A message was admitted and not handled as it should be. `reason` says why, as below.                                                                                                                                                                                                                                                                                                                                |
| `duplicate-call`    | `messageId`, `action`                                                                                            | A copy of a CALL being handled was ignored: same id, action and payload ([duplicate ids](#duplicate-ids)).                                                                                                                                                                                                                                                                                                          |
| `late-response`     | `messageType`, `messageId`, `action?`, `reply`                                                                   | A CALLRESULT or a CALLERROR settles nothing: `late`, `duplicate` or `unmatched`, which has no `action`. Refused ones with a usable id too.                                                                                                                                                                                                                                                                          |
| `unanswered-call`   | `messageId`, `action`, `sent`, `reason`                                                                          | A CALL that had its `message-queued` event ended [without a reply](#calls-without-a-reply), once at most.                                                                                                                                                                                                                                                                                                           |
| `overload`          | `messageType`, `messageId`, `action`, `bound`                                                                    | A CALL or a SEND was refused for a [bound](#limits): `bound` is `in-flight` for the messages being handled, `overdue` for the handlers past their deadline that have not ended.                                                                                                                                                                                                                                     |
| `queue-full`        | `messageType`, `messageId`, `action?`, `bound`                                                                   | An outgoing message was refused for a [bound of the queue](#bounds): a CALL or a SEND, whose operation ends as `queue-full`, or a reply, which the peer never gets. `bound` is `bytes` or `messages`. `action` is absent for a reply. No `message-queued` event comes before it.                                                                                                                                    |
| `write-failure`     | `messageType`, `messageId`                                                                                       | A reply, CALLRESULTERROR included, was not handed over, or perhaps not: refused by the transport, no room, a deadline, a scheduler that throws, or the end of the connection before it was written. It is not tried again. After a write that had started, the peer may be left without it, and an outgoing `frame` event may still follow if the write ends late. Replies only: a CALL or a SEND has its `Result`. |
| `receive-error`     | none                                                                                                             | An incoming message could not be processed: the validator threw, or a reply could not be encoded.                                                                                                                                                                                                                                                                                                                   |

- The `reason` of a `handler-error` is `exception` when the handler threw or rejected,
  `response` when what it gave is refused, `middleware` for either of a middleware,
  `deadline` when none of them ended in time, and `after-reply` when a task of
  [`afterReply`](#after-the-reply) threw or rejected. A message can give several: one for each
  step that fails.
- The `failure` of a `handler-error` is there when the validator refuses the response that
  the application gave, to find the mistake: a misspelled property compiles in many handlers.
  Each diagnostic has its `instancePath`, unlike those of `compatibility`, since it locates
  the error in what the application gave, and no value. For `required` and
  `additionalProperties`, it is the path of the object: `missingProperty` names the property
  of the first, and that of the second is not named. The peer only gets `InternalError`. Without a `failure`, the handler gave no object, a call
  error of another edition, or what is too large or cannot be encoded.
- A `receive-error` is also for a scheduler that does not take the deadline of a handler.
- No event carries a payload (but the [observed messages](#observed-messages) of an endpoint that
  asks for their content), the description or the details of the peer, the cause of a
  failure or an exception, or the code of a CALLRESULTERROR that the session sends. The `code`
  of `call-result-error` is a code of 2.1 or `non-standard`, never another string of the peer.
  The payloads of `compatibility`, and the code as sent, the description and the details of
  `call-result-error`, go to the [capture](#captured-content) only.
- The peer's id of a `refused-frame`, and of the answer the session gives it, is cut after the 36 UTF-16 code units of a message id
  (J16 §4.1.4, P4 §4.1.4), then marked with `…`, one code unit beyond them: an id too long has
  37, or 36 when a surrogate pair across the cut is left out whole. Every other `messageId` was read by the codec
  within that limit, or is the session's own. The `action` of `handler-error`,
  `invalid-payload`, `compatibility` and `overload` is kept as it was read: the session admits a
  peer's action first, as one of its edition or one that the offer registers, and refuses any
  other before an event. The action of a reply is that of the session's own CALL.
- The trace of an [invalid CALLRESULT](#invalid-responses) is the incoming `frame`, or
  `refused-frame` when the codec refuses it, then `invalid-response` or `late-response`, then the
  outgoing `frame` of type 5 if it is answered, or `write-failure`. A late one that the schema
  refuses has no event of its own, unless [rules](#compatibility) ran on it.
- The text that gives `refused-frame` gives no `frame` event. The event comes before the
  answer, and before `compatibility`, `invalid-payload`, `invalid-response` or `late-response` if
  the text gives one.
- An `outgoing` `frame` event comes once the transport has taken the text, even of a CALL that
  was canceled or timed out meanwhile. The reply can
  already have been received then: `sequence` is the order of emission.
- An outgoing message goes through four stages, each told once: `message-queued` when the
  session takes it into its queue; the outgoing `frame` once the transport has taken the text
  (there is no separate event for the write: a socket that tells when it wrote, as with `ws`,
  has written the text by then; one that does not, as on Bun or a WHATWG `WebSocket`, may
  still hold it unsent, within `maxBufferedBytes` when it reports `bufferedAmount`, see the
  [WebSocket limits](websocket.md#limits)); for a CALL, the incoming
  `frame` of its reply, with `invalid-response` or `late-response` when the reply settles
  nothing or is refused, or `unanswered-call` when none came in time; and its business
  outcome, which is the `Result` of the operation and never an event. `message-queued` always comes before the outgoing `frame` of the same
  message; a message ended while it waits (canceled, a deadline, the end of the connection)
  has `message-queued` and no outgoing `frame`, and a CALL its `unanswered-call`.
- A listener that throws or rejects changes nothing: the other listeners and the protocol
  go on, and no rejection is left unhandled. Listeners run synchronously on the stack of the
  session, so a slow one delays it, and a slow synchronous one blocks the event loop of the
  whole process: hand long work to a [stream](#event-streams) or a later task.
- An event emitted while a listener of the session runs, such as the `message-queued` of a
  `call`, `send` or `submit` it makes, waits until every listener, and the capture, has had
  the current one: listeners get the events in `sequence` order, as those of an endpoint do,
  and are not entered again. One that calls from every `message-queued` still stops when the
  [outgoing queue](#bounds) refuses the message. Each event goes to the listeners there were
  when it was emitted, once the clock was read.
- A `date()` that has the session emit, or that adds or removes a listener, does so before the
  event that it dates: what it emits has the lower `sequence` and is told first, a listener that it adds
  gets the event, and one that it removes does not. It does nothing for an event that no
  one gets, since it is not called.

### Calls without a reply

A CALL that the session took into its queue ends in one of two ways, for the events: a reply
settles it, even one that it refuses, or it gives one `unanswered-call`. The event says of the
outcome what a metric or a trace needs, and leaves its cause out:

| `sent`    | `reason`                                                                                   | The outcome                    |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------ |
| `no`      | `queue-deadline`, `total-deadline`                                                         | `deadline`, `queue` or `total` |
| `no`      | `canceled`, `closed`, `transport`                                                          | The same name                  |
| `unknown` | `write-deadline`, `response-deadline`, `total-deadline`, `canceled`, `closed`, `transport` | `outcome-unknown`, that reason |

- `sent` is `no` when the peer cannot have the CALL, and `unknown` once its write had started.
  The transport had taken the whole text when an outgoing `frame` of the same `messageId` came
  before, which a `response-deadline` always has: that is still no proof that the peer read it.
- It comes as the operation ends: before the `Result` reaches the application, before the
  `frame` of the next CALL, and before the `session-ended` of the endpoint.
- A reply that comes afterwards is a `late-response`, as before.
- A CALL refused before the queue has none, as it has no `message-queued`: `queue-full`, an
  invalid payload, a session that has ended, a signal already aborted. Nor has a SEND, which
  waits for no reply.
- The timeouts by action, on the endpoint, are the events whose `reason` ends with `-deadline`:

```ts
import { createCsms, defineOffer, onEvent } from "@open-ocpp-stack/ocpp-ts";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const csms = createCsms({ offers: [defineOffer({ version: "1.6", binding: "json", schemas })] });
const timeouts = new Map<string, number>();
onEvent(csms, "unanswered-call", ({ action, reason }) => {
  if (reason.endsWith("-deadline")) timeouts.set(action, (timeouts.get(action) ?? 0) + 1);
});
```

### Observed messages

An endpoint created with `observation` tells each message of its sessions as one more event,
`message-observed`, which has what a trace needs, on OCPP-J and OCPP-S alike
([ADR 0024](decisions/0024-observed-messages.md)):

- `"metadata"`: no text and no payload.
- `"raw"`: `raw` too, the whole text of the message, and the paths of a validation failure. **Its
  events hold personal data**, badge ids for instance: the SDK neither redacts nor cuts them.

Without the option there is no such event, and no work for it.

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
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
const stations = createStation({ offers });
const csmses = createCsms({ offers, observation: "raw", ids: { next: () => "42" } });
const connection = connectMemory(stations, csmses, { identity: "CP-001" });
if (!connection.ok) throw new Error(connection.error.kind);
const { station, csms } = connection.value;

const trace: string[] = [];
onEvent(csmses, "message-observed", ({ identity, direction, action, raw, verdict }) => {
  trace.push(`${identity} ${direction} ${action} ${verdict.kind} ${raw}`);
});
onCall(station, "ClearCache", () => ({ status: "Accepted" }));
await call(csms, "ClearCache", {});

// CP-001 outgoing ClearCache valid [2,"42","ClearCache",{}]
console.log(trace[0]);
// CP-001 incoming ClearCache valid [3,"42",{"status":"Accepted"}]
console.log(trace[1]);
```

- `action` is that of a CALL or a SEND, or that of the CALL that a reply answers when the session
  knows it. It and `errorCode` may be any string of the peer: they are cut after 64 UTF-16 code
  units and marked with `…`. `cut` names those of `messageId`, `action` and `errorCode` that were cut,
  and is absent when none was: a string of the peer may end with `…` of itself.
- `verdict.kind` is `valid`; `tolerated` when validation refuses the message and the session went on
  with it, for a [compatibility rule](#compatibility) or a [relaxed validation](#relaxed-validation);
  `refused`; or `unchecked` when the session gave no verdict: a copy of a CALL, a CALLRESULT or a
  CALLRESULTERROR that matches nothing, a signed CALL, a [raw frame](#raw-frames).
- The verdict is that of the protocol and of the payload: may the peer send this message, and is its
  content valid. It does not tell whether the session admitted the message or handled it. A CALL that
  has no handler, that is refused for a [bound](#limits), or whose handler fails, is `valid`: its reply,
  `overload` and `handler-error` tell the rest.
- A `refused` verdict has the `reason` of the codec when it refuses the text, the `code` of the refusal,
  which the peer gets if it is owed an answer, and the `failure` of the validation.
- An incoming message is told once its verdict is known and a CALL or a SEND was admitted or not: after its
  `frame` or `refused-frame` event, before every other event about it and before its handler. A listener that
  has another CALL of the id received gets no other outcome than without observation: the first one
  has the id. An outgoing message is told right after its `frame`. One that is never handed to the
  transport is not told.
- On SOAP, `raw` is the envelope, and `messageId` the id that the session gives to the exchange, as on
  every other event. The ids of WS-Addressing are in `addressing`, with both options: `messageId` is
  the `MessageID` of the envelope, and `relatesTo` its `RelatesTo`, the `MessageID` of the request
  that a response or a Fault answers. The peer chooses its own: each is cut after 512 UTF-16 code
  units and marked with `…`, and `addressing.cut` names it. The match with the logs of the peer is by these ids.
- On SOAP too, `payload` is the payload that the session decoded, of a request or of a response, with
  `"raw"` only: a copy, frozen at every depth. On OCPP-J there is none: `JSON.parse(raw)` gives it.
  A Fault has no `payload`: its code is the `errorCode`, and its Reason and its details are in `raw`
  only, as the description and the details of a CALLERROR. An envelope that the codec refuses has neither `payload` nor `addressing`.
- The SOAP requests and the Faults that the channel handles by itself are told too. What is refused before a
  station is authorized belongs to no session, and is not told, nor is a WebSocket message that the
  transport refuses.
- Nothing is decoded a second time. A [stream](#event-streams) counts the text, and the `payload`, in `bufferBytes`: raise it from its default
  of 1 MiB for a reader that lags.

### Captured content

Events carry metadata only, unless the endpoint [observes](#observed-messages) the texts (privacy by default: OCPP content can hold badge ids,
transaction data or vendor data). What the peer sent with an event goes to the `capture` of the
offer, a function that `defineOffer` takes, and to nothing else. It gets a `CapturedContent`,
whose `type` is that of the event. Without it, nothing is captured.

- The capture runs right after the listeners of the event, on the stack of the session, with
  the frozen event itself as `event`: a listener of the sessions of the offer can match the two
  by identity. One offer serves every session that takes it.
- `call-result-error`: `code` as the peer sent it, `description` and `details`. The details are frozen, and all that they
  hold. Details beyond the bounds of a compatibility review (64 levels, 50,000 values) are not
  captured: `details` is then absent, and `code` and `description` are still captured
  (implementation policy: the session does not limit the text it receives, and freezing walks
  every value).
- `compatibility`: `original`, `failure` with its paths, and `normalized`, as the
  [event](#the-compatibility-event) says. The payloads are within the same bounds: no rule runs
  beyond them.
- What it captures is frozen. A capture that throws or rejects changes nothing, as a listener.
- The session redacts nothing in what it captures: that is for the application ([#28][i28]).

### Endpoint events

`onEvent(endpoint, type, listener)` listens to a station or a CSMS rather than to one
session ([ADR 0016](decisions/0016-websocket-transport-and-endpoint-events.md)). It may be
called before any connection, and returns a function that removes the listener, which does
nothing when called again. An endpoint gets the start and the end of each of its sessions,
and every event of its sessions. Each of them is frozen and carries the connection it came
from:

- `connectionId`: opaque, one per session, drawn from the `ids` of the endpoint before the
  first message id of the session. No live connection of the endpoint has it: a draw that a
  live one has is drawn again, 16 times at most, as a message id is. Beyond that, that it is
  never reused is what the `ids` port promises, as for the message ids. With
  `createSeededIds`, the connections take the same ids on every run, and the message ids of a
  session come after the id of its connection.
- `identity`: the station identity of the connection.

| `type`           | Other fields | When                                                                                                                                                                                                                                                                |
| ---------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session-opened` | none         | A session opened, before any other event of it. A listener may call the session at once: it is registered before the event is told.                                                                                                                                 |
| `session-ended`  | `initiator`  | The session ended. `initiator` is `local` when the transport of this endpoint closed the connection, `limit` when it closed it for a frame beyond a limit of the transport (1009, 1003 over WebSocket), `peer` when the other side did, `network` when neither did. |

- The `sequence` of `session-opened` and `session-ended` counts the events of the endpoint, from
  1. Every other event keeps the `sequence` it has in its session: the two scopes do not mix.
- Every event of an endpoint also has an `endpointSequence`: from 1, strictly increasing over
  all the connections of the endpoint, it orders them all, which `sequence` cannot across
  connections. An event takes it when it is told, and listeners get the events in that order,
  even those held until a `session-opened`. A session event forwarded while the endpoint has
  no listener is not told, so it takes none; the events of the endpoint itself are numbered
  with or without listeners, so a listener added later, or one that keeps only some types,
  sees gaps.
- No event of a session reaches the endpoint after its `session-ended`, even one that
  `onEvent(session, …)` still gets: the outgoing `frame` of a late write, a `write-failure`, a
  `handler-error`.
- `initiator` says which side ended the connection, never why: no event carries a cause.
  With `connectMemory`, `link.station.close()` and `link.csms.close()` are the station and the
  CSMS, and `link.disconnect(cause)` is neither.
- A connection that fails to open (no common offer, a link that has ended, a refused
  compatibility) gives no event and draws no id. One whose `ids` throw, or give 16 ids in a
  row that live connections have, throws what they threw or an `Error`, gives no event and
  leaves the link free, but the ids already drawn are spent: the station draws before the
  CSMS.
- Every `session-opened` is followed by exactly one `session-ended`. A session that fails to
  open once it has been told, because its transport throws in `subscribe` for instance, is
  ended at once, after the events held for it, with `initiator` `local`: this side ends it,
  unless its transport ended it before throwing, whose end stands.
  Its connection id leaves the live connections, so the `ids` may give it again, and the
  caller gets the error as it was thrown. With `connectMemory`, both sessions open or the
  link is closed: a CSMS session that fails to open closes it, as `link.csms.close()` does,
  so the station session, already open, ends with `peer`; a station session that fails to
  open closes it as `link.station.close()` does, and the CSMS opens none. Either way the
  link stays claimed. Over a WebSocket, this side then
  closes the connection with 1011, unless it was already closing, and `connection-closed`
  ends it after the `session-ended` ([WebSocket](websocket.md#failures)).
- Listeners are isolated as those of a session: one that throws or rejects changes nothing for
  the protocol or for the other listeners. A slow one delays every session of the endpoint,
  not only the one whose event it gets.
- An event told while a listener of the endpoint runs waits until every listener has had the
  current one: a listener that calls from an event is not entered again, and its calls are
  bounded by the outgoing queue all the same.

### Event streams

`events(endpoint, { buffer })` gives the events of an endpoint from now on, the same as
`onEvent(endpoint, …)` gets, as an `AsyncIterable` to read with `for await`. It may be called
before any connection. A session has no stream: it would never end, and `events` throws a
`TypeError` for one; listen to it with `onEvent`.

```ts
import { createCsms, defineOffer, events } from "@open-ocpp-stack/ocpp-ts";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

export const csms = createCsms({
  offers: [defineOffer({ version: "1.6", binding: "json", schemas })],
});

/** Tells each session that ends, until the stream has dropped an event. */
export async function watch(): Promise<number> {
  const stream = events(csms, { buffer: 1024, types: ["session-opened", "session-ended"] });
  for await (const event of stream) {
    // `event.type` is "session-opened" or "session-ended".
    if (event.type === "session-ended") console.warn(event.identity, event.initiator);
    // `break` ends the stream: it stops listening.
    if (stream.dropped > 0) break;
  }
  return stream.dropped;
}
```

- `buffer` is how many events the stream keeps for its reader: a safe integer from 1, or
  `events` throws a `RangeError`. It is required: a stream is always bounded. Options that are
  not an object, or `types` that is not a non-empty array of strings, throw a `TypeError`.
  The strings are not checked against the known types: a type no event has keeps nothing.
- `bufferBytes`, optional, is how many bytes the events the stream keeps may take: a safe
  integer from 1, or `events` throws a `RangeError`. It is `2 ** 20` (1 MiB) by default, as
  the `maxBytes` of the outgoing queue. The size of an event is the UTF-8 length of its JSON
  text (`JSON.stringify`), measured when the stream would keep it.
- An event is kept only when both `buffer` and `bufferBytes` allow it. Otherwise the stream
  drops the **new** event and counts it in `dropped`, a read-only count that only grows; an
  event larger than `bufferBytes` on its own is dropped even when nothing is kept. What it
  kept is never taken back, as a full outgoing queue refuses the new message rather than one
  already queued: the reader gets the events in their order, up to gaps that `dropped`
  measures. A later, smaller event may still fit where a larger one did not. A read gives the
  size of its event back to the budget. A read that waits gets the next event directly,
  outside the buffer and the budget, whatever its size.
- `types`, optional, keeps only the events of those types, and narrows the type of the events
  read. Events of other types are neither kept, measured nor counted.
- The stream is its own iterator, for one reader. It never ends by itself, not even when a
  session ends or `close` ends a connector or a listener, since an endpoint has no close:
  `return()`, which `break` calls in a `for await`, removes its listener, drops what it kept,
  frees its budget and ends every read that waits. Calling it again does nothing.
- It uses no timer and holds the endpoint's events only through its listener: a stream that is
  neither read nor ended keeps at most `buffer` events of at most `bufferBytes` in all, and
  counts the rest. The calls of the endpoint never wait for it.
- The stream is a listener of the endpoint like the others: it gets the events of each
  session in `sequence` order, and nothing of a session after its `session-ended`.

`bufferBytes` bounds the volume a stream holds ([#214][i214]), with these limits:

- It is the size of the serialized events, not the memory they take on the heap: a string
  shared by several events, such as the `identity` of a connection, is counted once per
  event that carries it.
- An event carries no payload, except the `raw` of [observed messages](#observed-messages): a diagnostic keeps only its `keyword`, `category`, `code` and
  `rule`, and what the peer sent goes only to the `capture` of an offer, right after the
  event, which the stream does not hold. Most strings a peer chooses are bounded before any
  event, as [events](#events) says: the message id of a `refused-frame`, or of its answer, has 37 UTF-16 code
  units at most, every other message id 36 (J16 §4.1.4, P4 §4.1.4), and the identity of a
  2.0.1 or 2.1 station 48 characters (J201 §3.1.1, J21 §3.1.1).
- Some strings have no length limit in the SDK by default, and only `bufferBytes` bounds what
  a stream holds of them: the identity of a 1.6 station (OCPP 1.6 gives no maximum: the
  WebSocket transport is bounded by the runtime's request header limit, or by the
  `maxIdentityLength` a listener opts into, in UTF-16 code units, the memory transport by
  nothing), and a `connectionId` from a custom `ids` port. A 1.6 identity refused beyond
  `maxIdentityLength` is told without the identity.

The stream is the sink: read it with `for await`, at the pace of the reader. No sink API is
offered, as it would add nothing to it: a slow reader never blocks the transport, since the
stream drops each new event once `buffer` or `bufferBytes` is full and counts it in
`dropped`, and `return()`, which `break` calls, removes its listener and drops what it held.
A reader that writes events elsewhere does it in its loop, and bounds that write itself.

## Not yet

- Any retry after a reconnection: the [WebSocket transport](websocket.md#lifecycle)
  reconnects a station and drains a `close`, but never sends again what a lost connection
  had. A connection whose write never ends is terminated over the `ws` adapters
  ([#219][i219]). Over a socket that does not tell when it wrote, the connection
  ends once the socket would hold more than `maxBufferedBytes` unsent
  ([#283][i283], [transport limits](#transport-limits)), but a WHATWG
  `WebSocket` cannot be terminated: its runtime may keep the socket and its
  unsent bytes until TCP gives up.
- Signed messages ([#54][i54], M6).
- SOAP sessions ([#30][i30], [#31][i31]).

[codes]: validation.md#error-codes
[i28]: https://github.com/open-ocpp-stack/ocpp-ts/issues/28
[i214]: https://github.com/open-ocpp-stack/ocpp-ts/issues/214
[i30]: https://github.com/open-ocpp-stack/ocpp-ts/issues/30
[i31]: https://github.com/open-ocpp-stack/ocpp-ts/issues/31
[i54]: https://github.com/open-ocpp-stack/ocpp-ts/issues/54
[i219]: https://github.com/open-ocpp-stack/ocpp-ts/issues/219
[i280]: https://github.com/open-ocpp-stack/ocpp-ts/issues/280
[i283]: https://github.com/open-ocpp-stack/ocpp-ts/issues/283
