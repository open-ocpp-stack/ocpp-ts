# Lab

`/lab` is a raw protocol laboratory for negative tests ([#32][i32]): it sends
what a conforming endpoint never would, and keeps what comes back as it came.
It speaks OCPP-J over WebSocket in both roles, and raw HTTP for OCPP-S
([HTTP](#http)). The HTTP part is independent of the SOAP codec: it parses no
XML and builds no envelope, so it sends documents the codec could not write,
and keeps bodies the codec would refuse. Corrupting the WebSocket framing or TLS
is out of its scope: the [lower-layer adapter](faults.md#below-the-frames) of
the tests does it ([#285][i285]).

A Lab connection has no endpoint, no session, no validator and no pending CALL
of its own: it holds a socket. So nothing it sends or receives can reach a
nominal session, and the defaults of a nominal session are never weakened by
it. The package's boundary check enforces it: what `lab/` imports is an
allowlist, `lab/`, `model/`, `rpc/ports`, `rpc/same-json` (the comparison of two
JSON values), `rpc/handshake` (types) and the
WebSocket adapter contract (`transports/websocket/core/`). What those reach in
turn never includes `rpc/endpoint`, `rpc/session`, a schema set or a nominal
transport, and no other module reaches `lab/`.

## The Lab or a session

A test that sends something wrong can use the Lab, or a nominal session with the
functions of `/rpc/testing`. What decides is what must go on beside the wrong
message:

| The test                                                                        | Use                                                                    |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Sends anything, and needs no station around it but its boot                     | the Lab                                                                |
| Has to tell a reply, a silence, a close and a lost frame apart                  | the Lab: each is an outcome of its own                                 |
| Has to choose the subprotocol, the identity or the answer to the upgrade freely | the Lab                                                                |
| Sends a known action with an invalid payload, while a station works             | [`submitUnchecked`](rpc.md#relaxed-validation), with its outcome       |
| Answers a CALL wrongly, while a station works                                   | [`uncheckedResponse`, `uncheckedCallError`](rpc.md#relaxed-validation) |
| Sends an unknown action or a malformed frame, while a station works             | [`sendRaw` and `claimFrames`](rpc.md#raw-frames)                       |

On the Lab, the test is the whole peer: it sends the BootNotification, and
answers the CALLs that the other side sends, which otherwise wait until their
deadline and may hold up what the test looks at. On a session all of that goes
on by itself, but a raw text has no outcome: the test says which frame answers
it, and watches the end of the connection, as the
[sample](rpc.md#raw-frames) does.

The two can be combined: a nominal station for the scenario, and a Lab
connection with another identity for the wrong frames.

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
  const reply = await lab.awaitReply(sent.value.message.value[1], { timeoutMs: 5000 });
}
```

- `url` is used as given: the Lab builds and checks no identity. To check one, see
  [`encodeStationIdentity`](websocket.md#identity).
- `protocols` may hold any token, OCPP or not. Whatever the server selects,
  or none, is kept in `protocol` (`""` for none) rather than refused.
- `open` passes headers and TLS material to the adapter as they are: no
  security profile is planned or checked. An adapter that does not declare
  the capability is a `TypeError`.
- A handshake that fails resolves `http-status`, `tls`, `timeout`, `aborted`
  or `network`, and `subprotocol` when the server answered the upgrade and the
  runtime refused its selection itself, as `ws` does a token not offered or a
  missing one: `selected` is the token, absent for none. `network` has the same
  [`reason`](websocket.md#failures) as for a station. A malformed option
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
`direction`, `at` (the monotonic `now()` of the clock, for durations),
`timestamp` (its wall-clock `date()`, in ISO 8601 and UTC), its `kind` (`text`, `binary` or `oversized`,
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
  CALLRESULTERROR by id only, whatever else it holds. The id may be of any
  type, and is compared as JSON: `7` is not `"7"`. Pass `message.value[1]` of the
  frame that `sendCall` returns: it is the id as it was sent, of any type, where
  `message.messageId` is there for a string only. `undefined` is refused, though
  `sendCall` sends it, as `null`: wait for `null` then. A
  peer that refuses an id may answer with another one: SteVe 3.15.0 answers a
  number with `null`, CitrineOS 2.0.0 with `"-1"`. Wait for these too with
  `next`, or `awaitReply(null, …)`.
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

## Tracing

`onFrame`, an option of `connectLab` and `listenLab`, is called with every frame
as it is captured, sent or received, once and in the order of `sequence`. A
trace needs neither a loop on `next` nor the capture, whose bounds then only
matter to the waits: a frame that the capture evicts was told before.

```ts
const trace: string[] = [];
const result = await connectLab({
  url,
  client: wsClient(WebSocket),
  protocols: ["ocpp1.6"],
  onFrame: ({ timestamp, direction, text }) => {
    if (text !== undefined) trace.push(`${timestamp} ${direction} ${text}`);
  },
});
```

`listenLab` calls it as `onFrame(frame, connection, info)`, with the `info` of
`onConnection`. A station may get a frame before `connectLab` resolves. The
listener only observes: what it throws, or a rejection of the promise that it
returns, goes nowhere and changes neither the waits nor the socket. A frame that
it sends is told once it has returned. The waits in flight take a frame before the
listener is told of it: what it sends or closes then cannot change their outcome,
and the code that awaits them runs after it. `closed` tells the end of the
connection.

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

## HTTP

`sendLabHttp({ url, body, headers, contentType, fetch })` sends one request as
it is given and reads the answer whole. The body is a string, sent as UTF-8, or
bytes sent as they are, UTF-8 or not: a malformed XML document, an undeclared
entity or a document in another encoding is the test's to write. Bytes are
copied when the call is made, a Node `Buffer` included, so changing them later
changes nothing sent or kept. `contentType` is the `Content-Type` header, sent
first, `application/soap+xml; charset=utf-8` by default
(`LAB_SOAP_CONTENT_TYPE`); `null` sends none. `headers` are `[name, value]`
pairs, in order, repeats kept. The method is `POST` by default, and any token is
passed on.

The request goes through a `fetch`, the global one by default: what it lets
through is its own. A browser's, and some runtimes', drop or refuse the header
names their `fetch` forbids, and a WHATWG `Headers` joins the repeats of a
received name with `", "`, except `Set-Cookie`. A redirect is an answer, never
followed (`redirect: "manual"`). A browser's `fetch` answers a redirect with an
opaque response, status 0 and no headers: the Lab returns it as it is, and a
test that asserts a redirect needs a runtime that exposes it, as Node, Bun and
Deno do.

Any status is an answer: `{ ok: true, value: { request, response } }`, each
with its headers, `text()` (the body decoded leniently, a byte that is no UTF-8
reads as U+FFFD), `bytes()` (a copy, byte for byte), and `at` and `timestamp`,
as a captured frame has them. The failures are:

| Failure              | When                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `timeout`            | past `timeoutMs` (30,000 by default) for the whole exchange, body included                  |
| `aborted`            | `signal` aborted first                                                                      |
| `network`            | the `fetch` rejected or the body stream failed, with its `cause`                            |
| `response-too-large` | a body past `maxResponseBytes` (1 MiB by default): its status and headers, none of its body |

A timeout and an abort end the exchange at once, whether or not the `fetch`
honours its signal. A body the exchange stops reading, for any of these, is
cancelled and its reader's lock released; an answer that arrives after the
exchange ended has its body cancelled on arrival, so that its connection is
freed. The body is read into one buffer, however many chunks it comes in.

`createLabHttpServer({ onRequest })` is an endpoint bound to no socket: give its
`listener` to a Node `http.createServer`, or call `handle(request)` from
another runtime's server, with the request's method, target, headers and body
bytes. `handle` copies the body before anything reads it, and the listener
copies each chunk as it arrives, so a buffer the caller or the runtime reuses
changes nothing kept.

The listener records a request in two entries. Its `head` is recorded as soon
as the runtime hands the request over, before its body: method, target,
headers and `action`. Its `request` follows, naming the head's sequence in
`head`, with a `state`:

| `state`      | When                                                      | Answer                   |
| ------------ | --------------------------------------------------------- | ------------------------ |
| `complete`   | the body was read whole                                   | what `onRequest` returns |
| `too-large`  | the body went past `maxRequestBytes` (1 MiB by default)   | 413, unread              |
| `incomplete` | the body never arrived whole: the peer went, or it failed | none                     |

Over the listener, an answered request therefore takes three entries in the
capture, `head`, `request` and `answer`, and counts three against
`maxCapturedFrames`; over `handle` it takes two. A head with no request after
it is a request whose body is still arriving. `handle` is given a body in hand,
so it records the request alone, with no `head`; a body past `maxRequestBytes`
is refused before it is copied or read, whatever its size. A slow or stalled body is the host server's to time out
(`requestTimeout`, `headersTimeout` in Node): the Lab sets no timer on it.

A request carries `text()`, `bytes()` and `action`: the `action` parameter of
its `Content-Type` (SOAP 1.2), its quoted-string escapes honoured and a `;`
inside quotes kept, else its `SOAPAction` header (SOAP 1.1), unquoted, as
`readLabSoapAction` reads them. Reading stops at a malformed parameter, so an
unterminated quote yields no action rather than one made up from it. The body is
never read for it.

A complete request is answered with what `onRequest` returns,
`{ status, headers, body }`, a status from 200 to 599; 202 with no body by
default, as a SOAP 1.2 one-way exchange. An `onRequest` that throws, rejects or
returns anything else answers 500, and its error goes to `onError`, whose own
throw or rejection goes nowhere, never to the host's event loop. The answer is
recorded with the sequence of the request it `answers`, when it is handed to
the runtime: a write the runtime then fails, because the peer went, is not told
apart from one it completed.

The server's capture is the one of a connection, with the same
[bounds](#capture-bounds). `maxCapturedBytes` counts the UTF-8 bytes of the
method, the target, every header name and value and the body bytes of each
entry; it does not count the overhead of the objects that hold them. `next`
reads requests, never heads, and `expectSilence` fails `request` on the first
head or request that matches, with it as `entry`: a request that started breaks
the silence whether or not its body ever arrives. Its `match` reads what a head
and a request share. Both fail `capture-overflow` when the entry to read was
evicted, and `captured()` and `lost()` give both directions. `stop()` ends the
waits: every one ends `ended`, with `{ kind: "stopped" }`. A request that
started before it is still read, recorded and answered; one that starts after
is answered 503 without being recorded. What was captured before `stop()` stays
readable through `captured()` and `lost()`, and `next` still returns a held
request that matches; only a wait no held entry answers ends `ended`. The socket stays the server's: closing
it is the host's.

## What is observable

The Lab works above the WebSocket adapter. It sees text, binary and oversized
frames and the close code. Over HTTP it works above the `fetch` and the
runtime's server: it sees headers as they hand them over, and neither chunking,
connection reuse nor the request line as written. It does not see pings, pongs, fragmentation,
compression or TLS records, and it cannot produce invalid framing: those are
the adapter's, and the [lower-layer adapter](faults.md#below-the-frames) writes
faults at that level ([#285][i285]).

The Lab is a peer that sends what it is told. To put a nominal session of this
SDK under lost, late, repeated or reordered frames instead, see
[fault injection](faults.md).

[i32]: https://github.com/open-ocpp-stack/ocpp-ts/issues/32
[i285]: https://github.com/open-ocpp-stack/ocpp-ts/issues/285
