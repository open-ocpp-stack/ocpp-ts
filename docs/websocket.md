# WebSocket transport

`/transports/websocket` carries [sessions](rpc.md) over OCPP-J: a station
connects to a CSMS, a CSMS listens for stations, and each side opens a session
on the version of the subprotocol the handshake selected. It supports 1.6,
2.0.1 and 2.1 over JSON. On 2.0.1 and 2.1, a session drops a signed CALL, with
no reply and no event: signed messages wait for [#54][i54] (M6). The design is
recorded in
[ADR 0016](decisions/0016-websocket-transport-and-endpoint-events.md).

This is the transport of [#25][i25] with the
[security profiles](#security-profiles) of [#26][i26] and the
[lifecycle](#lifecycle) of [#27][i27]. A message that the queue of a session
refuses gives its [`queue-full` event](rpc.md#events).

M3 delivered this transport in
[0.0.1-alpha.3](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.3).
The [runtime and interoperability matrix](interop/README.md#supported-runtime-and-interoperability-matrix)
separates adapter tests from external qualification: peer exchanges use profile
0 without compression, and SEND/CALLRESULTERROR lack capable pinned peers.
The [runtime limits](#runtimes), including the Bun CSMS adapters' refusal of profile 3 and
WHATWG socket termination limits, still apply.

Section references use these abbreviations for the pinned OCA documents (see
[normative provenance](normative-provenance.md)):

| Abbreviation | Document                              |
| ------------ | ------------------------------------- |
| J16          | OCPP-J 1.6 specification              |
| J16E         | OCPP-J 1.6 errata sheet, 2025-04      |
| SW16         | OCPP 1.6 Security Whitepaper          |
| J201         | OCPP 2.0.1 Edition 4, Part 4 (OCPP-J) |
| P2-201       | OCPP 2.0.1 Edition 4, Part 2          |
| E201         | the errata of OCPP 2.0.1              |
| J21          | OCPP 2.1 Edition 2, Part 4 (OCPP-J)   |
| P2-21        | OCPP 2.1 Edition 2, Part 2            |
| E21          | the errata of OCPP 2.1                |

Each rule is labelled as in [reference sources](reference-sources.md): a
**normative** rule cites the pinned edition, its section and its requirement
level. What OCPP leaves open is labelled **implementation policy**: the choice
this SDK made, which a later edition or [#38][i38] may change. An
**interpretation** or an **unverified** claim says what is still owed.

## API

The entry point imports no runtime. Each side takes the adapter of its runtime,
which the host builds from its own objects:

| Function                                 | Side    | Runtime                                                 |
| ---------------------------------------- | ------- | ------------------------------------------------------- |
| `wsClient(WebSocket)`                    | station | Node.js, with the `ws` package                          |
| `globalClient()`                         | station | the WHATWG `WebSocket` of browsers, Node.js 22+ and Bun |
| `wsServerAdapter(WebSocketServer, http)` | CSMS    | Node.js, with the `ws` package and a `node:http` server |
| `bunServerAdapter()`                     | CSMS    | `Bun.serve`                                             |

On Node.js, the tests of this repository run `globalClient` on 26.15.1, and
`package:verify` runs a station on it, from the packed package, against a CSMS
on `ws` on every Node.js of the CI matrix: 22.13.0, 24.0.0, 24.22.3 and 26.0.0
(see [package verification](package-boundaries.md)). No browser is tested.

The published types need the `DOM` lib or `@types/node` in the host's
TypeScript configuration: the public API uses `AbortSignal`, which neither the
package nor its entry point declares.

Another runtime needs a custom adapter, a `ClientAdapter` or a
`ServerAdapter`, typed from the entry point alone with these types:

| Type             | For a custom adapter                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `ClientOutcome`  | what a `ClientAdapter` passes to the `done` of `open`: the handshake opened or how it failed  |
| `ClientSocket`   | the socket of an `open` outcome, with the subprotocol the server selected (`""` for none)     |
| `UpgradeRequest` | what a `ServerAdapter` gives `listen`'s callback for each upgrade: accept, refuse or abort it |
| `AcceptedSocket` | the socket an accepted upgrade hands back, with the `ConnectionInfo` of its request           |
| `Socket`         | what both sockets share: the operations of the host's socket the core calls                   |
| `SocketListener` | what the core sets with `listen`, which the adapter calls from the host's socket events       |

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

- `onSession`, an option, is called with each session of the station: that of the first connection, and
  that of each [reconnection](#the-handle-across-connections). It comes after the `session-opened` of the
  session and before its first frame. Its second argument has the `connectionId` and the `identity` of the connection. Register the handlers there, and what else belongs to a session, such as
  `onInvalidCall` or `claimFrames` of a [simulator](rpc.md#relaxed-validation): the CSMS may send a CALL as soon as the connection opens.
  [Middleware](rpc.md#middleware) is an option of the endpoint, and applies to every session by itself.

  ```ts
  await connectWebSocket(station, {
    url,
    identity: "CP1",
    reconnect: { backoff },
    onSession: (session) => {
      onCall(session, "Reset", () => ({ status: "Accepted" }));
    },
  });
  ```

  It must not be asynchronous, since no frame waits for it: start a call from it with `void`. When it throws, or returns a
  promise or another thenable, the connection closes with 1011 and the connector for good, and no frame
  already received reaches the handlers it registered: `connectWebSocket` rejects with the
  error on the first connection, and `close(connection)` on a later one. It is not called when an event
  listener closed the connection from its opening events.

- `connectWebSocket(station, options)` resolves a `Result` of a
  `WebSocketConnection` (its `state`, and the `connectionId` and the `session`
  of its current connection) or a `ConnectFailure`: a `HandshakeFailure`, an
  `InvalidState` ([lifecycle](#lifecycle)), or a `WebSocketConfigurationError`
  for a [security configuration](#configuration-errors) it refuses before any
  I/O. A failed handshake creates no session.
- `listenWebSocket(csms, options)` returns a `WebSocketListener`. Its
  `onConnection` is called once for each connection it accepts, after
  `authorize` allowed it and after its `session-opened`, with a frozen `AcceptedWebSocketConnection`: its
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

  When an event listener closes the listener from the `session-opened` of a
  connection, `onConnection` is not called for that connection.

- `close(target, { drain })` closes a station connector with 1000, or stops a
  listener: it stops accepting, aborts the handshakes in progress and closes
  its connections with 1001. Every call gives the same promise
  ([shutdown](#shutdown)).

The options are `ConnectWebSocketOptions` and `ListenWebSocketOptions`. Both take
`limits` and a `compatibility` that replaces that of the offers on the
connection. A station also takes `reconnect`, `onSession`, `signal` and `security` (its
[profile and credentials](#station-the-security-option)). A listener also takes
`duplicates`, `identityCase` (see
[a second connection of an identity](#a-second-connection-of-an-identity)),
`compression`, `onConnection`, and `security` and `authorize`
([its profile and who it lets in](#listener-security-and-authorize)).

## Handshake

### Subprotocol

The station offers the subprotocol of each of its offers (`ocpp1.2`,
`ocpp1.5`, `ocpp1.6`, `ocpp2.0.1`, `ocpp2.1`), in their order. The CSMS selects the first one offered
that it offers too, in the station's order, and skips the tokens it does not
know.

OCPP 1.2 and 1.5 have the `ocpp1.2` and `ocpp1.5` of J16 §3.1.2 (Table 1),
which names the tokens and no binding: their payloads are the binding this
project derives ([OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md#sessions),
#90). An endpoint that offers either has security profile 0 only: the
profiles are those of the 1.6 Security Whitepaper (implementation policy).
`connectWebSocket` refuses another with `unsupported-profile`, and
`listenWebSocket` throws a `TypeError`. What a replay against SteVe found is
in [OCPP 1.2J and 1.5J interoperability](interop/legacy-json.md).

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
gives neither a charset nor a length, and none is invented: by default, any
non-empty identity passes on 1.6, but `.` and `..`. These two are dot segments,
which URL parsers and runtimes remove from a path, percent-encoded or not (RFC
3986 §5.2.4): both sides refuse them as `malformed`, on every version
(implementation policy).

A listener can opt into a maximum for 1.6 with `limits.maxIdentityLength`
(implementation policy, see [limits](#limits)): the most UTF-16 code units
(`length`) of the identity once percent-decoded, so `%41` counts one, and so
does U+212A KELVIN SIGN, three bytes in UTF-8. A longer 1.6 identity is refused
as `too-long`, with 404, and its `handshake-rejected` event carries no
identity, as for every identity the listener cannot take. It changes nothing on
2.0.1 and 2.1, whose 48 characters stay.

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
it states. The identities the application does not know are `authorize`'s to
tell, with `reason: "unknown-identity"`, which answers that SHOULD
([the order of the checks](#listener-security-and-authorize)). The station checks its identity before any I/O, for every
version it offers, as the CSMS may select any of them (implementation policy).

`encodeStationIdentity(identity, versions)` is that check of the station, alone
([#485](https://github.com/open-ocpp-stack/ocpp-ts/issues/485)). It gives the path segment that
`connectWebSocket` appends to its `url`, or the same `identity` failure, and makes no I/O:

```ts
import { encodeStationIdentity } from "@open-ocpp-stack/ocpp-ts/transports/websocket";

// { ok: true, value: "RDAM%20123" }
encodeStationIdentity("RDAM 123", ["1.6"]);
// { ok: false, error: { kind: "identity", reason: "malformed" } }: 2.0.1 has no colon
encodeStationIdentity("CP:1", ["1.6", "2.0.1"]);
```

It is for an application that opens the socket itself, and so could send a frame before the SDK
refuses the identity:

- **A simulator** calls it with every version that the station offers, before it opens anything. An
  `identity` failure is one of the configuration: another attempt gives the same, so it schedules none.
- **A gateway** calls it with the identity already decoded, and the version of the connection that it
  relays, to build the URL of the next hop.

Of its rules:

- The identity must be valid for each of `versions`, as for `connectWebSocket`, and the failure is that
  of the first one that refuses it. OCPP 1.2 and 1.5 take what 1.6 takes. Anything but a list, an
  empty one or an unknown version throws a `TypeError`: none has rules to check. `connectWebSocket`
  never meets it, as an endpoint has an offer at least.
- It is the check of the station. The `limits.maxIdentityLength` of a listener is the choice of that
  CSMS, and `unknown` the answer of its application: it tells neither.
- At profiles 1 and 2 an identity with a colon, which 1.6 takes, is refused by the
  [configuration](#configuration-errors) (`identity-colon`), not here.
- No option relaxes it. A test that needs an invalid identity on the wire opens its connection with the
  [Lab](lab.md), which uses its `url` as given.

### Failures

A refused handshake is a `HandshakeFailure`, returned to the station and told to
the CSMS as a `handshake-rejected` event. It carries nothing of the URL, its
query or userinfo, the headers or the runtime's error message.

| `kind`                 | When                                                                     |
| ---------------------- | ------------------------------------------------------------------------ |
| `subprotocol-absent`   | the station offered none, or the server selected none                    |
| `subprotocol-mismatch` | none is acceptable, or the server selected one the station did not offer |
| `identity`             | `missing`, `malformed` or `too-long` for the version, or `unknown`       |
| `http-status`          | the server refused the upgrade with this status (station side)           |
| `duplicate-identity`   | the identity has a connection, and the listener refuses duplicates       |
| `timeout`, `aborted`   | the handshake took longer than `handshakeTimeoutMs`, or was aborted      |
| `limit`                | `handshakes`, `connections` or `kept`: see [limits](#limits)             |
| `network`              | the connection failed, with a `reason` when the runtime tells it         |
| `auth-refused`         | the Basic header or `authorize` refused the request (CSMS side)          |
| `tls`                  | `certificate`, `identity-mismatch` or `protocol`: see below              |

The `reason` of `network` is one of a closed list, read from the error code of the
runtime and never from its message. Only `wsClient` gives it, and only when it knows
the code: a WHATWG `WebSocket` tells nothing. It says what the runtime reported, and is
no diagnosis of the server.

| `reason`            | When                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `refused`           | nothing listens on the port, or a firewall refuses it                                                           |
| `name-not-resolved` | the host name does not exist, or no name server answered                                                        |
| `unreachable`       | there is no route to the host, or it did not answer the TCP connection in time                                  |
| `reset`             | the connection was cut before the server answered the upgrade, as a CSMS does that refuses a client certificate |

`duplicate-identity` and `auth-refused` are told on the CSMS side only: the
station sees the 409 or the 401 as `http-status`. A station on `wsClient` gets
`tls` when TLS fails; a CSMS tells `tls` when a request at profile 2 or 3 is not
over TLS (`protocol`), has no verified client certificate at profile 3
(`certificate`), or has one whose CN is not the serial number `authorize`
accepted with at profile 3 (`identity-mismatch`), as
[the order of the checks](#listener-security-and-authorize) says.

The CSMS answers before any upgrade, every status being implementation policy:
404 for an invalid identity (the interpretation above) or one `authorize` does
not know, 401 for a refused authentication, 409 for a refused duplicate and 503 beyond a limit, and drops a
request that fails its transport security without an answer. A request that
passed these checks and that
the runtime refuses itself (with `ws`, a bad `Sec-WebSocket-Version` or
`Sec-WebSocket-Key`, for instance) is told at once as `network`, and its
pending slot is released. When the `ids` port of the endpoint throws while the
CSMS opens the session of an accepted connection, the socket closes with 1011,
the handshake is told as `aborted`, and the identity and the slot are released.
When the session itself fails to open, once `connection-opened` was told, it
is ended with `local` ([endpoint events](rpc.md#endpoint-events)), the
connection is closed with 1011, unless it was already closing (a
`connection-opened` listener that closed the listener, say, whose 1001 stands),
and told as `connection-closed`, no
`handshake-rejected` follows, and its end releases the identity and the slot.
A station attempt gets the same close, and its connect rejects with the error
as it was thrown. A listener has no caller to hand the error to: the failure
is seen only as `session-ended` with `local`, then `connection-closed` with
1011, or with the code of the close already started.
An accepted connection is told as
`connection-opened` before its `session-opened`, and `connection-closed` after
its `session-ended` ([events](rpc.md#events)). `connection-opened` carries the
`compression` of the handshake, as far as the adapter can tell
([compression](#compression)).

On the CSMS side, the `offered` of a `subprotocol-mismatch` holds what the
station sent, bounded (implementation policy): at most 8 tokens, each kept only
when it is an RFC 7230 token of at most 32 characters, the others dropped,
never truncated.

## Lifecycle

How a station connector, its connections and a CSMS listener start, reconnect,
stay alive and close. [Sessions and RPC](rpc.md) says what a session does with
its messages, and what [the end of a connection](rpc.md#end-of-the-connection)
settles.

### States

Each `connectWebSocket` call starts one **station connector**. Its handle, a
`WebSocketConnection`, has a read-only `state` (`ConnectorState`):

| State            | Meaning                                                                                                                                                                                                                                                                | Moves to                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `connecting`     | An attempt is in progress.                                                                                                                                                                                                                                             | `connected`, `reconnect-wait`, `closed` |
| `connected`      | Its connection is open.                                                                                                                                                                                                                                                | `reconnect-wait`, `closed`              |
| `reconnect-wait` | With `reconnect`, it waits before its next attempt.                                                                                                                                                                                                                    | `connecting`, `closed`                  |
| `closed`         | `close` ended it, its first attempt failed, without `reconnect` its connection ended, or a `backoff`, an ids port or the scheduler threw during a reconnection ([reconnection](#reconnection)): it frees the identity and `close(connection)` rejects with that error. | none                                    |

A **connection** exists once its handshake succeeded: it is born `open`, and
goes `open → closing → closed`; a peer's close ends an open connection at once.
`connecting` and `failed` are states of an attempt, never of a connection: a
failed handshake is a `HandshakeFailure`. That state is internal: a station
sees the state of its connector.

A **listener** of `listenWebSocket` has a read-only `state` (`ListenerState`):
`listening` until `close`, `closing` while its connections end, then `closed`.

### A second connect of the same identity

While a connector of the same station and the same identity is not `closed`,
`connecting` included, a second `connectWebSocket` resolves
`{ ok: false, error: { kind: "invalid-state", state } }`, `state` being that
connector's, before any I/O. Other identities, and other stations, connect as
they would. Once the first connector is `closed`, after a failed first attempt
included, the identity is free again.

### Aborting a connect

`connectWebSocket(station, { …, signal })` takes an `AbortSignal`. An abort
during the handshake resolves `{ ok: false, error: { kind: "aborted" } }`: no
session opens, and a socket that the runtime opens afterwards is closed. A
signal already aborted makes no I/O and holds no identity. Once connected, the
signal does nothing: `close(connection)` ends the connection.

### Reconnection

Reconnection is opt-in, for a station only:
`connectWebSocket(station, { …, reconnect: { backoff } })`. `backoff(attempt)`
gives the delay, in milliseconds, before each attempt.

Once a connection that **opened** ends other than by `close` (the peer closed
it, the network lost it, a limit or the [pong timeout](#liveness) closed it),
the connector moves to `reconnect-wait`, tells a `reconnect-scheduled` event
with `attempt`, `delay` and `identity`, after the `connection-closed` of the
lost connection, waits on the endpoint `Scheduler`, then makes a new attempt in
`connecting`. `attempt` is 1 after the loss, and one more after each failed
attempt; a connection that opens starts again at 1. A reconnection's handshake
times out as any other.

The first attempt is not retried: its failure is returned at once, as without
`reconnect`. J201 §5.4 and J21 §5.4 reconnect "When the connection is lost".
P2-201 B10.FR.09 (and P2-21, identical) says "The Charging Station SHOULD NOT
stop trying to reconnect to the CSMS": retrying a first attempt is the
application's, which can loop on `connectWebSocket` with the delays of
`retryBackOff` and stop with its `signal`. See [limitations](#limitations).

A `backoff` that throws, or gives a delay that is not a finite number of at
least 0, is a programmer error: the connector closes, frees the identity, and
`close(connection)` rejects with what it threw, or a `TypeError`. So does an
ids port that throws while a reconnection opens.

#### `retryBackOff`

`retryBackOff({ waitMinimum, randomRange, repeatTimes, random })` builds a
`backoff` from the algorithm of OCPP 2.0.1 and 2.1:

> "The first reconnection attempts SHALL be after a back-off time of:
> RetryBackOffWaitMinimum seconds, plus a random value with a maximum of
> RetryBackOffRandomRange seconds. After every failed reconnection attempt the
> Charging Station SHALL double the previous back-off time, with a maximum of
> RetryBackOffRepeatTimes, adding a new random value with a maximum of
> RetryBackOffRandomRange seconds to every reconnection attempt. After
> RetryBackOffRepeatTimes reconnection attempts, the Charging Station SHALL keep
> reconnecting with the last back-off time, not increasing it any further. After
> a successful connection the backoff wait timer SHALL be reset to
> RetryBackOffWaitMinimum seconds." — J201 §5.4, J21 §5.4.

The delay of `attempt` is
`waitMinimum * 2 ** min(attempt - 1, repeatTimes) + random() * randomRange`.
Interpretation: the base wait doubles after each failed attempt, at most
`repeatTimes` times; a fresh random part is added to every attempt and is never
doubled; the connector starts again at attempt 1 after a connection opens.

- All values are in **milliseconds**, as the `Scheduler`. The `RetryBackOff*`
  keys are in seconds, "Required yes" and without default (J201 §8.1–8.3, J21
  §8.1–8.3): multiply them by 1000. The SDK gives no default.
- `random` draws in `[0, 1)`, from `globalThis.crypto` by default. A draw
  outside it, `NaN` included, throws a `TypeError`, which closes the connector
  as any backoff that throws.
- `random` draws in `[0, 1)`, from `globalThis.crypto.getRandomValues` by
  default; inject it for deterministic tests.
- OCPP 1.6 has no back-off keys. J16E §3.4 only says, after a 404, "The Charge
  Point SHALL retry with an appropriate back-off mechanism to prevent
  overloading the Central System". Using `retryBackOff` with 1.6 is
  implementation policy.

### The handle across connections

The handle always gives the **current** connection: `connectionId` and
`session` are getters. Until a reconnection opens, they give the ended
connection; once it opens, the new one.

- Each connection has a new session, without the handlers of the previous one: register them in
  [`onSession`](#api), which every session goes through.
- Read `handle.session` from the `session-opened` of the new connection on. The
  listeners of its `connection-opened` already read the new `connectionId` and
  the `connected` state, but still the previous session.
- When the session of a reconnection fails to open, the connector closes and
  `close(connection)` rejects with the error. The handle then gives the
  previous `session` and `connectionId` again, together: the failed session
  was never registered, so a `call` on it would throw, where one on the
  previous session fails as `closed`. While it opened, the listeners of its
  `connection-opened` read the failed `connectionId` but still the previous
  session, and those of its `session-opened` read the failed `connectionId`
  and the failed session.
- A `session` copied out of the handle stays that of its connection. Once that
  connection ended, its calls settle as at any end of a connection and fail as
  `closed` afterwards.
- Nothing is replayed ([ADR 0012](decisions/0012-outbound-scheduling-of-sessions.md)):
  a CALL whose write had started when the connection dropped ends as
  `outcome-unknown`, `closed`; one still queued ends as `closed`. None is
  written on the next connection.
- Each connection has a new `connectionId`, never that of the connection it
  follows: the connector draws again when the ids port repeats it. Only that
  id is held, so a connector that reconnects for years keeps no id of every
  connection it had; older ids are as unique as the ids port makes them.
- The SDK sends no BootNotification on its own. "When reconnecting, a Charging
  Station SHOULD NOT send a BootNotification unless one or more of the elements
  in the BootNotification have changed since the last connection" (J201 §5.4;
  J16 §5.4 says the same in lowercase): that is the application's.

### Liveness

The ping/pong of the WebSocket transport is the liveness check: a pong that
does not come within `pongTimeoutMs` of a ping drops the connection, ended with
the initiator `network`, and with `reconnect`, the connector then reconnects.
`pingIntervalMs` of 0 disables the pings, as a `WebSocketPingInterval` of 0
does (J16 §7 Table 8, J201 §8.4). Both defaults ([limits](#limits)) are
implementation policy: no edition gives a default `WebSocketPingInterval` (J16
§7 Table 8, J201 §8.4, J21 §8.4), and none was found that defines a pong
timeout (unverified).

The connection is dropped by terminating the socket. A socket without
`terminate`, as a custom adapter may have, is closed with 1001 instead (1006 is
never sent), and the SDK ends the connection when the socket tells its close
or, at the latest, `handshakeTimeoutMs` after the missed pong: `connection-closed`
with the code 1006, `clean: false` and the initiator `network`, and nothing
that socket tells afterwards is heard. That end is the SDK's: the runtime may
keep the socket itself until it gives up on its own.

The default client, `globalClient`, pings under Bun only, whose `WebSocket` has
a `ping`. The WHATWG `WebSocket` of Node.js and of a browser has none, so its
connection has no keepalive: a station that needs one on Node.js takes
`wsClient`.

A CSMS may change `WebSocketPingInterval` while the station is connected.
`setPingInterval(connection, ms)` applies it to a station connector without
closing its connection:

```ts
import { onCall } from "@open-ocpp-stack/ocpp-ts";
import { setPingInterval } from "@open-ocpp-stack/ocpp-ts/transports/websocket";

// `connection` is what `connectWebSocket` gave. As every handler, this one is of
// one session: with `reconnect`, `onSession` registers it on each.
onCall(connection.session, "ChangeConfiguration", ({ key, value }) => {
  if (key !== "WebSocketPingInterval") return { status: "NotSupported" };
  // Decimal digits only: `Number` reads "" as 0, which would stop the pings.
  if (!/^\d+$/.test(value)) return { status: "Rejected" };
  // The variable is in seconds, the interval in milliseconds.
  const ms = Number(value) * 1000;
  if (!Number.isSafeInteger(ms)) return { status: "Rejected" };
  setPingInterval(connection, ms);
  return { status: "Accepted" };
});
```

- The next ping leaves `ms` after the call. 0 sends no more of them, and a later
  call starts them again. A ping already sent still waits for its pong.
- The connections that `reconnect` opens afterwards have that interval too,
  also when it is given while the connector waits or connects. A new
  `connectWebSocket` starts from its own `limits`.
- It does nothing on a closed connector, nor on a socket that cannot ping. An
  `ms` that is not a finite number from 0 is a `TypeError`.
- A listener has no such function: its `pingIntervalMs` holds for all its
  connections.

There is no idle timeout: "The Client (Charging Station) SHALL keep this
WebSocket connection open all the time." — J201 §3.1, J21 §3.1.

### Shutdown

`close(target, { drain })` closes a station connector or a listener. `drain`
(`CloseOptions`) is in milliseconds, 0 by default.

1. **Stop admitting.** A connector schedules no reconnection: `close` cancels a
   wait, or aborts an attempt in progress. A listener accepts no new upgrade and
   aborts its handshakes in progress; each, and each upgrade that comes while it
   closes, is told as `handshake-rejected` with the failure `aborted`.
2. **Wait.** While `drain` lasts, a CALL or a SEND that the application makes
   fails as after the end of the connection (`closed`) and is not written. The
   CALLs that come are handled as usual, and their replies written. The wait
   ends once no CALL awaits its reply, no SEND is being written and no handler
   is in flight, or once `drain` has elapsed.
3. **Close.** The socket closes with **1000** for a connector, **1001** (going
   away) for the connections of a listener ([close codes](#close-codes)). The
   end of the connection then settles what is left (ADR 0012): a CALL whose
   reply has not come is `outcome-unknown`, and a reply that comes later is too
   late.
4. **Bound.** A peer that does not complete the closing handshake within
   `handshakeTimeoutMs` (of the connector's or the listener's `limits`) is
   terminated when the socket can be (`ws`). A socket that cannot, such as a
   WHATWG `WebSocket` (the default client), is ended by the SDK at that bound:
   `connection-closed` with the code 1006, `clean: false` and the initiator
   `local`, and nothing that socket tells afterwards is heard. Its runtime may
   keep the socket until it gives up on its own: the WHATWG `WebSocket` has no
   way to terminate it. A connection already closing because a pong did not
   come or a write did not end ([liveness](#liveness), [limits](#limits)), or
   closed with 1009 for a frame over `maxFrameBytes` or 1003 for a binary
   frame, keeps that close and its bound, which `close` then waits for: it
   still settles within `handshakeTimeoutMs` of that close. The initiator of
   such an end stays `network` or `limit`, and a 1009 or 1003 connection that
   was terminated keeps that code.

`close` is idempotent: every call gives the same promise, which resolves once
every connection it closed has ended. The options of a later call, its `drain`
included, are ignored. No timer or listener of the SDK survives it, and no
socket it can terminate. It resolves for every expected outcome, and rejects
only with a programmer error thrown by an injected port (the `backoff`, the ids,
the scheduler) or by the drain of a session (ADR 0001).

### Limitations

- The first attempt of a connector is never retried, even with `reconnect`. An
  application that must keep trying, as P2-201 B10.FR.09 recommends, loops
  itself with `retryBackOff` and `signal`.
- A `backoff` that throws surfaces through `close(connection)`, not where the
  reconnection was scheduled.
- `close` takes a second parameter, so `listeners.map(close)` no longer
  type-checks: `Array.prototype.map` passes the index there. Write
  `listeners.map((listener) => close(listener))`.

## Limits

Every limit is implementation policy: OCPP gives no transport message size, no
ping default and no ping timeout (J16 §7, J201 §8.4 give `WebSocketPingInterval`
without a default).

| Limit                  | Default       | Beyond                                                                                                                           |
| ---------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `maxFrameBytes`        | 1 MiB (UTF-8) | close 1009                                                                                                                       |
| binary frames          | refused       | close 1003                                                                                                                       |
| `pingIntervalMs`       | 30,000        | 0 disables the pings, as a `WebSocketPingInterval` of 0; [`setPingInterval`](#liveness) changes it later                         |
| `pongTimeoutMs`        | 10,000        | the connection is dropped ([liveness](#liveness))                                                                                |
| `writeTimeoutMs`       | 30,000        | `write`; the connection is terminated (`ws` adapter only)                                                                        |
| `maxBufferedBytes`     | 4 MiB (UTF-8) | `write`; the text is not handed over and the connection ends (sockets without `sendWithCompletion` only)                         |
| `handshakeTimeoutMs`   | 10,000        | `timeout`; also bounds every close this side starts                                                                              |
| `maxPendingHandshakes` | 64            | 503 (listener)                                                                                                                   |
| `maxConnections`       | none          | 503 (listener); counts the pending handshakes and the live                                                                       |
| `maxKeptFrames`        | 64            | `kept`; the replacement is terminated, or closed with 1000 ([second connection](#a-second-connection-of-an-identity)) (listener) |
| `maxKeptBytes`         | 1 MiB (UTF-8) | `kept`; the replacement is terminated, or closed with 1000 ([second connection](#a-second-connection-of-an-identity)) (listener) |
| `maxIdentityLength`    | none          | 404, `identity` / `too-long` (listener, 1.6 only: see [identity](#identity))                                                     |

An invalid limit is a programmer error: `listenWebSocket` and
`connectWebSocket` throw a `TypeError` before any I/O. `maxFrameBytes` and
`maxBufferedBytes` are integers from 1 to 2^31 − 1; `maxPendingHandshakes`, `maxKeptFrames`,
`maxKeptBytes` and `maxConnections` are integers from 0 to 2^31 − 1, and
`maxConnections` may also be `Infinity`, its
default; `maxIdentityLength` is an integer from 1 to 2^31 − 1, or `Infinity`,
which says "no maximum" as its default does; `pingIntervalMs` and
`pongTimeoutMs` are finite and at least 0;
`handshakeTimeoutMs` and `writeTimeoutMs` are finite and above 0. A limit given
as `undefined` takes its default.

`writeTimeoutMs` bounds each write of a connection, station and CSMS alike,
from the moment the text is handed to the socket until the socket tells it was
written. A write still pending then reports a `limit` event with the bound
`write`, rejects with its outcome unknown, as does every other write pending,
and the connection is terminated without a close frame: the peer sees 1006, and
the connection ends with the initiator `limit`. Only a socket that tells when
it wrote is bounded so: the `ws` adapters, whose sockets have
`sendWithCompletion`. A Bun or WHATWG socket takes the text at once and never
tells when it wrote it: `maxBufferedBytes` bounds it instead (below). A socket
that tells when it wrote but has no
`terminate`, as a custom adapter may, is closed with 1001 instead, as when a
pong does not come: the writes pending still reject, and the connection ends
once the socket tells its close, with the code 1006 and the initiator `limit`,
or at the latest `handshakeTimeoutMs` after the timeout, `clean: false`. The
SDK then hears nothing more of that socket, which its runtime may keep until it
gives up on its own.

A socket that tells when it wrote tells a failure too, and only one kind of
failure proves anything: a `NotTransmittedError` given to the `done` of
`sendWithCompletion` says that no byte of the text left, which an adapter that
holds texts back, as a simulated link does, can know. Its CALL fails as
`transport`, not handed over, and the adapter's message is not kept. Any other
error leaves the outcome unknown (`outcome-unknown`, reason `transport`)
([#471](https://github.com/open-ocpp-stack/ocpp-ts/issues/471)).

`maxBufferedBytes` bounds what a socket without `sendWithCompletion` holds
unsent: the WHATWG `WebSocket` of `globalClient` (Node.js, Bun, a browser) and
the socket of `bunServerAdapter`, which take a text at once. Before handing a
text to such a socket, the SDK reads the bytes it holds unsent, as it reports
them in `bufferedAmount` (B), and measures the text in UTF-8 (T). When B is
above 0 and B + T is above `maxBufferedBytes`, the text is not handed over: its
write fails as not transmitted (`NotTransmittedError`), a `limit` event names
the bound `write`, and the connection ends with the initiator `limit`, as at
`writeTimeoutMs`; the operations pending end with their outcome unknown. B + T
equal to the bound passes. A socket that holds nothing takes one text whatever
its size: the bound caps what the SDK lets pile up, not the size of one
message. A text handed over is only taken: the SDK never learns whether it was
sent. A socket that reports no `bufferedAmount`, as a custom adapter may give,
is not bounded so, and a socket with `sendWithCompletion` (the `ws` adapters)
is bounded by `writeTimeoutMs` instead.

An adapter that wraps another one to hold its texts back, as a simulated link does, gives
its sockets a `sendWithCompletion`, so the SDK no longer checks the socket behind them.
`connectWebSocket` hands `ClientAdapter.open` the bound that applies, its default included,
in `limits.maxBufferedBytes`
([#484](https://github.com/open-ocpp-stack/ocpp-ts/issues/484)), and the adapter makes the
check when it hands a text to an inner socket without `sendWithCompletion`, not when it takes
the text from the session:

```ts
import { NotTransmittedError } from "@open-ocpp-stack/ocpp-ts/rpc";
import type { ClientAdapter, ClientSocket } from "@open-ocpp-stack/ocpp-ts/transports/websocket";

/** Holds each text `ms` milliseconds before `inner` sends it. */
export function delayed(inner: ClientAdapter, ms: number): ClientAdapter {
  return {
    ...inner,
    open: (url, protocols, limits, done, options) =>
      inner.open(
        url,
        protocols,
        limits,
        (outcome) =>
          done(
            outcome.kind === "open"
              ? { kind: "open", socket: hold(outcome.socket, ms, limits.maxBufferedBytes) }
              : outcome,
          ),
        options,
      ),
  };
}

function hold(socket: ClientSocket, ms: number, max = Number.POSITIVE_INFINITY): ClientSocket {
  /** What is told of each text held, by the timer that holds it. */
  const waiting = new Map<ReturnType<typeof setTimeout>, (error?: unknown) => void>();
  const take = (text: string, done: (error?: unknown) => void): void => {
    const timer = setTimeout(() => {
      waiting.delete(timer);
      release(text, done);
    }, ms);
    waiting.set(timer, done);
  };
  /** The connection ends: no text held can leave any more. Each is told once. */
  const drop = (): void => {
    for (const [timer, done] of waiting) {
      clearTimeout(timer);
      waiting.delete(timer);
      done(new NotTransmittedError("Closed while held"));
    }
  };
  const release = (text: string, done: (error?: unknown) => void): void => {
    if (socket.readyState !== 1) return done(new NotTransmittedError("Closed while held"));
    // A socket that tells when it wrote is bounded by `writeTimeoutMs`.
    if (socket.sendWithCompletion) return socket.sendWithCompletion(text, done);
    // As the SDK does: a socket that holds nothing takes one text whatever its size, so
    // `max` bounds what piles up, not one text.
    const held = socket.bufferedAmount ?? 0;
    if (held > 0 && held + new TextEncoder().encode(text).byteLength > max) {
      done(new NotTransmittedError("Too many bytes unsent"));
      // As the SDK ends such a connection. Without it, only this text fails.
      drop();
      if (socket.terminate) socket.terminate();
      else socket.close(1001);
      return;
    }
    try {
      socket.send(text);
    } catch (error) {
      return done(error);
    }
    done();
  };
  return {
    get readyState() {
      return socket.readyState;
    },
    protocol: socket.protocol,
    ...(socket.extensions !== undefined && { extensions: socket.extensions }),
    // The SDK uses `sendWithCompletion`. For any other caller: held and bounded alike.
    send: (text) => take(text, () => {}),
    sendWithCompletion: take,
    close(code, reason) {
      drop();
      socket.close(code, reason);
    },
    ...(socket.ping && { ping: () => socket.ping?.() }),
    ...(socket.terminate && {
      terminate() {
        drop();
        socket.terminate?.();
      },
    }),
    listen: (listener) =>
      socket.listen({
        ...listener,
        close(code, clean) {
          drop();
          listener.close(code, clean);
        },
      }),
  };
}
```

The text fails as not transmitted, as without the wrapper. No `limit` event is told, since the
SDK did not make the check, and `writeTimeoutMs` counts from the moment the adapter took the
text, the time it held it included. The bound is on what piles up, not on the size of a text: a
socket that holds nothing takes one text whatever its size, as in the SDK. When the connection
ends, the texts still held fail once each as not transmitted, and their timers are cleared. A
completion told after the SDK has settled a write, as past `writeTimeoutMs`, is ignored.
`limits.maxBufferedBytes` is absent when the caller has no
such bound, as `connectLab`.

Bun has a limit of its own on a socket of `bunServerAdapter`, which the SDK
sets so that its bound trips first:

- **SDK guarantee.** `listenWebSocket` hands the adapter its
  `maxBufferedBytes`, and the adapter gives `Bun.serve` a `backpressureLimit`
  of that bound plus 1024 bytes, with `closeOnBackpressureLimit: false`, even
  for a bound above Bun's default. The SDK hands Bun a text only while what
  Bun holds before it is within the bound (a socket that holds nothing takes
  one text whatever its size, as above), and Bun drops a frame only when what
  it holds before the `send` is strictly above its limit: no text the SDK
  hands over is dropped, even with no margin, so a stalled peer ends in the
  `limit` event with the bound `write` and the end of the connection
  described above, never in a text Bun drops. The 1024 bytes are for what Bun
  counts that the SDK does not check, so that a keepalive ping still passes
  after a text that took Bun's count to the bound: that text's frame header
  and the pings themselves. A text larger than the bound plus 1024 bytes,
  taken by a socket that held nothing, takes Bun's count past its limit, and
  Bun then drops the SDK's pings without telling it: with no text after it,
  such a connection ends at `pongTimeoutMs` rather than with the `limit`
  event. Tests run under Bun 1.5.0 pin the `limit` event with a station that
  never reads, at the default bound and at 24 MiB.
- **Runtime limitation.** Bun's `send` returns -1 for a text it took with
  backpressure: it holds it in its own queue, and the SDK reads this as taken,
  never as sent. It returns 0 for a text it dropped, which still fails as not
  transmitted, with no `limit` event, and leaves the connection open; with the
  bound handed over, only a custom caller of the adapter's `listen` that gives
  no `maxBufferedBytes` meets it, since Bun then keeps its default limit.
  Bun's default and range come from the pinned bun-types
  (bun-v1.4.5 `packages/bun-types/serve.d.ts`, lines 5-7 and 533-540): `1024 * 1024 * 16` bytes
  (16 MiB), `0` for no limit, and `send` returns 0 (dropped), -1
  (backpressure) or the bytes sent. A probe of Bun 1.4.5 with a station that
  never reads measured the rest: Bun drops a text only when the bytes it holds
  before the `send` (`getBufferedAmount()`) are strictly above the limit, so a
  socket may hold the limit plus one message; that count includes the frame
  headers and the pings (2 bytes for an empty one), and Bun drops a ping past
  its limit as it drops a text; and with no limit given, the first drop came just
  past 16,777,216 bytes. Once the SDK terminates the socket, what Bun still
  holds is Bun's to release.

Bun's `WebSocket`, the socket of `globalClient` under Bun, counts what it holds
unsent in `bufferedAmount`, which grows while the peer does not read (a probe
of Bun 1.4.5 against a peer that answers the upgrade and never reads), so
`maxBufferedBytes` bounds it as on Node.js; a test under Bun pins the `limit`
event with the bound `write`.

How such a connection ends depends on the socket:

- **Logical closure, by the SDK.** Every socket gets it: the session ends, the
  `limit`, `session-ended` and `connection-closed` events are told, and the
  operations pending end with their outcome unknown. The close bound
  (`handshakeTimeoutMs`) applies to a socket without `terminate`, which ends
  within it at the latest; a socket with `terminate` ends when its runtime
  tells the close that follows its termination.
- **Physical termination, of the socket.** A socket with `terminate`, as that
  of `bunServerAdapter` or the `WebSocket` of Bun, is terminated at once: the
  peer sees 1006. The WHATWG `WebSocket` of another runtime has none: the SDK asks it to close, with no code since a script
  may give only 1000 and 3000–4999, and its close frame waits behind the bytes
  it holds. A peer that never reads never gets it, so the SDK ends the
  connection itself `handshakeTimeoutMs` later, with 1006, `clean: false` and
  the initiator `limit` (a test pins it on Node with a peer that never reads).
- **Runtime memory.** The runtime may keep that socket and its unsent bytes
  until TCP gives up on its own. `maxBufferedBytes` is a bound of the SDK, not
  a guarantee on the memory of the runtime.

The outbound queue keeps the `QueueLimits` of the [session](rpc.md#limits).
They bound what the session holds before the transport takes a text;
`writeTimeoutMs` and `maxBufferedBytes` bound what the socket holds once it
took it. They protect different resources, and a text refused by
`maxBufferedBytes` is a `limit` of the transport, never a `queue-full` of the
session ([bounds](rpc.md#bounds)).

### Close codes

OCPP names no close code (J16, J201, J21). These are implementation policy,
except those of a [frame the runtime refuses](#a-frame-the-runtime-refuses),
which RFC 6455 gives:

| Code | When                                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------- |
| 1000 | `close` of a station connector                                                                                       |
| 1001 | `close` of a listener, for each of its connections                                                                   |
| 1002 | a handshake completed without a subprotocol; a frame the runtime refuses (RFC 6455)                                  |
| 1003 | a binary frame                                                                                                       |
| 1007 | a text that is not UTF-8, refused by the runtime (RFC 6455)                                                          |
| 1009 | a text beyond `maxFrameBytes`, once inflated when compressed                                                         |
| 1011 | the `ids` port of the endpoint threw while opening the session, or the session failed to open                        |
| —    | a write beyond `writeTimeoutMs`, or a missed pong: terminated, or else closed with 1001 and ended by the SDK as 1006 |

A station on `globalClient` sends none of the reserved codes it closes with:
a WHATWG `WebSocket` throws on `close(code)` unless `code` is 1000 or in
3000–4999 ([WebSockets Standard, `close()`][whatwg-close]), so `closable` in
`global-client.ts` closes it without a code and the peer receives 1005. Its
`connection-closed` still tells the code the SDK chose:

- 1009, clean, initiator `limit`: pinned under Node.js 26.15.1 and Bun 1.5.0.
- 1003, clean, initiator `limit`: pinned under Node.js 26.15.1.
- 1011, when the session fails to open: follows from `closable` alone.

Two of these codes are not told that way:

- 1011, when the `ids` port throws: no connection was told, so no
  `connection-closed` comes, and `connectWebSocket` rejects with the error of
  the port; the peer receiving 1005 is pinned under Node.js 26.15.1.
- 1001, which stands in for the `terminate` that a WHATWG `WebSocket` lacks
  outside Bun, after a write beyond `maxBufferedBytes` (it has no ping either,
  so no pong is ever missed): `connection-closed` then reports 1006, not clean, initiator
  `limit`, pinned under Node.js 26.15.1 by
  [`websocket-unreported-writes.test.ts`](../packages/sdk/test/websocket-unreported-writes.test.ts).

1002 is never asked of `globalClient`: a WHATWG `WebSocket` fails a handshake
whose response acknowledges none of the subprotocols offered, so the station
reports a `network` failure and opens no connection (probed under Node.js
26.13.1). Bun's `WebSocket` does the same, for a response with no
subprotocol and for one with a subprotocol not offered: `network`, no event,
and the server reads the end of the TCP connection with no close frame,
pinned under Bun 1.5.0 by
[`websocket-bun-server.test.ts`](../packages/sdk/test/websocket-bun-server.test.ts)
("opens no session on a globalClient station whose server answers with no
subprotocol or a foreign one"). The runtime refuses before the adapter sees a
socket, so that test holds whatever the SDK's own check does. Its server is
written on `node:net`: `Bun.serve` answered with the subprotocol offered when
its `upgrade` gave none (probed under Bun 1.4.5 with one offered).

### A frame the runtime refuses

The SDK never reads a frame: its runtime does, and fails the connection over a
frame RFC 6455 forbids (§7.1.7), with the close code of the fault. A reserved
opcode or RSV bit, the masking of the other side, a fragmented or oversized
control frame, a continuation out of place and an invalid close frame are 1002;
a text or a close reason that is not UTF-8 is 1007 (§8.1). No message of that
connection reaches the session from then on, and its `connection-closed`
tells the code the runtime sent, the initiator `local` (the transport of this
endpoint closed it) and `clean` as the peer answered or not. A peer that
drops the connection instead is still 1006 and `network`, and invalid OCPP in a
valid TEXT frame is answered on a connection that stays
([#285][i285]). A length past 2^53 − 1 is a `limit` of `frame-bytes` with
1009, as a frame beyond `maxFrameBytes` is: Bun gives both the same reason.

The adapters read which fault it was from their runtime, each from an allowlist
of what that runtime says: `ws` 8 from the code of its receiver's error,
`bunServerAdapter` from the reason Bun 1.5.0 gives with 1006. Each allowlist
holds exactly what the fault matrix draws from the pinned runtime, and a test
holds it there: the errors `ws` gives for the matrix must be the names of
`wsFailures`, each with the code of its fault
([`lower-layer-adapter.test.ts`](../packages/sdk/test/lower-layer-adapter.test.ts)),
and the reasons Bun gives must be those of `bunFailures`
([`websocket-framing-faults.test.ts`](../packages/sdk/test/websocket-framing-faults.test.ts)).
So moving the pin of `ws` or of Bun reruns that matrix, and a renamed or new
error fails a test before it fails a connection. An error or a reason outside
the allowlist names no fault: the end stays 1006 and `network`, as before this
check, and is never reported as a fault it may not be. A runtime that says
nothing, such as the WHATWG `WebSocket` of `globalClient`, which reports 1006
on its own failure, leaves such an end at 1006 and `network` too. However the
runtime tells the end, the connection is told it once: one `session-ended` and
one `connection-closed`. A framing fault met after this side has started its own close
changes nothing: the end is that close, with its code and initiator, and no
second close frame is sent. Each fault is pinned, in both roles on `ws` and for a
CSMS on `Bun.serve`, by
[`websocket-framing-faults.test.ts`](../packages/sdk/test/websocket-framing-faults.test.ts),
with frames from the [lower-layer adapter](faults.md#below-the-frames).

TLS fails below the WebSocket. A record corrupted during the handshake fails the
attempt (`tls` and `protocol` for a record TLS refuses, `network` for a stream
that ends or resets); one corrupted once the connection is open ends it as a
network loss, 1006 and `network`, since no close frame can pass. Pinned for a
station on `ws` by
[`websocket-tls-faults.test.ts`](../packages/sdk/test/websocket-tls-faults.test.ts).

[whatwg-close]: https://websockets.spec.whatwg.org/#dom-websocket-close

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

`connection-opened` reports the `compression` of its connection, read once at
open as the adapter observes it: `"permessage-deflate"` only from the
`Sec-WebSocket-Extensions` value the handshake negotiated, never from an offer
or a configuration; `"none"` when nothing was negotiated, or nothing could be
(`bunServerAdapter`: compression off or no offer); `"unknown"` when the adapter
cannot tell or the value does not parse (RFC 6455 §9.1). The negotiated
parameters (RFC 7692) are not reported.

What each adapter can tell:

- `wsServerAdapter`: what it negotiated, from the `extensions` of the `ws`
  socket it accepted.
- `wsClient`: always `none`, as it never offers `permessage-deflate`.
- `globalClient`: what its runtime negotiated, from the `extensions` of the
  WHATWG `WebSocket` once open. A runtime whose `WebSocket` has no `extensions` gives `unknown`.
- `bunServerAdapter`: Bun's `ServerWebSocket` tells no extension it
  negotiated. The adapter reports `none` when nothing could be negotiated, the
  listener refusing compression or the station offering no
  `permessage-deflate`, and `unknown` otherwise, since Bun may decline an
  offer it cannot honour.
- A custom adapter whose socket gives no `extensions` reports `unknown`.

## A second connection of an identity

No edition says what a CSMS does with a second connection of an identity that
is connected. `duplicates` decides (implementation policy):

- `"replace"` (default): once the new handshake passed every check and the
  runtime accepted it, the first connection is closed, its session ends, then
  the new one opens. A handshake refused at any point before that leaves the
  first connection untouched. The close of the first is bounded as any close
  this side starts ([shutdown](#shutdown)): past `handshakeTimeoutMs`, its
  socket is terminated, and the new one opens at once over a socket that
  cannot be, overlapping its end. While the first ends, the new connection
  keeps what its station sends for its session, which reads it in order once
  it opens: at most `maxKeptFrames` events (64 by default; each text, binary
  frame, pong, error or close counts one) and `maxKeptBytes` bytes of text in
  UTF-8 (1 MiB by default). The event that would cross either bound is not
  kept: the handshake fails with `{ kind: "limit", bound: "kept" }`, told as a
  `limit` event with its identity then `handshake-rejected`, and the new socket is terminated at
  once, with no close frame, on `ws` as on Bun. A server adapter whose socket
  has no `terminate` closes it with 1000 instead: what it kept is released,
  nothing it tells afterwards is heard, and the SDK waits for its close for up
  to `handshakeTimeoutMs` (no longer once the listener closes), then forgets
  it; its runtime may keep it until it gives up. The first connection still
  ends; no session opens for the new one. Without these bounds, a peer that
  holds both connections, the first never answering its close, would make the
  listener keep its throughput for up to `handshakeTimeoutMs`.
- `"refuse"`: the new handshake is refused with 409 and `duplicate-identity`.

From 2.0.1, the identity is an identifierString, which "is a case-insensitive
dataType" (P2-201 §2.1.4, P2-21 §2.1.4): `CP1` and `cp1` are one station. Its
duplicates, its message-id history and the bound on its orphaned handlers
(ADR 0015) are keyed on the identity in ASCII lowercase, while every event and
the connection given to `onConnection` carry the identity as received. 1.6
gives no case rule: by default, the same key applies there (implementation
policy), so a listener that offers 1.6 and 2.x keys an identity alike whatever
the version of each connection. Only ASCII letters fold: U+212A KELVIN SIGN, which 1.6
accepts, stays apart from `k`.

`identityCase: "sensitive"` keeps the case of a 1.6 identity in its key, so
1.6 `CP1` and `cp1` are two stations: neither replaces nor refuses the other,
and each has its own message-id history and its own bound on orphaned
handlers. A 2.x key stays in ASCII lowercase whatever the option, since the
folding is normative there. On a listener that serves 1.6 and 2.x, a 1.6
identity then shares its key with the 2.x identities that fold to it only
when it is itself lowercase: 1.6 `abc` and 2.x `ABC` are one station, with
one history and one orphan bound, while 1.6 `ABC` and 2.x `abc` are two.
The default, `"insensitive"`, keys every version in lowercase as above. An
`identityCase` other than these two throws a `TypeError` before listening.
`connectMemory` and `acceptMemory` take the same option and key their CSMS side
alike; the station side of either transport keys its history and orphans on the
identity as given ([message ids](rpc.md#message-ids-and-late-replies)).

A second connection is considered only once `authorize` allowed it
([duplicates after `authorize`](#listener-security-and-authorize)): an
unauthorized peer never reaches, nor closes, the live connection, whatever the
case of the identity it gives. Without authentication (profile 0), any peer
that knows an identity can take over that identity's connection; profile 0 is
a test setup only, as the [specification](specification/README.md) says.

## Security profiles

This section covers the `security` option of `connectWebSocket` (station), the
`security` and `authorize` options of `listenWebSocket` (CSMS), client
certificates and what stays with the host. What each runtime can do is in
[Runtimes](#runtimes).

### Profiles

| Profile | Name (SW16 Table 2, P2-201 Table 11)          | Station                                         | Listener                                                                   |
| ------- | --------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------- |
| 0       | none                                          | `ws:` or `wss:`, no credentials                 | no check; `authorize` optional                                             |
| 1       | Unsecured Transport with Basic Authentication | Basic header, `ws:` or `wss:`                   | Basic header, then `authorize`                                             |
| 2       | TLS with Basic Authentication                 | Basic header over `wss:`, server verified       | TLS connection, Basic header, `authorize`                                  |
| 3       | TLS with Client Side Certificates             | client certificate over `wss:`, no Basic header | verified client certificate, `authorize`, its CN against the serial number |

Per edition:

- **1.6.** J16 alone has no profiles: "a Central System SHOULD NOT listen for
  incoming unencrypted OCPP-J connections from the internet" (J16 §6). The
  profiles come from SW16, whose `SecurityProfile` key defaults to 0 "when no
  security profile is yet configured" (SW16 §7.6).
- **2.0.1 and 2.1.** Using OCPP without security "is NOT considered a valid
  OCPP 2.0.1 implementation" (P2-201 §1.3). Profile 0 is for fixtures and lab
  set-ups.
- **All editions.** "The Charge Point and Central System SHALL only use one
  security profile at a time" (SW16 A00.FR.001); a peer connecting with another
  profile is rejected: "The CSMS SHALL terminate the connection" (P2-201 and
  P2-21 A00.FR.002; SW16 A00.FR.002 "SHALL reject the connection"). One
  listener has one profile: "there is only one security profile in use per
  port" (SW16 and P2-201 A00.FR.006).
- Profile 1 "SHOULD only be used in trusted networks" (SW16, P2-201 and P2-21
  A00.FR.201).
- **Downgrade.** A station "SHALL only allow to downgrade from profile 3 to
  profile 2" and only when `AllowSecurityProfileDowngrade` is true (SW16 and
  P2-201 A00.FR.005). The SDK never lowers a configured profile by itself
  (implementation policy): a configuration that would is refused, and nothing
  falls back to a lower profile. Changing the profile, and the fallback of SW16
  A05.FR.08, are the application's.

### Station: the `security` option

`connectWebSocket(station, { url, identity, client, security })` takes one of:

```ts
{ profile: 0 } // the default
{ profile: 1, password }
{ profile: 2, password, tls?: { ca?, servername? } }
{ profile: 3, tls: { ca?, servername?, cert, key } }
```

`password`, `ca`, `cert` and `key` are a value or a provider, a function giving
a string or a promise of one. A provider is called once per connection
attempt, within `handshakeTimeoutMs`, before the handshake; nothing it gives is
kept on any object the SDK returns. One that fails fails that attempt with a
`WebSocketConfigurationError`: a [reconnection](#lifecycle) then waits and tries
again, as after any failed attempt.

#### Passwords per edition

- **1.6.** The password is the `AuthorizationKey`, as 32 to 40 hexadecimal
  digits: "Minimal 16-bytes long, [...] Hexadecimal represented (20 bytes
  maximum, represented as a string of up to 40 hexadecimal digits)" (SW16
  A00.FR.205 / A00.FR.304). The Basic header carries the **raw bytes** of the
  key, not its hexadecimal text. This is an **interpretation** of the example
  of J16 §6.2.2, whose header decodes to `AL1000:` followed by the octets
  `00 01 … 07 ff …`; the text does not state it.
- **2.0.1 and 2.1.** The password is the `BasicAuthPassword`: "The password
  SHALL be sent as a UTF-8 encoded string" (P2-201 A00.FR.205 / A00.FR.304), of
  the passwordString characters `a-z A-Z 0-9 * - _ = : + | @ .` (P2-201 §2.1.4),
  "minimum 16 and a maximum as defined by the maxLimit of configuration variable
  BasicAuthPassword, which must be at least 40 characters and at most 64". The
  SDK accepts 16 to 64 characters, the largest a CSMS may configure
  (implementation policy).
- The username is the identity (SW16, P2-201 A00.FR.204 / A00.FR.303). From
  2.0.1, "the Charging Station identity may not contain the character ':'"; the
  SDK refuses it for 1.6 too, as the header could not be split (implementation
  policy).
- **Mixed offers.** A station that offers 1.6 and 2.0.1 or 2.1 at profile 1 or 2
  is refused: the header is sent before the server selects a version, and the
  two editions encode the password differently (P2-201 §1.3.2, Table 13 row 7).
  Connect once per edition instead, in an order the application chooses: offer
  2.0.1 or 2.1 with its password, and offer 1.6 with its `AuthorizationKey`, at
  the same profile, only when that attempt fails with `subprotocol-absent` or
  `subprotocol-mismatch`. Do not fall back on `http-status` or `tls`: a 401 or a
  certificate failure is a refusal, not a missing edition, and the next attempt
  would send another password to the server that refused the first. The SDK
  never makes that second attempt by itself (implementation policy). On
  `globalClient`, both subprotocol failures are `network` (see
  [Runtimes](#runtimes)), which a lost network gives too.

#### Configuration errors

A configuration the SDK refuses is a `{ kind: "configuration", reason }`
failure, before any I/O, never a fallback. It carries no secret.

| `reason`                    | When                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `unsupported-profile`       | `security` is not a profile from 0 to 3                                                                                                                            |
| `unexpected-password`       | a password at profile 0 or 3                                                                                                                                       |
| `missing-password`          | no password at profile 1 or 2                                                                                                                                      |
| `insecure-scheme`           | profile 2 or 3 over `ws:`                                                                                                                                          |
| `url-userinfo`              | the URL holds a username or a password: credentials go through `security` alone                                                                                    |
| `mixed-password-encodings`  | 1.6 offered with 2.0.1 or 2.1 at profile 1 or 2                                                                                                                    |
| `identity-colon`            | an identity holding `:` at profile 1 or 2                                                                                                                          |
| `malformed-password`        | a password that is not one of the edition offered, or a provider giving no string                                                                                  |
| `unavailable-password`      | the password provider threw or rejected: nothing of its error is kept                                                                                              |
| `headers-unsupported`       | the client adapter cannot send the `Authorization` header                                                                                                          |
| `unexpected-tls`            | `tls` at profile 0 or 1, even over `wss:`, or a client certificate at profile 2                                                                                    |
| `missing-certificate`       | profile 3 without `cert` or `key`                                                                                                                                  |
| `malformed-tls`             | `tls` that is not an object of PEM strings or providers, or a provider giving none                                                                                 |
| `unavailable-tls`           | a TLS provider threw or rejected: nothing of its error is kept                                                                                                     |
| `tls-unsupported`           | the client adapter cannot honour the TLS material given                                                                                                            |
| `tls-verification-disabled` | profile 2 or 3 while `NODE_TLS_REJECT_UNAUTHORIZED` is `0`, over an adapter that cannot force the check of the server certificate (the global `WebSocket` of Node) |

### Listener: `security` and `authorize`

`listenWebSocket(csms, { server, security, authorize })` has profile 0 by
default. From profile 1, `authorize(request)` is required; at profile 0 it is
optional. It gets the identity, the version and subprotocol negotiated, the
decoded Basic credentials (the password as bytes, since a 1.6 key is not
UTF-8), `secure`, the summary of the client certificate and the remote
address, never the `Authorization` header. Anything but `{ ok: true }`
refuses, and so does a throw or a rejection, of which nothing is kept.
Comparing the password is `authorize`'s part: the CSMS "SHALL validate that
Charging Station identity and the Basic Authentication password match" (P2-201
A00.FR.207 / A00.FR.324; SW16 alike).

At profile 3, `authorize` is a `CertificateAuthorize`: it accepts with
`{ ok: true, serialNumber }`, the serial number the application holds for
`identity`, and the SDK compares it with the CN of the client certificate
([the client certificate](#the-client-certificate-profile-3)). A decision
without it does not type-check, and a JavaScript caller that leaves it out is
refused. Profiles 1 and 2 take either kind of `authorize` and ignore
`serialNumber`.

```ts
listenWebSocket(csms, {
  server,
  security: { profile: 3 },
  authorize: async ({ identity }) => {
    const station = await stations.find(identity);
    return station === undefined ? { ok: false } : { ok: true, serialNumber: station.serialNumber };
  },
});
```

Each request is checked in this order. Every refusal is told as a
`handshake-rejected` endpoint event, and opens no session.

| Step | Check                                                       | Refusal                                        | Label                                                                           |
| ---- | ----------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| 1    | limits of the listener                                      | 503, `limit`                                   | implementation policy                                                           |
| 2    | profile 2 or 3: the connection is TLS (`secure`)            | aborted, no answer, `tls`/`protocol`           | normative, SHALL terminate (A00.FR.002); no status in any edition               |
| 3    | profile 3: a client certificate the TLS layer verified      | aborted, no answer, `tls`/`certificate`        | normative, SHALL terminate (P2-201 and SW16 A00.FR.407)                         |
| 4    | a subprotocol offered by both                               | handshake without one, then close 1002         | normative to complete and close (J16 §3.2, J201 §3.2, J21 §3.3); 1002 is policy |
| 5    | a well-formed identity, for the negotiated version          | 404                                            | policy, after the 404 SHOULD of J16 §3.2, J201 §3.2, J21 §3.3                   |
| 6    | profile 1 or 2: a well-formed Basic header for the identity | 401, `auth-refused`                            | validation normative (A00.FR.207); 401 is policy                                |
| 7    | `authorize`                                                 | 401, `auth-refused`; 404, `identity`/`unknown` | 401 is policy; 404 for `unknown-identity` follows the SHOULD                    |
| 8    | profile 3: the `serialNumber` of `authorize` is the CN      | aborted, no answer, `tls`/`identity-mismatch`  | check normative (A00.FR.405); exact equality is interpretation (A00.FR.511)     |
| 9    | a second connection of the identity                         | `replace` (default) or 409 with `refuse`       | implementation policy                                                           |

Steps 2 and 3 come before the subprotocol and the identity: the connection is
dropped without any HTTP answer (503 under `Bun.serve`, which cannot drop a
request), and its `handshake-rejected` event carries no identity. Only
`secure: true` and `verified: true` count, so an adapter that leaves either
out, or writes it as `undefined`, is refused. Step 8 drops the connection
the same way, as a certificate that is not the station's, but after the
identity was read: its event carries the identity, and nothing of the
certificate or the serial number. `onConnection` comes last, once
the connection is accepted and its session opened: a request `authorize`
refuses never reaches it.

**401.** No normative text names a status for a refused authentication: 401
appears only in the sequence diagrams ("HTTP/401 Authorization Required", SW16
Fig. 1, P2-201 and P2-21 Fig. 2). By default, the SDK answers 401 to every
refusal of steps 6 and 7: a wrong password and an identity the application does
not know look alike, and a refused peer cannot learn which identities exist
(implementation policy). Step 5 refuses only an identity that is malformed for
the version.

**404 for an unknown identity.** A CSMS that "does
not recognize the charge point identifier in the URL path [...] SHOULD send an
HTTP response with status 404" (J16 §3.2, J201 §3.2; J21 §3.3). `authorize`
follows that SHOULD when it refuses with `{ ok: false, reason:
"unknown-identity" }`: the listener answers 404, as to a malformed identity,
and tells `identity` / `unknown`. A 404 tells the peer which identities exist,
so it is the application's choice; a plain `{ ok: false }` keeps the default
401, which departs from the SHOULD to hide them. Only that exact reason, on
`ok: false` exactly, gives 404: any other reason, or that reason with any
other `ok` (missing, `"false"`, `0`), is ignored, and the refusal stays 401;
on `ok: true` it is ignored too. At profile 3 it is a refusal too, answered with 404,
not dropped as `identity-mismatch`. At profiles 1 and 2, step 6 runs first, so
only a request whose Basic username is the identity reaches `authorize`.
The 401 answer carries `WWW-Authenticate: Basic realm="OCPP"`, from the `ws`
and the `Bun.serve` adapters alike: HTTP's rule, not OCPP's, since "The server
generating a 401 response MUST send a WWW-Authenticate header field (Section
11.6.1) containing at least one challenge applicable to the target resource"
(RFC 9110 §15.5.2), and in a Basic challenge "The authentication parameter
'realm' is REQUIRED" (RFC 7617 §2). It has no `charset` parameter, since a 1.6
key is not UTF-8. The other refusals carry none.

**Duplicates after `authorize`.** A second connection of an identity is
considered only once `authorize` accepted it: an unauthorized peer never
reaches, nor closes, the live connection. With `replace`, the predecessor ends
before the new session opens. **At profile 0 with `replace`, any peer that
knows an identity can take its connection over**: use a profile, or
`duplicates: "refuse"`.

### Certificates

#### The client certificate (profile 3)

`authorize` gets `peerCertificate`, frozen: `subjectCN`, `subjectO`,
`subjectAltNames`, `issuerCN`, `serialNumber`, `fingerprint256`, `validFrom`,
`validTo` and `verified`. It never holds the certificate bytes, its public key
nor the error of its verification. At profile 3 it is always there with
`verified: true`, and the SDK compares its `subjectCN` with the serial number
`authorize` accepted with.

- **CN is the serial number, not the identity.** "The CSMS SHALL verify that
  the certificate belongs to this Charging Station by checking that the CN
  (commonName) RDN in the subject field of the certificate contains the unique
  serial number of the Charging Station" (P2-201 A00.FR.405; SW16 A00.FR.405),
  and "the subject field SHALL contain a CN (commonName) RDN which consists of
  the unique serial number of the Charging Station" (P2-201 A00.FR.511; SW16
  A00.FR.511). The SDK cannot know the serial number, so `authorize` gives the
  one the application holds for `identity` (`{ ok: true, serialNumber }`), and
  the SDK drops the connection, with no HTTP answer and a `tls`/
  `identity-mismatch` event, unless it is a non-empty string equal to
  `subjectCN`. A certificate with no CN, or an empty or missing `serialNumber`,
  is refused. **Interpretation:** the comparison is exact and case-sensitive,
  reading "consists of" (A00.FR.511) as the whole CN rather than the
  "contains" of A00.FR.405.
- **O is the operator.** The CSMS "SHALL verify [...] that the O
  (organizationName) RDN in the subject field of the certificate contains the
  CPO name" (SW16 A00.FR.404; "CSO" in P2-201 A00.FR.404): `authorize` checks
  `subjectO`.
- **Expired certificates are refused.** The TLS layer does not verify an
  expired certificate, so the profile 3 check refuses it, as it refuses one of
  another CA. A client certificate signed by a valid, trusted CA is rejected
  when the certificate's `notAfter` date has passed, before `authorize`, with
  the failure `{ kind: "tls", reason: "certificate" }`
  ([test](../packages/sdk/test/websocket-tls-listen.test.ts)). The option of
  accepting it in a pending BootNotification ("CSMS MAY accept", P2-201
  A00.FR.429, SW16 A00.FR.430) is not offered.
- Revocation is the host's TLS configuration (CRLs given to the HTTPS server);
  the SDK does not check it.

#### The server certificate (profiles 2 and 3)

The station always verifies the server certificate: "The Charging Station
SHALL verify the certification path" (SW16 A00.FR.307, P2-201 A00.FR.308, as
amended by E201 and E21 §2.3). There is no option to turn that off. `tls.ca`
replaces the default trust store of the runtime; `tls.servername` replaces the
host name of the URL for SNI and for the host name check.

- **CN against SAN.** OCPP wants the CN to match the FQDN: "The Charging
  Station SHALL verify that the commonName matches the CSMS's FQDN" (P2-201
  A00.FR.309; SW16 A00.FR.308), and says a SAN dNSName "SHOULD NOT be used"
  (A00.FR.511 note), except for a CSMS with several network paths. The runtime
  checks the host name as RFC 2818 does: against the SAN entries, and against
  the CN only when there is no SAN. The SDK leaves that check to the runtime
  and does not compare the CN itself: a CSMS certificate meant for OCPP should
  carry its FQDN in the CN, and the station passes the runtime's check, not
  the OCPP one.
- **Wildcards.** The OCPP-compliant default "is that a Charge Point rejects a
  connection from a Central System that presents a wildcard certificate" (SW16
  §7.7 `AllowCentralSystemTLSWildcards`; `AllowCSMSTLSWildcards` in 2.0.1 and
  2.1). The SDK does not refuse wildcards itself. **Unverified:** whether the
  host name check of each runtime accepts a wildcard name was not tested.
- A TLS failure is a `{ kind: "tls", reason }` failure with `wsClient`:
  `certificate`, `identity-mismatch` or `protocol`.

#### TLS version

"The Charging Station and CSMS SHALL only use TLS v1.2 or above" (P2-201
A00.FR.313 / A00.FR.416; SW16 A00.FR.312 / A00.FR.416).

- **Station.** `wsClient` pins `minVersion: "TLSv1.2"`; a server offering TLS 1.1
  at most fails with `tls`/`protocol`.
- **Server.** TLS is the HTTPS server of the host: its `minVersion` option. Node
  defaults to TLS 1.2 (`tls.DEFAULT_MIN_VERSION`, checked by a test on Node
  26.15.1); a host that lowers it breaks A00.FR.313.
- The security events of the station (`InvalidTLSVersion`,
  `InvalidCsmsCertificate`, SW16 A00.FR.309 and A00.FR.315, P2-201 A00.FR.310
  and A00.FR.316) are the application's, from the `tls` failure.

### What the host does

- **TLS policy.** The certificates, trust anchors, minimum version, cipher
  suites (SW16 A00.FR.317, P2-201 A00.FR.318) and revocation of the server are
  options of the HTTPS server the host creates. Profile 3 needs
  `requestCert: true`; the SDK refuses a certificate the TLS layer did not
  verify, whether or not `rejectUnauthorized` let the connection through.
- **CN against serial number.** `authorize` maps the identity to its serial
  number, which the SDK compares with `subjectCN`, and checks `subjectO`.
- **Reverse proxies.** `secure` is whether the socket of the request is a TLS
  socket. A proxy that terminates TLS in front of the listener makes `secure`
  false: profiles 2 and 3 then refuse every connection, and a client
  certificate never reaches the SDK. The SDK does not trust `X-Forwarded-*`
  headers, which any peer can send. Terminate TLS in the Node process (TLS
  passthrough at the proxy), or give `listenWebSocket` a server adapter of your
  own whose `secure` and `peerCertificate` come from a channel the proxy alone
  can write, such as a mutually authenticated link to it.
- **Secrets.** Passwords and keys are values or providers given to the SDK.
  They never appear in events, failures, `cause` chains, or the JSON, `String`
  or `util.inspect` of any object the SDK returns: a
  [redaction test](../packages/sdk/test/websocket-redaction.test.ts) checks it
  over every profile.

### Tests

- Station: [Basic header and configuration](../packages/sdk/test/websocket-security.test.ts),
  [TLS with `wsClient`](../packages/sdk/test/websocket-tls.test.ts).
- Listener: [checks and `authorize`](../packages/sdk/test/websocket-authorize.test.ts),
  [refusals over the loopback](../packages/sdk/test/websocket-authorize-loopback.test.ts),
  [profiles 2 and 3 over TLS](../packages/sdk/test/websocket-tls-listen.test.ts),
  [client certificate summary](../packages/sdk/test/websocket-peer-certificate.test.ts).
- [Redaction](../packages/sdk/test/websocket-redaction.test.ts).

## Runtimes

What each runtime can do, from the tests of this repository, run on Node.js
26.15.1 and Bun 1.5.0 (see `global-client.ts` and `bun-server.ts`), probes of
Node.js 24, and `package:verify`, whose station exchanges a BootNotification
with `ws` and with `globalClient` on Node.js 22.13.0, 24.0.0, 24.22.3 and
26.0.0. No browser is tested here. The
[runtime and interoperability matrix](interop/README.md#supported-runtime-and-interoperability-matrix)
links the evidence for each runtime, adapter and pinned peer.

| Capability                                               | Node.js, `ws`            | Node.js, global `WebSocket`             | Bun                                                                         | Browser (untested)  |
| -------------------------------------------------------- | ------------------------ | --------------------------------------- | --------------------------------------------------------------------------- | ------------------- |
| Station adapter                                          | `wsClient`               | `globalClient`                          | `globalClient`                                                              | `globalClient`      |
| CSMS adapter                                             | `wsServerAdapter`        | none                                    | `bunServerAdapter`                                                          | none                |
| Station offers `permessage-deflate`                      | no                       | yes, cannot be disabled                 | yes, cannot be disabled                                                     | as the browser does |
| Frame limit before buffering                             | yes (station and CSMS)   | no: whole message first                 | CSMS: yes; station: no                                                      | no                  |
| Refused upgrade, station side                            | `http-status` and status | `network`                               | `network`                                                                   | `network`           |
| Absent and mismatched subprotocol told apart             | yes                      | no: both `network`                      | no: both `network`                                                          | no                  |
| Station keepalive pings                                  | yes                      | none                                    | yes ([liveness](#liveness))                                                 | none                |
| CSMS keepalive pings                                     | yes                      | -                                       | yes, by the SDK (`idleTimeout` 0)                                           | -                   |
| Station `Authorization` header (profiles 1-2)            | yes                      | yes                                     | yes                                                                         | no (not probed)     |
| Station TLS material (`ca`, `cert`, `key`, `servername`) | yes                      | no: profile 3 and `tls` need `wsClient` | yes                                                                         | no (not probed)     |
| Why no connection was made                               | `network` and `reason`   | `network`                               | `network`                                                                   | `network`           |
| Station TLS failures                                     | `tls` with its reason    | —                                       | `network`: the event has no code                                            | —                   |
| CSMS tells `secure` (profiles 2-3)                       | yes, over `node:https`   | -                                       | yes, from the scheme `Bun.serve` gives                                      | -                   |
| CSMS client certificate (profile 3)                      | yes, over `node:https`   | -                                       | no (bun#14097, #16834): profile 3 refuses all                               | -                   |
| What bounds the writes a socket holds                    | `writeTimeoutMs`         | `maxBufferedBytes`                      | `maxBufferedBytes`; CSMS: Bun's `backpressureLimit` set 1024 bytes above it | `maxBufferedBytes`  |
| Socket terminated when the SDK ends a connection         | yes                      | no: closed logically                    | yes                                                                         | no                  |

A WHATWG `WebSocket` (the Node.js global one, a browser) cannot be terminated;
that of Bun can. When the SDK ends its connection, for a limit for
instance, and the peer does not answer the close, the closure is logical: the
session ends and its events are told within the close bound
(`handshakeTimeoutMs`), as a test of `globalClient` against a peer that never
reads shows on Node.js. The socket itself is not
torn down: the runtime may keep it, and the bytes it holds unsent, until TCP
gives up. `maxBufferedBytes` bounds what the SDK lets pile up there, not the
memory of the runtime ([limits](#limits)).

Under Bun, both adapters are bounded by `maxBufferedBytes`, and tests run
under Bun 1.5.0 pin the `limit` event with the bound `write` against a peer
that never reads, for `bunServerAdapter` and for `globalClient`:

- **SDK guarantee.** `bunServerAdapter` gives `Bun.serve` a
  `backpressureLimit` of the listener's `maxBufferedBytes` plus 1024 bytes,
  with `closeOnBackpressureLimit: false`, so the SDK refuses a text and ends
  the connection before Bun would drop one. `globalClient` reads Bun's
  `WebSocket` `bufferedAmount`, which grows while the peer does not read, as
  on Node.js.
- **Runtime limitation.** Bun's own limit is `1024 * 1024 * 16` bytes
  (16 MiB) by default (bun-v1.4.5 `packages/bun-types/serve.d.ts`, line 538), measured
  to the byte by a probe of Bun 1.4.5. A text Bun's `send` answers -1 for is
  taken with backpressure, held in Bun's queue, not sent; on its own, Bun
  lets a socket hold its limit plus one message; and what it holds once the SDK ends the connection
  is Bun's to release.

A profile the adapter cannot honour is refused with `headers-unsupported` or
`tls-unsupported` before any I/O: dropping the material would widen trust.
`wsClient` and the Bun global `WebSocket` always verify the server
certificate, whatever `NODE_TLS_REJECT_UNAUTHORIZED` says; the Node global
`WebSocket` cannot be told to, so profiles 2 and 3 over it are refused with
`tls-verification-disabled` while the variable is `0` (SW16 A00.FR.307,
P2-201 A00.FR.308).

On the CSMS side, profile 3 needs the `ws` server adapter over a `node:https`
server on Node, which tells `secure` and the client certificate. Under Bun
1.4.5, the latest release when probed (2026-11-28), neither CSMS adapter gives
a peer certificate. `Bun.serve({ tls: { requestCert: true } })` verifies the
client certificate but exposes it nowhere: not on the `Request` or the
`Server` handed to `fetch`, nor on the `ServerWebSocket` of `open`, and its
typings declare no such accessor (in bun-types 1.4.5, `getPeerCertificate()`
appears only on `Bun.Socket`, in `bun.d.ts`). Over Bun's `node:https`, with
`requestCert: true`, `req.socket` is a plain `Socket`, not a `tls.TLSSocket`,
and has no `getPeerCertificate()`, for a client that presented a CA-signed
certificate; Node.js 26.13.1 returns the certificate on the same probe. This
is Bun issue [oven-sh/bun#16834](https://github.com/oven-sh/bun/issues/16834),
open on 2026-11-28 (its fix, oven-sh/bun#37255, was closed unmerged;
oven-sh/bun#35535, open, also targets it by making the request socket a
`TLSSocket`), and
[oven-sh/bun#14097](https://github.com/oven-sh/bun/issues/14097), open, asks
for the certificate in `Bun.serve`. Profile 3 then refuses every station with
`tls`/`certificate`, failing closed rather than accepting a certificate the
SDK cannot see (pinned by a unit test of `bunServerAdapter` over a fake
server). Profiles 0 to 2 work there: `bunServerAdapter`
takes `secure` from the `https:` scheme of the URL `Bun.serve({ tls })` gives
`fetch`, which no request header changes (probe of Bun 1.4.5, 2026-11-27,
pinned by a unit test over a fake server, not by a TLS run of `Bun.serve`).

What `Bun.serve` adds, from probes of Bun 1.4.5:

- Without a `Sec-WebSocket-Protocol` value, Bun echoes the first subprotocol
  offered, which the MUST above forbids. The adapter passes an empty value,
  with which Bun writes no header; a test reads the raw HTTP answer to prove it.
- The frame limit and the compression are read once, by `Bun.serve`: call
  `listenWebSocket` first. Beyond the limit, compressed or not, Bun closes the
  connection itself and the CSMS sees 1006.
- Bun cannot drop a request without answering: an aborted handshake gets 503,
  as does a request while nothing listens, or one a listener at profile 2 or 3
  refuses for its transport security. A request that is not an upgrade gets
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
[i285]: https://github.com/open-ocpp-stack/ocpp-ts/issues/285
[i38]: https://github.com/open-ocpp-stack/ocpp-ts/issues/38
[i54]: https://github.com/open-ocpp-stack/ocpp-ts/issues/54
