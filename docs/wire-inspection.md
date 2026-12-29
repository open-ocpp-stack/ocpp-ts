# Wire inspection

The `/wire` entry point provides a passive inspector for OCPP-J traffic. A
caller that relays or terminates a connection shows it each text frame it sends
or receives, and gets back an observation: who sent the frame, its size and the
envelope metadata the [OCPP-J codec](ocpp-j-codec.md) reads from it. The
inspector never sends, changes or blocks anything, and it never throws.

Native endpoint and RPC events are tracked by #28 and gateway integration by
#36. The export to Open OCPP Trace is [a package of its own](#open-ocpp-trace-v11-mapping).

## What is observed

- **Observed** is the text the caller hands to `observe`: a WebSocket text
  message, or the text a caller decoded from a binary frame, or an HTTP body.
  When the text did not come from a text message, the caller says so with
  `encoding` (`"binary"` or `"lossy-binary"`); the inspector passes the value
  through and never checks it. Nothing is claimed about TCP segments, TLS
  records or WebSocket fragments: the inspector sees what the caller saw after
  those layers.
- **Decoded** means the result of `decodeFrame(raw, { version })`: the
  envelope checks of the codec for the negotiated version, the same checks a
  receiver runs. The inspector has no parser of its own.
- **Validated** means checked against the message schemas. The inspector does
  not do it; schema validation belongs to
  [`/validation`](validation.md). [Decoded capture](#validating-the-payloads)
  hands the consumer what it needs to do it.

## API

```ts
import { createWireInspector } from "@open-ocpp-stack/ocpp-ts/wire";
import type { WireObservation } from "@open-ocpp-stack/ocpp-ts/wire";

type Socket = {
  onText(listener: (text: string) => void): void;
  send(text: string): void;
};

export function relay(station: Socket, csms: Socket, log: (value: unknown) => void) {
  const inspector = createWireInspector({
    onObservation: (observation: WireObservation) => log(observation),
    onError: (error) => log(error),
  });

  station.onText((text) => {
    csms.send(text);
    inspector.observe(text, {
      direction: "station-to-csms",
      version: "2.0.1",
      encoding: "text",
      connection: { chargePointId: "CP-1" },
    });
  });
}
```

`createWireInspector(options)` returns `{ observe(raw, context) }`. Options:

| Option          | Default            | Meaning                                                                                                                           |
| --------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `capture`       | `"metadata"`       | What the observation keeps beyond the envelope: `"metadata"`, nothing; `"raw"`, the text; `"decoded"`, the result of the decoding |
| `maxRawLength`  | `65536`            | UTF-8 bytes of text kept in raw capture                                                                                           |
| `onObservation` | none               | Receives each observation; unless it is a function, inspection is off                                                             |
| `onError`       | none               | Receives observer failures, clock failures and context failures                                                                   |
| `now`           | `() => new Date()` | Clock used for `timestamp`                                                                                                        |

`maxRawLength` must be a non-negative safe integer, whatever the capture mode;
any other value is a programmer error and `createWireInspector` throws
`TypeError`. This is the only throw.

The context is checked in two places only: a `null` or `undefined` context
goes to `onError`, and a `version` that is not a supported version goes to
`onError` with an observation that has empty `metadata`. `direction` and
`encoding` are passed through to the observation unchecked.

The context of each call carries `direction` (`"station-to-csms"` or
`"csms-to-station"`, named after the peers like the model `Role`), the
negotiated `version` used to decode, and the optional `encoding` and
`connection`. `connection` is an open record (session id, tenant,
`chargePointId`, ...) that the observation keeps by reference.

A `WireObservation` holds:

| Field        | Content                                                                           |
| ------------ | --------------------------------------------------------------------------------- |
| `direction`  | From the context                                                                  |
| `version`    | From the context                                                                  |
| `timestamp`  | ISO 8601 UTC string from the clock                                                |
| `encoding`   | From the context, absent when the context has none                                |
| `connection` | The context's object itself, absent when the context has none                     |
| `size`       | UTF-8 byte length of the whole observed text, as `TextEncoder` counts it          |
| `truncated`  | `true` iff `raw` holds fewer bytes than `size`; always `false` in the other modes |
| `metadata`   | Envelope facts, below                                                             |
| `raw`        | Raw capture only: the observed text, or a prefix of it                            |
| `decoded`    | Decoded capture only: the `DecodeResult` that `metadata` was read from            |

`metadata` has these optional fields:

- `messageType`: element 0 of the frame, or the type the codec's diagnostic
  read from a refused frame;
- `messageId`: element 1, or the id the diagnostic read from a refused frame;
- `action`: on a CALL (element 2, or element 3 of the signed 5-element form,
  P4 §7.1) and on a SEND;
- `errorCode`: on a CALLERROR and a CALLRESULTERROR;
- `cut`: which of `messageId`, `action` and `errorCode` were cut, absent when none was;
- `diagnostic`: the codec's refusal reason (`invalid-json`,
  `invalid-message-id`, ...), set iff `decodeFrame` refused the frame.

These strings come from the peer, so each is bounded: a `messageId` beyond the
36 UTF-16 code units of a message id (J16 §4.1.4, P4 §4.1.4), which only a
refused frame can carry, and an `action` or `errorCode` beyond 64, are cut to
those code units and marked with `…`, one more code unit. A surrogate pair
across the cut is left out whole. A string within its limit is kept as it was read: it may end with `…` too, so `cut`,
and not the mark, tells a cut string. The 36
are those of a `refused-frame` event, and the 64 those of the action names in
the messages of the validator, an implementation policy.

The same bounding is `boundText(text, limit)`, exported for a consumer that reports
the strings it reads itself.

The observation and its metadata are frozen. `decoded` is not: it is the codec's own
result, not a copy.

## Payload limits

In raw capture, `raw` is the input string itself (the same reference) when its
UTF-8 length fits in `maxRawLength`. Otherwise it is `input.slice(0, k)`, the
longest prefix that fits, and `truncated` is `true`. The cut never splits a
surrogate pair: a pair that would cross the limit is left out whole. A lone
surrogate counts 3 bytes, as `TextEncoder` encodes it to U+FFFD. With
`maxRawLength: 0`, a non-empty frame keeps an empty `raw` and is truncated; an
empty frame is not.

`size` is always the length of the whole input, truncated or not, and in every
capture mode. It is counted without allocating an encoded copy, by
`Buffer.byteLength` where the runtime has it, as Node, Bun and Deno do, and by a scan of
the text elsewhere. Both give the same number, lone surrogates included. The choice
is made once, when the inspector is created: a polyfill of `Buffer` counts if it is loaded
before, and must count as `TextEncoder` does.

The text is never parsed into a new string, re-encoded or normalised.
Whitespace, key order, duplicate keys, unicode escapes, a lone surrogate, a
U+FFFD left by a lossy binary decode and numbers JSON cannot represent exactly
all stay as received (`packages/sdk/test/wire-inspect-fidelity.test.ts`).

## Privacy default

Metadata only is the default. An observation in that mode carries no payload,
no error description or details, and no `raw` key at all: only the envelope
facts above, the size and what the caller put in the context. The text is
kept only when the caller asks for `capture: "raw"`, and then at most
`maxRawLength` bytes of it.

`capture: "decoded"` keeps everything: the payload, the error details and, in
`decoded.raw`, the whole text. Nothing in it is bounded or redacted, and
`maxRawLength` does not apply. An observer that keeps or logs it decides what to
leave out; one that only checks payloads lets it go when it returns.

## Validating the payloads

A relay that checks payloads needs the frame, which the metadata do not carry. Decoded
capture hands it the result of the decoding that gave the metadata, so that each frame
is parsed once. The rest is a composition of the public parts:

```ts
import { authorizeAction, createValidator } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import { boundText, createWireInspector, readFrameParts } from "@open-ocpp-stack/ocpp-ts/wire";
import type { WireObservation } from "@open-ocpp-stack/ocpp-ts/wire";

const version = "1.6";
const validator = createValidator({ version, schemas });
const maxPending = 100;

/**
 * Checks the frames of one conversation, a station and one CSMS: create one checker per
 * CSMS, mirrors included. Each answers the same CALL under the same id, for itself.
 */
export function createChecker(report: (...problem: string[]) => void) {
  // The action of each CALL of this conversation without a reply yet, by its sender and
  // its id: each peer chooses its own ids.
  const pending = new Map<string, string>();

  return ({ direction, decoded }: WireObservation) => {
    if (decoded === undefined) return;
    if (!decoded.ok) {
      const { messageId = "", action = "", errorCode = "" } = readFrameParts(decoded.value);
      const name = boundText(action || errorCode, 64);
      report(decoded.diagnostic.reason, boundText(messageId, 36), name);
      return;
    }
    const { messageType, messageId = "", action, payload } = readFrameParts(decoded.frame);
    const [sender, receiver] =
      direction === "station-to-csms"
        ? (["station", "csms"] as const)
        : (["csms", "station"] as const);
    const check = (name: string, kind: "request" | "response") => {
      // A null payload stands for an empty one (J16 Table 4).
      const checked = validator.safeParse(name, kind, payload ?? {});
      if (checked.ok) return;
      for (const { code, instancePath, missingProperty } of checked.error.diagnostics) {
        // The name apart: in a JSON Pointer, its `~` and `/` would have to be escaped.
        const missing = missingProperty === undefined ? [] : ["lacks", missingProperty];
        report(boundText(name, 64), kind, code, JSON.stringify(instancePath), ...missing);
      }
    };

    if (messageType === 2 && action !== undefined) {
      const key = `${sender} ${messageId}`;
      pending.delete(key);
      pending.set(key, action);
      // A CALL may never get its reply: the oldest is forgotten.
      if (pending.size > maxPending) pending.delete(pending.keys().next().value!);
      const allowed = authorizeAction({ version, action, frame: "call", sender, receiver });
      if (allowed.ok) check(action, "request");
      else report(allowed.error.reason, boundText(action, 64));
      return;
    }
    // Only a CALLRESULT or a CALLERROR answers a CALL. On 2.1, a SEND answers nothing, and a
    // CALLRESULTERROR answers a CALLRESULT: neither ends a CALL that has the same id.
    if (messageType !== 3 && messageType !== 4) return;
    const key = `${receiver} ${messageId}`;
    const answered = pending.get(key);
    pending.delete(key);
    if (messageType === 3 && answered !== undefined) check(answered, "response");
  };
}

const problems: string[] = [];
const inspectorOf = (conversation: string) =>
  createWireInspector({
    capture: "decoded",
    onObservation: createChecker((...problem) => {
      problems.push([conversation, ...problem].join(" "));
    }),
  });
const primary = inspectorOf("primary");
const mirror = inspectorOf("mirror");
const fromStation = { version, direction: "station-to-csms" } as const;
const fromCsms = { version, direction: "csms-to-station" } as const;

// One CALL, relayed to two CSMSs, which answer it under the same id.
for (const inspector of [primary, mirror]) {
  inspector.observe('[2,"1","Heartbeat",null]', fromStation);
}
primary.observe('[4,"1","InternalError","",{}]', fromCsms);
mirror.observe('[3,"1",{}]', fromCsms);
primary.observe('[2,"2","Reset",{"type":"Soft"}]', fromStation);
primary.observe('[4,"3","GenericError","No details"]', fromCsms);

const [missing, direction, refused] = problems;
// mirror Heartbeat response OccurenceConstraintViolation "" lacks currentTime
console.log(missing);
// primary direction-not-allowed Reset
console.log(direction);
// primary invalid-arity 3 GenericError
console.log(refused);
```

What the sample settles, and a relay must settle for itself:

- **Correlation.** A response names no action, so its CALL must be remembered. The
  memory belongs to one conversation, a station and one CSMS: in a gateway with mirrors,
  one CALL is answered by each CSMS under the same id, and each answer is checked against
  its own conversation, so each has its own checker. A CALLRESULT or a CALLERROR ends the
  CALL, and nothing else does. The memory is bounded, because a peer may never answer.
- **A `null` payload.** The [codec](ocpp-j-codec.md#frames-per-version) accepts it, as
  J16 Table 4 and P4 §4.1.5 allow it for an empty payload, and the validator refuses it,
  since the schemas describe objects. An observer therefore validates `payload ?? {}`: a
  `null` is then valid exactly where `{}` is. The SDK's own sessions are stricter, and
  refuse such a frame ([RPC](rpc.md)): a relay reports what the texts allow, not what
  one receiver accepts.
- **A refused frame.** `decoded.value` is its JSON value, unchecked, and
  [`readFrameParts`](ocpp-j-codec.md#the-parts-of-a-frame) finds in it the id, the action
  or the error code that a log or an archive wants. No payload of a refused frame is
  validated here.
- **The strings of the peer** in `decoded` have any length: `boundText` cuts those that
  are reported. The diagnostics of the validator name the schema's properties only.

## Disabled inspector

An inspector whose `onObservation` is not a function is disabled: absent,
`undefined`, or a runtime `null` from an untyped caller or a deserialized
configuration. `observe` then returns at once: it reads neither the context nor the clock, computes no size and does
not decode. Callers can keep the `observe` call in their hot path and turn
inspection on by configuration; there is no separate switch.

`packages/sdk/test/wire-inspect-disabled.test.ts` proves it: it replaces the codec module
with a counting wrapper, observes valid, refused and truncated frames through
a disabled inspector, and asserts zero decodes and zero clock reads. The same
file shows that an enabled inspector decodes exactly once per call, so the
counter is wired.

## Cost

An enabled inspector costs one `decodeFrame`, plus about half a microsecond per frame,
most of it the timestamp. Medians on an OCPP 1.6 `MeterValues` with 1, 8 and 80 sampled
values, in metadata capture, on one machine; the ratio matters more than the times:

| Frame   | Runtime      | `decodeFrame` | `observe` | Ratio | Ratio before #416 |
| ------- | ------------ | ------------- | --------- | ----- | ----------------- |
| 226 B   | Node 22.24.0 | 0.60 µs       | 1.15 µs   | 1.9   | 2.8               |
| 926 B   | Node 22.24.0 | 1.46 µs       | 2.11 µs   | 1.4   | 2.7               |
| 8,196 B | Node 22.24.0 | 11.3 µs       | 12.2 µs   | 1.1   | 2.5               |
| 226 B   | Bun 1.4.5    | 0.47 µs       | 0.82 µs   | 1.7   | 2.3               |
| 926 B   | Bun 1.4.5    | 1.09 µs       | 1.51 µs   | 1.4   | 2.6               |
| 8,196 B | Bun 1.4.5    | 10.5 µs       | 11.0 µs   | 1.0   | 2.0               |

Without `Buffer`, in a browser, the cost is that of the last column. So is that of a text
beyond `maxRawLength` in raw capture, which is scanned to find where to cut it.

## Observer containment

`observe` returns `void`, never throws and never rejects, whatever the input,
the context or the callbacks do:

- a synchronous throw from `onObservation` and a rejection of the promise it
  returns are both passed to `onError`, so no unhandled rejection is left
  behind. `observe` does not wait for that promise;
- a throw from `onError` itself is swallowed; without `onError`, failures are
  dropped;
- a `context.version` that is not a supported version at runtime still
  produces an observation, with empty `metadata` and no decode, and a
  `TypeError` goes to `onError`;
- a `null` or `undefined` context goes to `onError` and produces nothing.

Decoding runs synchronously inside `observe`; only the observer's own
asynchronous work is detached from the caller.

## Clock

`timestamp` comes from `now().toISOString()`. Tests and replays inject a fixed
or simulated clock with `now`. A clock that throws, or returns an invalid
`Date`, goes to `onError` and that call emits no observation. The clock is not
read when the inspector is disabled.

## Statelessness

Each `observe` call stands alone. The inspector keeps no table of pending
calls, so it does not correlate a CALLRESULT or a CALLERROR with its CALL:
those observations carry a `messageId` but no `action`. Correlation belongs to
the session layer (#28) or to a consumer that tracks message ids, as in
[the sample above](#validating-the-payloads).

## Difference from `decodeFrame`

`decodeFrame(raw, { version })` is the decoder the session uses. It returns
the parsed frame, or a diagnostic with the response the refused frame is owed.

`createWireInspector` is for observation: it decodes with the same codec for
the negotiated version, returns metadata, and the codec's result only on request,
adds direction, size, time and connection, controls whether the text is kept, and
contains every failure. It does not replace `decodeFrame` in the session.

## Relay guarantee

A relay that shows each text message to the inspector and then forwards it
delivers the same string it received. `packages/sdk/test/wire-relay.test.ts` runs such a
relay on 1.2, 1.5, 1.6, 2.0.1 and 2.1, in both directions, with a valid frame of
each type the version defines and the fidelity vectors (refused frames, truncated
JSON, whitespace, unicode, lone surrogates, an unknown vendor action, an
unknown message type). It asserts that the far side receives the same string,
hence the same UTF-8 bytes, that the observation's `raw` is that same string
with its full `size` and `truncated` false, and that forwarding goes on when
the observer throws or rejects. String identity matters: UTF-8 encoding turns
a lone surrogate into U+FFFD, so a byte comparison alone cannot tell them
apart.

## Open OCPP Trace v1.1 mapping

[Open OCPP Trace](https://github.com/open-ocpp-trace/specification) records
are JSON lines described by `schema/trace-v1.schema.json` in that repository;
the schema allows extra properties. A `WireObservation` holds what a mapper
needs to write a version 1.1 record. This contract has no dependency on any
Trace SDK. `traceObservation` of the optional package
[`@open-ocpp-stack/ocpp-ts-trace`](../packages/trace/README.md) writes the record, and
`traceMessage` that of a message observed by an endpoint or a session.

| Trace field                          | Required | Source in `WireObservation`                     | Notes                                                                |
| ------------------------------------ | -------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| `schemaVersion`                      | yes      | constant                                        | `"1.1"`                                                              |
| `timestamp`                          | yes      | `timestamp`                                     | `date-time`                                                          |
| `transport`                          | yes      | constant                                        | `json` or `soap`; always `json` here                                 |
| `direction`                          | yes      | `direction`                                     | `station-to-csms` to `cp-to-csms`, `csms-to-station` to `csms-to-cp` |
| `messageType`                        | yes      | `metadata.messageType`                          | 2 to `CALL`, 3 to `CALLRESULT`, 4 to `CALLERROR`; see below          |
| `ocppVersion`                        | no       | `version`                                       |                                                                      |
| `chargePointId`                      | no       | `connection.chargePointId`                      | Only when the caller supplies it                                     |
| `connectorId`                        | no       | none                                            | Payload-level, not derivable from the envelope                       |
| `messageId`                          | no       | `metadata.messageId`                            | Cut beyond 36 code units; see below                                  |
| `action`                             | no       | `metadata.action`                               | CALL only; cut beyond 64 code units; see below                       |
| `payload`                            | no       | `decoded`, or `raw` decoded by the mapper       | Decoded or raw capture only                                          |
| `error.code`                         | no       | `metadata.errorCode`                            | Cut beyond 64 code units; see below                                  |
| `error.description`, `error.details` | no       | `decoded`, or `raw` decoded by the mapper       | Decoded or raw capture only                                          |
| `raw`                                | no       | `raw`                                           | Verbatim; must decode to the record's other fields                   |
| `meta`                               | no       | `encoding`, `connection`, `metadata.diagnostic` |                                                                      |

### What a mapper must know

The package follows these rules; another mapper has to.

- Message types 5 (CALLRESULTERROR) and 6 (SEND) have no Trace `messageType`
  value: these observations cannot be written as v1.1 records.
- A frame the codec refuses may still be one that Trace represents, such as a CALLERROR
  without details or an id over 36 characters: in decoded capture, a mapper reads it
  with `readFrameParts(decoded.value)`. The parts say what was read, not that they are
  the whole frame: a type written as text (`"3"`) reads as the integer, and elements in
  excess are left out. A mapper that writes `raw`, which must decode to the record's
  fields, first checks the type and the length of `decoded.value`.
- An undecodable frame (`invalid-json`, `not-an-array`,
  `unknown-message-type`, or a refused frame whose diagnostic read no type)
  and an observation made with an unsupported runtime version cannot satisfy
  the required `messageType`: they carry no `metadata.messageType`, or one
  outside 2 to 4.
- A truncated or metadata-only observation must omit `raw`, and `payload`
  with it, because a record's `raw` must decode to the record's fields.
- A `messageId`, `action` or `errorCode` that `metadata.cut` names no longer
  matches `raw`: a mapper must take that field from `raw`, or omit `raw`, as
  for a truncated observation.
- `action` on a CALLRESULT or a CALLERROR needs correlation with the CALL,
  which the stateless inspector does not do: a `message-observed` event has it.
- The signed CALL of OCPP 2.0.1 and 2.1 (P4-201/P4-21 §7.1,
  `SignedCallFrame` in `packages/sdk/src/wire/frames.ts`) has 5 elements:
  element 2 is the extension object, element 3 the `-Signed` action that
  `metadata.action` reports, and element 4 the JWS payload. A mapper that
  decodes `raw` by position must handle this form rather than read element 3
  as the payload; extracting the payload from the JWS is #54.
