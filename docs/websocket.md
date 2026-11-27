# WebSocket transport

`/transports/websocket` carries [sessions](rpc.md) over OCPP-J: a station
connects to a CSMS, a CSMS listens for stations, and each side opens a session
on the version of the subprotocol the handshake selected. It supports 1.6,
2.0.1 and 2.1 over JSON. The design is recorded in
[ADR 0016](decisions/0016-websocket-transport-and-endpoint-events.md).

This is the minimal transport of [#25][i25]. The lifecycle of a connector,
reconnection and the drain of a `close` come with [#27][i27], the security
profiles with [#26][i26], and the events of the queue with [#28][i28].

Section references use these abbreviations for the pinned OCA documents (see
[normative provenance](normative-provenance.md)):

| Abbreviation | Document                              |
| ------------ | ------------------------------------- |
| J16          | OCPP-J 1.6 specification              |
| J201         | OCPP 2.0.1 Edition 4, Part 4 (OCPP-J) |
| P2-201       | OCPP 2.0.1 Edition 4, Part 2          |
| J21          | OCPP 2.1 Edition 2, Part 4 (OCPP-J)   |
| P2-21        | OCPP 2.1 Edition 2, Part 2            |

What OCPP leaves open is labelled **implementation policy**: the choice this
SDK made, which a later edition or [#29][i29] may change.

## API

The entry point imports no runtime. Each side takes the adapter of its runtime,
which the host builds from its own objects:

| Function                                 | Side    | Runtime                                                 |
| ---------------------------------------- | ------- | ------------------------------------------------------- |
| `wsClient(WebSocket)`                    | station | Node.js, with the `ws` package                          |
| `globalClient()`                         | station | the WHATWG `WebSocket` of browsers, Node.js 22+ and Bun |
| `wsServerAdapter(WebSocketServer, http)` | CSMS    | Node.js, with the `ws` package and a `node:http` server |
| `bunServerAdapter()`                     | CSMS    | `Bun.serve`                                             |

The published types need the `DOM` lib or `@types/node` in the host's
TypeScript configuration: the public API uses `AbortSignal`, which neither the
package nor its entry point declares.

`wsServerAdapter` takes the `WebSocketServer` class of `ws` and the HTTP server
whose upgrades it answers, not a `WebSocketServer` instance (ADR 0016, as
amended): it builds its own `noServer` server, with the `perMessageDeflate` of
[Compression](#compression), a `maxPayload` of `maxFrameBytes` and its own
subprotocol selection, and refuses a request before the upgrade by writing its
status line. A server built by the host could not guarantee a 101 without
`Sec-WebSocket-Protocol`, nor a 404 before the upgrade.

```ts
import { WebSocketServer } from "ws";
import { createServer } from "node:http";
import {
  listenWebSocket,
  wsServerAdapter,
  close,
} from "@open-ocpp-stack/ocpp-ts/transports/websocket";

const http = createServer();
const listener = listenWebSocket(csms, { server: wsServerAdapter(WebSocketServer, http) });
http.listen(9000);
// ...
await close(listener);
```

Under Bun, call `listenWebSocket` before `Bun.serve`, which reads the frame
limit and the compression of the adapter once:

```ts
const server = bunServerAdapter();
const listener = listenWebSocket(csms, { server });
Bun.serve({ port: 9000, fetch: server.fetch, websocket: server.websocket });
```

`fetch` answers every request it gets: a host that serves other requests calls
it for the upgrades only.

A station connects as one identity, appended to the URL, and gets its session:

```ts
import WebSocket from "ws";
import { connectWebSocket, wsClient, close } from "@open-ocpp-stack/ocpp-ts/transports/websocket";

const connected = await connectWebSocket(station, {
  url: "ws://127.0.0.1:9000/ocpp",
  identity: "CP1",
  client: wsClient(WebSocket), // globalClient() by default
});
if (connected.ok) {
  const { session, connectionId } = connected.value;
  // ...
  await close(connected.value);
}
```

- `connectWebSocket(station, options)` resolves a `Result` of a
  `WebSocketConnection` (its `connectionId` and its `session`) or a
  `HandshakeFailure`. A failed handshake creates no session.
- `listenWebSocket(csms, options)` returns a `WebSocketListener`. Its
  `onConnection` is called once for each connection it accepts, after its
  `session-opened`, with a frozen `AcceptedWebSocketConnection`: its
  `connectionId`, the station's `identity` and its `session`, typed by the
  offers of the CSMS. The CSMS may call the station from there, before the
  station sends anything:

  ```ts
  listenWebSocket(csms, {
    server,
    onConnection: ({ identity, session }) => {
      void call(session, "GetConfiguration", {});
    },
  });
  ```

  What `onConnection` returns is ignored, and so is what it throws or rejects
  with, as for an event listener: the connection, the others and the listener
  go on. Sessions also reach the application through the events and the
  middleware of the CSMS endpoint (`context.session`), as the
  [CSMS example](../examples/websocket-csms.ts) does.

- `close(target)` closes a connection with 1000, or stops a listener: it stops
  accepting, aborts the handshakes in progress and closes its connections with 1000. Every call gives the same promise.

The options are `ConnectWebSocketOptions` and `ListenWebSocketOptions`. Both take
`limits` and a `compatibility` that replaces that of the offers on the
connection. A listener also takes `duplicates`, `compression` and
`onConnection`.

## Handshake

### Subprotocol

The station offers the subprotocol of each of its offers (`ocpp1.6`,
`ocpp2.0.1`, `ocpp2.1`), in their order. The CSMS selects the first one offered
that it offers too, in the station's order, and skips the tokens it does not
know.

> "The exact OCPP version MUST be specified in the Sec-Websocket-Protocol
> field." — J16 §3.1.2. "The client lists the OCPP version(s) it supports in
> order of preference." — J201 §3.1.2, J21 §3.1.2.

When none is acceptable, the CSMS completes the handshake without the header,
then closes at once with 1002 (the code is implementation policy):

> "If the Central System does not agree to using one of the subprotocols offered
> by the client, it MUST complete the WebSocket handshake with a response without
> a Sec-WebSocket-Protocol header and then immediately close the WebSocket
> connection." — J16 §3.2; the same MUST for the CSMS in J201 §3.2 and J21 §3.3.

A station that offered none falls under the same rule: no edition names it, so
this is an interpretation. No edition says what a station does when the server
selects none, or one it did not offer. The station closes such a socket with
1002 and gets `subprotocol-absent` or `subprotocol-mismatch` (implementation
policy).

### Identity

The station appends its identity to the path of the URL, percent-encoded. The
CSMS takes the last path segment, percent-decoded; the query and the fragment
are left out.

> "the Charge Point modifies the OCPP-J endpoint URL by appending to the path
> first a '/' (U+002F SOLIDUS) and then a string uniquely identifying the Charge
> Point. This uniquely identifying string has to be percent-encoded as necessary
> as described in [RFC3986]." — J16 §3.1.1; the same rule in J201 §3.1.1 and
> J21 §3.1.1.

From 2.0.1, the identity is an identifierString (P2-201 §2.1.4, P2-21 §2.1.4)
where "the colon ":" character SHALL NOT be used", and "The maximum length of
the Charging Station identity is: 48 characters." (J201 §3.1.1, J21 §3.1.1). 1.6
gives neither a charset nor a length, and none is invented: any non-empty
identity passes on 1.6, but `.` and `..`. These two are dot segments, which URL
parsers and runtimes remove from a path, percent-encoded or not (RFC 3986
§5.2.4): both sides refuse them as `malformed`, on every version
(implementation policy).

The CSMS checks the identity for the version it selected, and refuses an
invalid one with 404 before any upgrade. The specifications ask for 404 only
for an identity the CSMS does not recognize:

> "If the Central System does not recognize the charge point identifier in the
> URL path, it SHOULD send an HTTP response with status 404 and abort the
> WebSocket connection as described in [RFC6455]." — J16 §3.2; the same SHOULD
> in J201 §3.2 and J21 §3.3.

The SDK does not know which identities a CSMS recognizes: it refuses only those
the version forbids (missing, malformed or too long). Answering those with the
same 404 is an interpretation of that SHOULD (implementation policy), not what
it states. The station checks its identity before any I/O, for every
version it offers, as the CSMS may select any of them (implementation policy).

### Failures

A refused handshake is a `HandshakeFailure`, returned to the station and told to
the CSMS as a `handshake-rejected` event. It carries nothing of the URL, its
query or userinfo, the headers or the runtime's error message.

| `kind`                 | When                                                                     |
| ---------------------- | ------------------------------------------------------------------------ |
| `subprotocol-absent`   | the station offered none, or the server selected none                    |
| `subprotocol-mismatch` | none is acceptable, or the server selected one the station did not offer |
| `identity`             | `missing`, `malformed` or `too-long` for the version                     |
| `http-status`          | the server refused the upgrade with this status (station side)           |
| `duplicate-identity`   | the identity has a connection, and the listener refuses duplicates       |
| `timeout`, `aborted`   | the handshake took longer than `handshakeTimeoutMs`, or was aborted      |
| `limit`                | beyond `maxPendingHandshakes` (`handshakes`) or `maxConnections`         |
| `network`              | the connection failed, or the runtime cannot tell why                    |
| `auth-refused`, `tls`  | not given yet: the security profiles of [#26][i26]                       |

`duplicate-identity` is told on the CSMS side only: the station sees the 409 as
`http-status`.

The CSMS answers before any upgrade, every status being implementation policy:
404 for an invalid identity (the interpretation above), 409 for a refused
duplicate and 503 beyond a limit. A request that passed these checks and that
the runtime refuses itself (with `ws`, a bad `Sec-WebSocket-Version` or
`Sec-WebSocket-Key`, for instance) is told at once as `network`, and its
pending slot is released. When the `ids` port of the endpoint throws while the
CSMS opens the session of an accepted connection, the socket closes with 1011,
the handshake is told as `aborted`, and the identity and the slot are released.
An accepted connection is told as
`connection-opened` before its `session-opened`, and `connection-closed` after
its `session-ended` ([events](rpc.md#events)).

On the CSMS side, the `offered` of a `subprotocol-mismatch` holds what the
station sent, bounded (implementation policy): at most 8 tokens, each kept only
when it is an RFC 7230 token of at most 32 characters, the others dropped,
never truncated.

## Limits

Every limit is implementation policy: OCPP gives no transport message size, no
ping default and no ping timeout (J16 §7, J201 §8.4 give `WebSocketPingInterval`
without a default).

| Limit                  | Default       | Beyond                                                     |
| ---------------------- | ------------- | ---------------------------------------------------------- |
| `maxFrameBytes`        | 1 MiB (UTF-8) | close 1009                                                 |
| binary frames          | refused       | close 1003                                                 |
| `pingIntervalMs`       | 30,000        | 0 disables the pings, as a `WebSocketPingInterval` of 0    |
| `pongTimeoutMs`        | 10,000        | the connection is dropped                                  |
| `handshakeTimeoutMs`   | 10,000        | `timeout`; also bounds the close of a replaced connection  |
| `maxPendingHandshakes` | 64            | 503 (listener)                                             |
| `maxConnections`       | none          | 503 (listener); counts the pending handshakes and the live |

An invalid limit is a programmer error: `listenWebSocket` and
`connectWebSocket` throw a `TypeError` before any I/O. `maxFrameBytes` is an
integer from 1 to 2^31 − 1; `maxPendingHandshakes` and `maxConnections` are
integers from 0 to 2^31 − 1, and `maxConnections` may also be `Infinity`, its
default; `pingIntervalMs` and `pongTimeoutMs` are finite and at least 0;
`handshakeTimeoutMs` is finite and above 0. A limit given as `undefined` takes
its default.

The outbound queue keeps the `QueueLimits` of the [session](rpc.md#limits).

### Close codes

OCPP names no close code (J16, J201, J21). These are implementation policy:

| Code | When                                                           |
| ---- | -------------------------------------------------------------- |
| 1000 | `close`, of a connection or of a listener                      |
| 1002 | a handshake completed without a subprotocol                    |
| 1003 | a binary frame                                                 |
| 1009 | a text beyond `maxFrameBytes`, once inflated when compressed   |
| 1011 | the `ids` port of the endpoint threw while opening the session |

### Compression

2.0.1 and 2.1 require the CSMS to support compression:

> "The CSMS (and Local Controller) SHALL support RFC 7692, WebSocket
> compression" — J201 §3.3, J21 §3.4.

A listener accepts the `permessage-deflate` a station offers, with no context
takeover either way. `compression: false` negotiates none. A compressed message
is bounded by `maxFrameBytes` once inflated: beyond it, the connection closes
with 1009 and a `limit` event, and nothing beyond the bound is kept. Both
adapters do it, as probes of `ws` 8.23 and Bun 1.4.5 show and the tests pin:

- `wsServerAdapter`: `maxPayload` bounds the message as `ws` inflates it. The
  adapter sets no window size of its own: `ws` answers 400 to an offer that
  asks for a smaller window than one it is given, so the window the station
  asks for, at most 15 bits (RFC 7692), stands.
- `bunServerAdapter`: `perMessageDeflate: true`, whose `maxPayloadLength`
  bounds the inflated message. Bun declines an offer it cannot honour, without
  refusing the handshake.

For the station, compression is optional and recommended there, and "When the
Charging Station detects that compression is not used, it is RECOMMENDED not to
close the connection". 1.6 recommends "not to use compression in any other form
than allowed as part of the WebSocket [RFC6455] specification." (J16 §5.1).
Whether `permessage-deflate` (RFC 7692, an extension negotiated through RFC 6455) is such a form is not said (unverified interpretation): a 1.6 listener
accepts it too, as only a station that offers it gets it, and the probes gave no
reason not to (implementation policy).

The station clients do not bound an inflated message themselves:

- `wsClient` does not offer `permessage-deflate` (it sets
  `perMessageDeflate: false`), so a station on `ws` never receives a
  compressed frame.
- `globalClient` offers it as its runtime does, which the WHATWG `WebSocket`
  does not let the SDK change. A station on it may receive compressed frames,
  and the runtime inflates each one before `maxFrameBytes` applies: the bound
  holds for what reaches the session, not for the memory the runtime spends on
  inflating (limitation).

## A second connection of an identity

No edition says what a CSMS does with a second connection of an identity that
is connected. `duplicates` decides (implementation policy):

- `"replace"` (default): once the new handshake is accepted, the first
  connection is closed, its session ends, then the new one opens. A first
  connection that does not close within `handshakeTimeoutMs` is terminated.
- `"refuse"`: the new handshake is refused with 409 and `duplicate-identity`.

From 2.0.1, the identity is an identifierString, which "is a case-insensitive
dataType" (P2-201 §2.1.4, P2-21 §2.1.4): `CP1` and `cp1` are one station. Its
duplicates, its message-id history and the bound on its orphaned handlers
(ADR 0015) are keyed on the identity in ASCII lowercase, while every event and
the connection given to `onConnection` carry the identity as received. 1.6
gives no case rule: the same key applies there (implementation policy), so a
listener that offers 1.6 and 2.x keys an identity alike whatever the version
of each connection. Only ASCII letters fold: U+212A KELVIN SIGN, which 1.6
accepts, stays apart from `k`.

Without authentication (profile 0), any peer that knows an identity can take over that identity's connection; profile 0 is a test setup only, as `docs/specification/README.md` says.
See the [specification](specification/README.md); the security profiles come
with [#26][i26].

## Runtimes

What each runtime can do, from the tests of this repository and probes of
Node.js 24 and Bun 1.4.5. No browser is tested here.

| Capability                                   | Node.js, `ws`            | Node.js, global `WebSocket` | Bun                               | Browser (untested)  |
| -------------------------------------------- | ------------------------ | --------------------------- | --------------------------------- | ------------------- |
| Station adapter                              | `wsClient`               | `globalClient`              | `globalClient`                    | `globalClient`      |
| CSMS adapter                                 | `wsServerAdapter`        | none                        | `bunServerAdapter`                | none                |
| Station offers `permessage-deflate`          | no                       | yes, cannot be disabled     | yes, cannot be disabled           | as the browser does |
| Frame limit before buffering                 | yes (station and CSMS)   | no: whole message first     | CSMS: yes; station: no            | no                  |
| Refused upgrade, station side                | `http-status` and status | `network`                   | `network`                         | `network`           |
| Absent and mismatched subprotocol told apart | yes                      | no: both `network`          | no: both `network`                | no                  |
| Station keepalive pings                      | yes                      | none                        | none                              | none                |
| CSMS keepalive pings                         | yes                      | -                           | yes, by the SDK (`idleTimeout` 0) | -                   |

What `Bun.serve` adds, from probes of Bun 1.4.5:

- Without a `Sec-WebSocket-Protocol` value, Bun echoes the first subprotocol
  offered, which the MUST above forbids. The adapter passes an empty value,
  with which Bun writes no header; a test reads the raw HTTP answer to prove it.
- The frame limit and the compression are read once, by `Bun.serve`: call
  `listenWebSocket` first. Beyond the limit, compressed or not, Bun closes the
  connection itself and the CSMS sees 1006.
- Bun cannot drop a request without answering: an aborted handshake gets 503,
  as does a request while nothing listens. A request that is not an upgrade gets
  426, and one Bun cannot upgrade 400.
- Bun resolves dot segments of the path, even percent-encoded, before `fetch`:
  `/ocpp/CP9/..` reaches the CSMS as `/ocpp/`, a missing identity, where `ws`
  gives the path as sent. The identity of such a path differs between the two
  adapters.

## Examples

[`websocket-csms.ts`](../examples/websocket-csms.ts) and
[`websocket-station.ts`](../examples/websocket-station.ts) exchange a
BootNotification: `ws` under Node.js, `Bun.serve` and the global `WebSocket`
under Bun. Each prints one line per step and exits with 0 on success.
`--subprotocol` restricts the CSMS to one version, or changes the one the
station offers, to show a refused handshake. The
[package verifier](package-boundaries.md#verification) runs them in each
consumer.

[i25]: https://github.com/open-ocpp-stack/ocpp-ts/issues/25
[i26]: https://github.com/open-ocpp-stack/ocpp-ts/issues/26
[i27]: https://github.com/open-ocpp-stack/ocpp-ts/issues/27
[i28]: https://github.com/open-ocpp-stack/ocpp-ts/issues/28
[i29]: https://github.com/open-ocpp-stack/ocpp-ts/issues/29
