---
status: "accepted"
date: 2026-11-27
decision-makers: Julien Herr
---

# WebSocket transport and endpoint events

## Context and Problem Statement

M3.1 carries OCPP-J sessions over WebSocket. [ADR 0001](0001-functional-session-api.md)
promises subscriptions on endpoints before connect or listen, so that failed handshakes and
the lifecycle of the transport are observable, and leaves the boundary between session and
endpoint events to the WebSocket adapter. [ADR 0011](0011-rpc-engine-on-decoded-messages.md)
keeps the RPC layer free of any transport, and opens sessions only from the transports of
the package.

The published SDK keeps zero runtime dependencies
([package boundaries](../package-boundaries.md)), a driver that
[ADR 0004](0004-in-house-json-schema-subset-engine.md),
[ADR 0009](0009-project-semgrep-rules-and-offline-dependency-scan.md) and
[ADR 0010](0010-self-contained-coverage-gate.md) rest on. Node has no WebSocket server of
its own (`globalThis.WebSocketServer` is undefined: probed on Node 26.13.1, 2026-11,
re-verified by #25), and the browsers cannot set the headers of a WebSocket handshake (not
probed: to be verified by #25 and #26). How does the SDK
speak WebSocket on Node, Bun and in a browser without a dependency, and how does an
application observe what happens on the connections of an endpoint?

## Decision Drivers

- Zero runtime dependencies, including optional and peer ones.
- The RPC layer stays free of transport and runtime specifics: no `ws`, `node:*` or `bun`
  import in `src/rpc`.
- A session is only opened by a transport of the package; `openSession` stays internal
  ([ADR 0011](0011-rpc-engine-on-decoded-messages.md)).
- Expected failures are `Result` values; a refused handshake never creates a session.
- No event, error or `cause` carries a secret (an `Authorization` header, a password, a
  private key, URL userinfo or a query string), a runtime error message, or peer content.
- Nothing is ever sent again after a connection ends
  ([ADR 0012](0012-outbound-scheduling-of-sessions.md)).
- Every bound is explicit, configurable and observable.

## Considered Options

For the WebSocket transport:

- An RFC 6455 server of our own on `node:http`
- `ws` as a runtime dependency
- Structural adapters, injected by the host

For where the events of the connections are observed:

- One bus per endpoint, which forwards each session event with its connection
- Separate streams per concern: one of the connections, one of the sessions

For what `session-ended` says of the end:

- Which side ended it: `initiator` is `local`, `peer` or `network`
- A single opaque `reason`
- A category derived from the `cause` of the end

## Decision Outcome

Chosen options: "Structural adapters, injected by the host", "One bus per endpoint, which
forwards each session event with its connection" and "Which side ended it". All of them are
implementation policy. No statement of this record is a normative claim: what the pinned
OCA sources say of identities, subprotocols, close codes, pings and duplicate identities is
cited by the pull requests that implement it (#25, #26, #27), as
[reference sources](../reference-sources.md) requires.

Each part names the pull request that implements it. "P0" is the pull request that adds this
record.

- **Layers** (#25): `src/rpc/` stays transport-agnostic. It gains only the endpoint event
  bus, a `connectionId` per session, the session start and end events (P0), and an internal
  way for a transport of the package to open a session. A new entry point,
  `@open-ocpp-stack/ocpp-ts/transports/websocket`, holds:
  - a pure core with no runtime import: subprotocol negotiation, the encoding and decoding
    of the identity in the path, the bridge from a socket to a `Transport`, the limits, the
    mapping of close codes and the handshake outcome;
  - structural adapters, which take the host's objects as arguments and type them
    structurally: `wsServerAdapter(WebSocketServer, httpServer)` and `wsClient(WebSocket)`
    for the `ws` package, `bunServerAdapter()` for `Bun.serve`, and `globalClient()` for
    the WHATWG `WebSocket` of browsers, Node 22 and later, and Bun. The `ws` adapter takes
    the `WebSocketServer` class and the HTTP server, not a `WebSocketServer` instance, and
    builds its own `noServer` server: a 101 without `Sec-WebSocket-Protocol` and a 404
    before the upgrade need control of the upgrade, which a server the host built does not
    give;
  - `connectWebSocket` on the station side and `listenWebSocket` on the CSMS side. The
    station gets a `WebSocketConnection` (`connectionId`, `session`). The CSMS gets each
    connection it accepts through the `onConnection` of the listener, once, after its
    `session-opened`: a read-only `connectionId`, `identity` and `session`, from which it
    may call a station that has sent nothing yet. What `onConnection` throws or rejects
    with is ignored, as for an event listener: it cannot end the connection, the others or
    the listener. A station gets each of its sessions, reconnections included, through the
    `onSession` of `connectWebSocket` (#438), before the session reads a frame: a station
    that missed its handlers there would refuse the CALLs of its CSMS, so what `onSession`
    throws closes the connection and the connector, and drops the frames already received.

  `ws` and `@types/ws` are development dependencies only. `scripts/check-boundaries.mjs`
  decides where a `node:*` import is allowed, and is extended, never bypassed.

- **Identities** (P0 for `connectionId`, #25 for `identity`): `identity` is the station
  identity, decoded from the last path segment of the connection URL; the station side
  encodes it. Its length and its characters are bounded as the pinned sources say, cited by
  #25; anything else is a handshake failure, never a session. `connectionId` is opaque,
  unique per endpoint, taken from the endpoint's `ids` port (deterministic with the seeded
  ids of `/testing`). No live connection of the endpoint has it; that it is never reused
  over time is what the `ids` port promises (`IdGenerator` must not repeat an id), as for
  the message ids, and a reconnection gets a new one. Every session has one,
  those of the memory transport included. Events carry both once they are known, never
  before.
- **Handshake outcome** (#25, #26 for the security causes): `connectWebSocket` resolves a
  `Result` whose failure is a `HandshakeFailure`, a discriminated union of causes:
  `subprotocol-absent`, `subprotocol-mismatch` (offered and selected), `identity`
  (`missing`, `malformed`, `too-long` or `unknown`, the 404 an opt-in `authorize` asks
  for with `reason: "unknown-identity"`; amended by #215), `http-status`, `duplicate-identity` (a
  listener that refuses duplicates, CSMS side only), `auth-refused`, `tls`
  (`certificate`, `identity-mismatch` or `protocol`), `timeout`, `aborted`, `limit`
  (`handshakes` or `connections`) and `network`. A failure carries no header, query,
  userinfo, certificate body or runtime message. On the CSMS side, each refusal emits
  `handshake-rejected` with the same failure. The version comes from the negotiated
  subprotocol, matched against the offers of the endpoint by the existing negotiation
  order. There is no fallback to a default version, and no session without a known
  subprotocol selected.
- **Lifecycle** (#25 opens and closes, #27 the rest): a connection is born `open`, once
  its handshake succeeded, and goes `open → closing → closed`; `connecting` and `failed`
  are states of an attempt and of its connector, never of a connection, and a failed
  attempt is a `HandshakeFailure`. A station connector goes
  `connecting → connected → (reconnect-wait → connecting)* → closed`, and a voluntary
  `close` ends its reconnection for good. A listener goes `listening → closing → closed`.
  A second connect of a station and an identity whose connector is not `closed` is a
  `Result` error `invalid-state`, so `connectWebSocket` resolves a `ConnectFailure`
  (`HandshakeFailure | InvalidState | WebSocketConfigurationError`); `close` is idempotent. `close` resolves for every
  expected outcome, and rejects only with a programmer error thrown by an injected port
  (the backoff, the ids, the scheduler) or by the drain of a session, as
  [ADR 0001](0001-functional-session-api.md) says; a backoff that throws during a
  reconnection surfaces through `close`, a documented limitation.
  Reconnection is opt-in, station side only, with an injected backoff and the endpoint's
  scheduler and clock. Each attempt is a new connection, a new `connectionId` and a new
  session. The CALLs of the old session settle as at any end of a connection, with an
  unknown outcome or as not sent ([ADR 0012](0012-outbound-scheduling-of-sessions.md)), and
  nothing is sent again. `close(target, { drain })` stops admitting, waits up to `drain`
  milliseconds for the CALLs and handlers in flight, then closes; handshakes in progress
  end as `aborted`, and no timer, listener or socket outlives it. The handlers that outlive
  their connection stay bounded as [ADR 0015](0015-handlers-and-middleware.md) says. The
  default policy for a duplicate identity is `replace` (the old connection closes, its
  session ends), with `refuse` as the alternative; #27 confirms or changes that default
  from the pinned sources. Duplicates, message-id histories and the orphan bound are keyed
  on the identity in ASCII lowercase on every version: from 2.0.1 an identifierString is
  case-insensitive (P2-201 §2.1.4, P2-21 §2.1.4), and 1.6, which gives no case rule, takes
  the same key as implementation policy; events keep the identity as received. A listener's
  `identityCase: "sensitive"` (default `"insensitive"`) keeps the case of 1.6 keys, while
  2.x keys stay folded, so a 1.6 `abc` and a 2.x `ABC` share a key (amended by #222).
- **Limits** (#25, #27): a frame received is at most 1 MiB by default; binary frames are
  refused; the listener accepts the `permessage-deflate` a station offers (RFC 7692, which
  2.0.1 and 2.1 require a CSMS to support), with no context takeover, unless its
  `compression` is false, and bounds each message by the frame limit once inflated (1009
  beyond; probed on `ws` 8.23 and Bun 1.4.5 by #25); our clients do not offer it where the
  adapter allows (the global `WebSocket` of Node, undici 8.12.4, and that of Bun
  offer it by default: probed on Node 26.13.1 and Bun 1.4.5, 2026-11, re-verified by #25); a handshake lasts at most 10,000 ms; at most 64 handshakes are
  pending; the endpoint sets `maxConnections`; a ping interval and a pong timeout come from
  the pinned sources, or are documented as policy; the outbound queue keeps its existing
  `QueueLimits`. All are configurable and documented in the WebSocket guide, and each limit
  reached is an event with its `bound`. The close codes that go with them are cited by #25.
- **Events** (P0 for the bus, #25 and #27 for their types, #28 for the rest): see below.
- **Security** (#26): the OCPP security profiles are set per connector and per listener.
  A configuration that would silently downgrade, such as profile 2 or 3 over `ws://`,
  profile 3 without a client certificate, or credentials on an unsecured connection, is
  refused with a `Result` error when it is given, never by falling back. Credentials and TLS
  material are values or provider functions, never stored on a public object nor
  serialized. `authorize(request)` on the CSMS gets the identity, the decoded Basic
  credentials and a summary of the peer certificate, never its private key, and refuses
  before any session. A redaction test serializes every event and error of a refused and an
  accepted run and searches them for the secrets. The capabilities of each runtime are
  documented: a browser can set neither headers nor a client certificate (not probed: to
  be verified by #25 and #26), and the global `WebSocket` of Node takes no client TLS
  options without the `undici` package, while it and that of Bun take `headers` and
  `protocols` (probed on Node 26.13.1, undici 8.12.4, and Bun 1.4.5, 2026-11, re-verified
  by #25 and #26).
- **Compatibility** (#25): a WebSocket connection that is accepted takes a bare
  `CompatibilityOptions`, as [ADR 0014](0014-opt-in-compatibility-profiles.md) leaves open.

### Endpoint events

`onEvent(endpoint, type, listener)` extends the existing `onEvent`, returns the function
that removes the listener, and may be called before any connect or listen.
`onEvent(session, …)` does not change.

- The endpoint receives its own events and every event of its sessions, each with the
  `connectionId` and the `identity` of its connection (P0).
- Its own events are `session-opened` and `session-ended` (P0), `handshake-rejected`,
  `connection-opened` and `connection-closed` with its code, whether it was clean and an
  `initiator` (#25), and `reconnect-scheduled` with the attempt and the delay, and `limit`
  with its `bound` (#27). #28 adds `message-queued` to the events of a session; the
  outgoing `frame` event, told once `Transport.write` has resolved, is the completed write,
  so no separate `write-completed` event is added (amended by #28). #26 adds its refusals as causes of `handshake-rejected`, not as types of their
  own unless it shows a need.
- `session-ended` has an `initiator`: `local` when the transport of this endpoint closed
  the connection, `peer` when the other side did, `network` when it was lost with neither
  side closing it (`link.disconnect(cause)` on the memory transport). It is never derived
  from a `cause`. #27 may add values, such as `limit`, a replaced identity or the shutdown of
  a listener: additions only.
- Every event has a `sequence` and an `at`, and metadata only: no secret, and no peer
  content, which only the opt-in `capture` of an offer gets. The events of the endpoint
  are numbered among those of the endpoint; a forwarded session event keeps the `sequence`
  it has in its session. Every event of an endpoint also has an `endpointSequence`, from 1,
  strictly increasing over all its connections, taken when the event is told: a session
  event forwarded with no listener is not told and takes none (amended by #221).
- Listeners are isolated: what one throws or rejects is ignored (#28; no failure counter,
  which would add a public API without a requirement behind it — amended by #28), and never
  breaks the processing of a CALL. A slow synchronous listener blocks the event loop, which
  is documented.
- `events(endpoint, { buffer })` gives an `AsyncIterable` with a bounded buffer and an
  explicit `dropped` count (#28).
- No event of a connection follows its `connection-closed`, and no event of a session
  follows its `session-ended`.

### Consequences

- Good, because the package keeps zero runtime dependencies: an adapter is about 150 lines,
  and no record is superseded.
- Good, because the core is the same on Node, Bun and in a browser, and the runtime of each
  host is the one it already trusts.
- Good, because one listener on an endpoint sees every session, before the first connection,
  and each event says which connection it comes from.
- Good, because the initiator of an end can be told apart without any text of the runtime
  or of the peer reaching the application.
- Neutral, because a forwarded event keeps the `sequence` of its session: an application
  orders the events of an endpoint by `endpointSequence`, across its connections, or by
  `sequence` within one connection (amended by #221; `at` alone could not order events of
  the same millisecond).
- Bad, because the host installs `ws` itself on Node, and an adapter follows its API: a
  breaking release of `ws` or of `Bun.serve` needs a new adapter.
- Bad, because a browser can only use connections without a header, hence without the
  credentials of the security profiles that need one.
- Bad, because `initiator` says who ended a session and not why: an application that needs
  the reason reads `connection-closed` (#25).

### Confirmation

- `endpoint-events.types.ts` checks the types of the events and of both `onEvent`
  signatures, positive and negative.
- `endpoint-events.test.ts` checks the endpoint bus and `connectionId` on the memory
  transport: the order of the events, the `initiator` of each side, no event after
  `session-ended`, isolated listeners, the seeded ids, and nothing on a failed connection.
  The tests of each later part come with its pull request (#25 to #28).

## Pros and Cons of the Options

### An RFC 6455 server of our own on `node:http`

- Good, because nothing is installed by the host.
- Bad, because it is more than 1,500 lines of framing, masking, fragmentation and close
  handling to write and keep.
- Bad, because its security surface overlaps what #29 must qualify, and would be ours alone.
- Bad, because it would not run on Bun's server nor in a browser.

### `ws` as a runtime dependency

- Good, because it is the most used WebSocket server of Node.
- Bad, because it breaks the zero-dependency driver of three records (0004, 0009, 0010),
  which would have to be superseded.
- Bad, because Bun and the browsers would carry a package they do not use.

### Structural adapters, injected by the host

- Good, because the SDK imports no runtime package, and each runtime keeps its own server.
- Good, because the core is tested without a socket.
- Bad, because there is one adapter per runtime to maintain, and the host passes it.

### One bus per endpoint, which forwards each session event with its connection

- Good, because a single subscription covers every session, past and future, of the
  endpoint, which [ADR 0001](0001-functional-session-api.md) promises.
- Good, because the events of a session keep their type, extended only with the connection.
- Good, because the order between a session's events and its start and end is that of one
  bus.
- Bad, because the payload of a forwarded event is wider than that of the same event on its
  session.

### Separate streams per concern: one of the connections, one of the sessions

- Good, because each stream has a narrower type.
- Bad, because an application subscribes several times and correlates the streams by
  `connectionId` itself.
- Bad, because there is no order between two streams: a session event could be seen before
  the start of its session.

### Which side ended it: `initiator` is `local`, `peer` or `network`

- Good, because three values cover every end of a connection, and are known without reading
  any message.
- Good, because more values can be added without changing the existing ones.
- Bad, because it does not say why: the close code is on `connection-closed`.

### A single opaque `reason`

- Good, because it is free to hold anything.
- Bad, because an application cannot branch on it without parsing text.

### A category derived from the `cause` of the end

- Good, because it would be precise.
- Bad, because a `cause` may hold a secret or a runtime message, which no event may carry.
- Bad, because the same failure has different causes on each runtime.

## More Information

Issues: #25 (the WebSocket transport), #26 (security profiles), #27 (lifecycle), #28
(events). [ADR 0011](0011-rpc-engine-on-decoded-messages.md) keeps `openSession` internal,
[ADR 0012](0012-outbound-scheduling-of-sessions.md) rules out any replay after a connection
ends, and [ADR 0015](0015-handlers-and-middleware.md) bounds the handlers that outlive it.

Revisit if a runtime gains a WebSocket server of its own that every supported runtime
shares, or if the separate concerns of the events need streams of their own (#28).
