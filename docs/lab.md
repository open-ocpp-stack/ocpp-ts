# Lab

`/lab` is a raw protocol laboratory for negative tests ([#32][i32]): it sends
what a conforming endpoint never would, and keeps what comes back as it came.
It speaks OCPP-J over WebSocket in both roles. The raw SOAP path over HTTP is
the next part of [#32][i32], independent of the SOAP codec: the Lab sends XML
documents the codec could not write. Corrupting the WebSocket framing or TLS is
out of its scope and belongs to [#285][i285].

A Lab connection has no endpoint, no session, no validator and no pending CALL
of its own: it holds a socket. So nothing it sends or receives can reach a
nominal session, and the defaults of a nominal session are never weakened by
it. The package's boundary check enforces it: what `lab/` imports is an
allowlist, `lab/`, `model/`, `rpc/ports`, `rpc/handshake` (types) and the
WebSocket adapter contract (`transports/websocket/core/`). What those reach in
turn never includes `rpc/endpoint`, `rpc/session`, a schema set or a nominal
transport, and no other module reaches `lab/`.

## Connecting

```ts
import WebSocket from "ws";
import { connectLab } from "@open-ocpp-stack/ocpp-ts/lab";
import { wsClient } from "@open-ocpp-stack/ocpp-ts/transports/websocket";

const result = await connectLab({
  url: "ws://127.0.0.1:8180/steve/websocket/CentralSystemService/LAB1",
  client: wsClient(WebSocket),
  protocols: ["ocpp1.6"],
});
if (!result.ok) throw new Error(result.error.kind);
const lab = result.value;
const sent = lab.sendCall("BootNotification", { chargePointVendor: 7 });
if (sent.ok) {
  const reply = await lab.awaitReply(sent.value.message.messageId!, { timeoutMs: 5000 });
}
```

- `url` is used as given: the Lab builds and checks no identity.
- `protocols` may hold any token, OCPP or not. Whatever the server selects,
  or none, is kept in `protocol` (`""` for none) rather than refused.
- `open` passes headers and TLS material to the adapter as they are: no
  security profile is planned or checked. An adapter that does not declare
  the capability is a `TypeError`.
- A handshake that fails resolves `http-status`, `tls`, `timeout`, `aborted`
  or `network`, and `subprotocol` when the server answered the upgrade and the
  runtime refused its selection itself, as `ws` does a token not offered or a
  missing one: `selected` is the token, absent for none. A malformed option
  throws a `TypeError` before any I/O.

## Listening

```ts
import { listenLab } from "@open-ocpp-stack/ocpp-ts/lab";

const stop = listenLab({
  server: wsServerAdapter(WebSocketServer, http),
  upgrade: ({ protocols }) => ({ accept: true, protocol: protocols[0] }),
  onConnection: (lab, info) => {
    lab.sendCall("Reset", { type: "Sideways" });
  },
});
```

`upgrade` decides each request: `{ accept: true, protocol? }` selects any
token, offered or not, or none; `{ accept: false, status }` refuses with a
status from 400 to 599. By default the first token offered is selected. An
`upgrade` that throws, or answers anything else, drops the connection without
an answer, since a throw there would escape into the host's event loop. An
`onConnection` that throws, or returns a promise that rejects, closes that
connection with 1011 and gives the error to `onError`, if given. No identity is
decoded and no security profile applies. `stop()` stops
listening and leaves open connections open.

## Sending

Every send queues one TEXT frame and returns the captured `LabFrame`, or
`closed` / `not-sent`. Nothing is validated or correlated:

| Method                | Frame                                              |
| --------------------- | -------------------------------------------------- |
| `sendText`            | the text as given: invalid JSON or OCPP included   |
| `sendCall`            | `[2, messageId, action, payload]`                  |
| `sendCallResult`      | `[3, messageId, payload]`                          |
| `sendCallError`       | `[4, messageId, code, description, details]`       |
| `sendCallResultError` | `[5, messageId, code, description, details]` (2.1) |
| `sendSend`            | `[6, messageId, action, payload]` (2.1)            |

`sendCall` takes its id from the `ids` port unless one is given, and the id,
the action and the payload may be anything JSON can carry: a wrong id type, an
unknown action, a payload missing a required member. A duplicate reply is two
sends of the same id.

## Receiving and matching

Each frame, in both directions, is captured with a `sequence` from 1, its
`direction`, `at` (the monotonic `now()` of the clock: for durations, not a
timestamp), its `kind` (`text`, `binary` or `oversized`,
a frame the runtime refused beyond `maxFrameBytes`), the text exactly as
received and, when the text is a JSON array, a lenient `message` reading: the
first member, the id when it is a string and the action of a CALL or SEND when
it is a string. A text that is no JSON array has no `message`. Frames and
messages are frozen to their leaves: a capture cannot be edited after the fact.

The Lab never assumes nominal correlation. A test states what it waits for:

- `next({ timeoutMs, match?, after? })` resolves the first received frame
  that matches, among those already captured and those to come, so a frame
  that arrived before the call is found. Successive waits read in order:
  `after` defaults to the last frame a wait returned. That cursor is shared,
  so give `after` to waits run concurrently.
- `awaitReply(messageId, { timeoutMs })` matches a CALLRESULT, CALLERROR or
  CALLRESULTERROR by id only, whatever else it holds.
- `expectSilence({ timeoutMs, match? })` succeeds only when no matching frame
  came and the connection stayed open. A matching frame (`frame`), an end of
  the connection (`closed`, with its code) and a lost frame the silence would
  cover (`capture-overflow`) are three distinct failures: a closed connection
  is never a silence.

A wait fails with `timeout`, `closed` with the code once the connection ended,
or `capture-overflow` when a received frame after `after` was lost before the
wait began: the capture cannot tell whether it matched. A `timeoutMs` that is
not finite and above 0, or a `match` that is not a function, rejects with a
`TypeError`. A `match` that throws rejects that wait with its error, clears its
timer, and leaves every other wait and the socket untouched.

## Capture bounds

`limits.maxCapturedFrames` (1,024 by default) and `limits.maxCapturedBytes`
(1 MiB of UTF-8 text) bound what a connection keeps. The capture is a ring: past
either bound the oldest frames are evicted, so it holds the most recent ones and
`frames()` returns them in order. A frame larger than `maxCapturedBytes` alone is
lost with every frame before it, so that what is lost is always a prefix of the
sequences. `lost()` gives how many frames were lost per direction, `through`, the
highest sequence lost, and `receivedThrough`, the highest received one, which
is what decides a `capture-overflow`. A frame is always given to the waits in
flight when it arrives, even one the capture then evicts.
`limits.maxFrameBytes` is the runtime bound of one frame, as in the
[WebSocket transport](websocket.md#limits).

A capture holds what was on the wire, credentials, identifiers and personal
data included: keep and share it as such.

## Closing

`close(code?, reason?)` starts the closing handshake, terminates the socket
when it takes longer than the handshake timeout (`connectLab`) or
`closeTimeoutMs` (`listenLab`, 10,000 by default), and resolves how the
connection ended: `{ code, clean }`. `closed` resolves the same, however it
ended.

## What is observable

The Lab works above the WebSocket adapter. It sees text, binary and oversized
frames and the close code. It does not see pings, pongs, fragmentation,
compression or TLS records, and it cannot produce invalid framing: those are
the adapter's, and [#285][i285] owns faults at that level.

[i32]: https://github.com/open-ocpp-stack/ocpp-ts/issues/32
[i285]: https://github.com/open-ocpp-stack/ocpp-ts/issues/285
