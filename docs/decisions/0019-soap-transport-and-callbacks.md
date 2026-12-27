---
status: "accepted"
date: 2026-12-12
decision-makers: Julien Herr
---

# OCPP 1.6 SOAP transport and callbacks

## Context and Problem Statement

[#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31) carries OCPP 1.6S in both
roles over HTTP, with the codec of
[#30](https://github.com/open-ocpp-stack/ocpp-ts/issues/30)
([ADR 0017](0017-optional-soap-package-and-xml-policy.md)). OCPP-S has no connection: a
station POSTs each of its requests to the CSMS's CentralSystemService, and the CSMS
POSTs each of its own to the address the station advertises in the WS-Addressing
`From` header, its ChargePointService. Every request is answered in the HTTP response
of its POST. The roadmap leaves five choices to the owner before implementation: where
the transport lives and how it reaches the RPC engine, what a session is without a
connection, which callback address a CSMS may call, how authentication and TLS are
configured, and which independent peer qualifies the result.

## Decision Drivers

- [ADR 0011](0011-rpc-engine-on-decoded-messages.md): the engine does not depend on a
  binding, and SOAP must not copy it. Handlers, middleware, deadlines, events and the
  outbound queue are those of OCPP-J, and so are the application contracts.
- [ADR 0016](0016-websocket-transport-and-endpoint-events.md): a session is only opened
  by a transport of the project; `openSession` is not a public API for applications.
- [ADR 0017](0017-optional-soap-package-and-xml-policy.md): the SDK has no XML
  dependency and imports nothing of `@open-ocpp-stack/ocpp-ts-soap`, not even a type; a
  JSON-only install has no SOAP, XML or WSDL transitive or type import.
- A callback address is the peer's content: calling it unchecked lets any client that
  reaches the CSMS make it send requests to any URL (server-side request forgery).
- Allowlists over denylists; no event or error carries a secret or peer content.
- A conformance tool never gives a silent false positive: a refused callback, a Fault
  and an HTTP failure are each observable and correlated with their CALL.

## Considered Options

D1, where the transport lives:

1. **In the SOAP package, over a transport SPI the SDK exports.**
2. In the SDK, as `/transports/soap`, with the codec injected by the SOAP package.
3. In the SOAP package, with its own dispatch of handlers.

D2, a session:

1. **One logical session per station identity.**
2. One session per HTTP request.

D3, the callback address a CSMS calls:

1. **A required policy, with SSRF guarantees.**
2. Trust the `From` of every request, as SteVe does.
3. Pin the address of the BootNotification, and refuse any change.

D4, authentication and TLS:

1. **Delegated to the host, with an explicit authorization contract.**
2. Built-in HTTP Basic and TLS configuration in the transport.

D5, the independent peer:

1. **SteVe for the SDK station, Java-OCA-OCPP's `ocpp16s` module for the SDK CSMS**,
   both pinned by digest in CI, and the Lab's HTTP peer for the failures they cannot be
   asked for.
2. SteVe only, the CSMS role qualified against the simulator of
   shiv3/ocpp-cp-simulator.
3. The simulator only, in both roles.

## Decision Outcome

Option 1 of each.

### D1: a transport SPI

The SDK exports a **Service Provider Interface**, `/rpc/transport`: a contract for the
project's transports, not for applications, but a public contract all the same, because
another package consumes it. It is minimal, versioned with the SDK, and has its own
positive and negative type tests.

- `openSession` takes the `Channel` the transport gives, rather than always building the
  OCPP-J one. The WebSocket and memory transports pass the OCPP-J channel, unchanged.
- The SPI carries only what a transport provides: a `Channel`, the endpoint events, the
  clock, scheduler and ids, the limits and deadlines. It names no SOAP type.
- `defineOffer` accepts `binding: "soap"` on 1.6, where the action types already exclude
  the actions that only have a JSON binding.
- No plugin mechanism and no dynamic discovery: the SOAP package imports the SPI
  explicitly.
- The byte bounds of the RPC layer (the outbound queue, event streams) count the bytes
  of what the channel encodes, whatever its binding; any bound still tied to JSON text
  is made binding-neutral in the SPI change, or named as JSON-only.

Option 2 would put SOAP code in a JSON-only install; option 3 copies the engine, which
ADR 0011 refuses.

### D2: a logical session per station identity

A SOAP session is logical: no network connection backs it.

| Aspect            | Policy                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Creation          | the first request that is valid and authorized (D4) for an identity                                                  |
| Identity          | case-sensitive on 1.6, as `identityCase: "sensitive"` of the WebSocket listener                                      |
| Concurrency       | creation is atomic: two concurrent requests of an identity reach one session                                         |
| Activity          | every valid exchange, in either direction                                                                            |
| Expiry            | after `idleMs` without activity: 3 × the heartbeat interval of the last BootNotification answer, at least 15 minutes |
| A request running | the session never expires for inactivity while an exchange is in progress                                            |
| Closing           | `close()` or expiry cancels the session's operations and releases its resources                                      |
| A station reboot  | a BootNotification does not recreate the session                                                                     |
| Count             | at most `maxSessions` per endpoint, configurable; past it a new identity is refused                                  |

An HTTP response stays attached to the HTTP exchange that carried its request, however
many requests of the same station are in progress at once. The expiry of a session is
implementation policy (OCPP-S says nothing of sessions), and is not the end of a
charging transaction.

### D3: a callback policy with SSRF guarantees

A CSMS takes a required `acceptCallback(identity, url)`; there is no default. An
allowlist of origins alone does not prevent SSRF, so the transport also holds:

| Protection        | Rule                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Schemes           | `https:` only, `http:` with `allowInsecureHttp: true`                                                                  |
| URL               | parsed and normalized with WHATWG `URL` before the policy sees it; no userinfo, no fragment                            |
| Allowlist helper  | `callbackAllowlist([...])`: exact origins, each optionally restricted to a path prefix                                 |
| Authorization     | the policy runs for the identity D4 authorized, never for one the envelope merely names                                |
| Redirects         | never followed: a callback answered 3xx fails                                                                          |
| A changed `From`  | validated again; the new address replaces the old one atomically, or is refused and the callback disabled (amended)    |
| A refused address | never called; told as an event, and the CSMS's CALLs fail as `no-callback` until an accepted address arrives           |
| Secrets           | no credential is sent to an address the policy did not accept; incoming `Authorization` is never reused for a callback |
| DNS rebinding     | the injected `fetch` or the network infrastructure checks the destination it connects to                               |

Private addresses are allowed when the policy accepts them: charging networks often run
over private APNs and VPNs, and blocking private ranges would refuse them. The SDK does
not resolve names itself; the deployment documentation states what the injected HTTP
client and the network must guarantee. A permissive policy, `() => true`, is allowed for
test benches, and documented as dangerous in production.

### D4: delegated TLS, explicit authorization

The transport implements no HTTP server, certificate store or authentication scheme. The
server side runs on the host's HTTP or HTTPS server (as the Lab's `listener` and
`handle`); the client side takes a `fetch`, whose TLS, client certificates and proxies
are its own. A request goes through five steps, in this order, and fails at the first
that refuses it:

1. **HTTP authentication**, `authenticate(request)`: HTTP Basic, mTLS or an identity a
   trusted proxy asserts. Answers before any XML is read, with the authenticated
   principal.
2. **SOAP decoding**: bounded in bytes, the XML policy of ADR 0017, `chargeBoxIdentity`
   read.
3. **Identity authorization**, `authorizeIdentity(principal, identity)`: the principal
   may act for that station. Without it, an authenticated station could speak for
   another and move its callback address.
4. **Callback validation**: the `From` it advertises, by D3.
5. **Session**: created or found (D2), then the handler.

Outgoing credentials are configured per identity or destination,
`callbackHeaders(identity, url)`, distinct from anything received.

### D5: independent peers

Neither SteVe nor Java-OCA-OCPP shares code with this project. The simulator becomes a
consumer of this SDK (shiv3/ocpp-cp-simulator#1058), so it is integration evidence, not
independent evidence.

| Peer          | SDK role tested | Purpose                                         |
| ------------- | --------------- | ----------------------------------------------- |
| SteVe         | station         | interoperability with an existing CSMS          |
| Java-OCA-OCPP | CSMS            | interoperability with an independent station    |
| Lab HTTP      | both            | failures, timeouts, invalid XML, correlation    |
| simulator     | station         | integration in a real consumer, not conformance |

The minimal scenario set: BootNotification and Heartbeat; Authorize, StartTransaction,
MeterValues and StopTransaction; GetConfiguration and RemoteStartTransaction from the
CSMS; a correlated SOAP Fault and a wrongly correlated one; an unavailable callback, a
timeout and a changed callback address. The codec's property tests cover every mapping,
so not every operation runs against both peers.

### Correlation and failures

The normative references are SOAP 1.2 Part 2 and the WS-Addressing 1.0 SOAP Binding, as
cited; what no clause settles is marked as implementation policy.

- A response is correlated by the HTTP exchange that carried it, then checked: its
  `RelatesTo` must name the request's `MessageID` and its `Action` the request's
  response action, or the CALL settles as `invalid-response`.
- A SOAP Fault in a response settles the CALL as `remote`, with the Fault's code and
  subcodes, only once its `RelatesTo` and its fault action are checked; otherwise
  `invalid-response`.
- A server answers a `Sender` Fault with HTTP 400 and every other Fault with 500
  (SOAP 1.2 Part 2 §7.5.2.2, table 20).
- An unknown action, and an incoming request refused as `binding-not-supported` (the
  Security Whitepaper's actions, or a `defineAction` one), are answered with a `Sender`
  Fault whose subcode is `wsa:ActionNotSupported` with the `wsa:ProblemAction` detail
  (WS-Addressing 1.0 SOAP Binding), never with an OCPP-J error code.
- A known action without a handler gets `Receiver`: implementation policy, the SOAP
  counterpart of OCPP-J's `NotImplemented`.
- An OCPP-J CALLERROR the engine emits on a SOAP session is mapped to a Fault:
  `FormationViolation`, `ProtocolError`, `TypeConstraintViolation`,
  `PropertyConstraintViolation` and `OccurenceConstraintViolation` (the 1.6
  spelling, kept as the engine emits it) to `Sender`, every other code to
  `Receiver`, with no peer content in the reason (implementation policy, amended
  below).
- A non-anonymous `ReplyTo` or `FaultTo` is refused: WS-Addressing asynchronous
  replies are not supported.
- An `action` parameter of the `Content-Type` must agree with the WS-Addressing
  `Action` when both are present.
- A failure certain before transmission (a refused callback, a `fetch` that rejects
  before sending) is told apart from one after it: a timeout or a lost response after
  the request left settles the CALL as `outcome-unknown`, since the station may have
  executed it. The transport never retries.

### Amendment: the channel (2026-12-13)

Accepted by the owner on 2026-12-13, in the review of the SOAP channel (#334). What
the channel adds to the rules above, each implementation policy unless cited:

- **Sender codes.** The five codes above map to `Sender`: the engine names a
  missing member `OccurenceConstraintViolation` and a value outside its
  constraints `PropertyConstraintViolation` (1.6 errata J16E §5.2 keeps the first
  spelling), and both are faults of the message sent, as the three codes first
  listed are.
- **Exact Fault status.** A Fault in a response must come with the status its code
  has: `Sender` with HTTP 400, every other code with 500. Any other pair settles the
  CALL as `invalid-response`.
- **WS-Addressing fault action.** A Fault reporting a WS-Addressing fault (an
  `InvalidAddressingHeader`, as a duplicate `MessageID` or a non-anonymous
  `ReplyTo`) carries `http://www.w3.org/2005/08/addressing/fault`; any other Fault
  `http://www.w3.org/2005/08/addressing/soap/fault` (WS-Addressing SOAP Binding §6).
- **An HTTP answer that is not SOAP.** A 3xx, a media type other than
  `application/soap+xml`, a declared or read length past the bound, a body that
  fails or is not UTF-8: the request left, so the CALL is lost as
  `outcome-unknown`, never `invalid-response`, which is kept for a SOAP envelope
  the codec or the correlation refuses.
- **Bounded bodies.** A body is read as a stream, up to the byte bound, under the
  exchange's signal; past it the stream is cancelled and its reader released, and
  a declared `Content-Length` past it cancels the body unread. There is no
  `text()` fallback. The reader is the Lab's, shared through `/rpc/transport`.
- **Exchanges, not message ids.** The engine correlates a CALL with its exchange:
  the encoded message carries opaque transport metadata (`EncodedMessage.meta`,
  handed back in `MessageHead.meta`), and the channel writes only a message it
  encoded itself. No cache of encodings, no WS-Addressing `MessageID` given to the
  engine as an exchange id.
- **Abandon.** `Channel.abandon(messageId)` releases the exchange at once, whatever
  the `fetch` does: the engine is told the CALL is lost, the request is aborted,
  and a response that arrives later has its body cancelled and no RPC effect.
- **Incoming exchanges.** Each is bounded by `requestMs` (60 s by default) even if
  the engine never replies: past it the exchange is answered with a `Receiver`
  Fault. A client's abort answers it too; the abort listener is removed once it is
  answered.
- **Not transmitted.** A `fetch` that rejects is `outcome-unknown` by default: a
  client with proxies or retries cannot promise the request never left. A
  `notTransmitted(cause)` predicate, such as the exported `isConnectFailure` (an
  allowlist of connection codes, along a bounded and cycle-safe cause chain), makes
  it `NotTransmittedError` only where the client guarantees it.

### Amendment: the endpoints (2026-12-13)

Accepted by the owner on 2026-12-13, in the review of the SOAP endpoints (#336). It
settles an ambiguity of D3, where "the old one kept" contradicted "fail until an
accepted address arrives":

- **A refused callback fails closed.** A first accepted address activates the
  callback; a newer accepted one replaces it atomically; a refused one disables it,
  the CSMS's CALLs then failing as `transport` with nothing sent, until an address is
  accepted again. A request without `From` changes nothing.
- **Verdicts belong to a session.** A validation is ordered by when it started: an
  older one ending late never overwrites a newer decision, and one that started
  before the current session was created never applies to it. A client gone after an
  asynchronous step (authorization, callback policy) changes nothing: no session, no
  callback. A request refused for a non-anonymous `ReplyTo` or `FaultTo` is refused
  before step 3, so its `From` is never validated.
- **HTTP answers.** 401 (with headers the host gives, such as `WWW-Authenticate`; no
  scheme imposed), 403 for an identity not authorized, 405, 413 for a body past the
  bound, 415, and 503 past `maxSessions` or once stopped, all without an envelope; a
  SOAP Fault only for a message read: `Sender` on 400, `Receiver` on 500.
- **Path rules.** `callbackAllowlist` takes an exact `path` or a `pathPrefix`; with
  either, an address whose path is not plain (percent-encoding, `;` parameters, an
  empty segment) is refused, since a proxy or the station may decode it otherwise. It
  does not bind an address to an identity: a policy keyed on the identity does.
- **Initialization.** `onSession` may be asynchronous, runs once per session, and the
  session serves requests only once it succeeded; on failure the session is ended and
  removed, and its waiting requests answered `Receiver`. The wait is shared, ends with
  the session (closing, expiry) and with each request's client, so an initialization
  that never settles holds nothing; a session ended during a request's callback
  validation is not recreated by that request.
- **Timers and bounds.** The SOAP channel and CSMS use the SDK's scheduler (delays
  past 2^31 − 1 ms included), re-exported by `/rpc/transport`; `requestMs` that is not
  a positive finite number is refused at construction.

### Amendment: Apache CXF Faults (2026-12-14)

Chosen by the owner on 2026-12-14 (#341), after the SteVe interoperability cell
S-steve-16-unknown recorded that SteVe 3.15.0 (Apache CXF) answers a refused request
with `wsa:Action` `urn://Ocpp/Cs/2015/10/:CentralSystemService:<Op>:Fault:SoapFault`
and a `Sender` Fault on HTTP 500:

- **Strict by default.** The channel keeps refusing such a reply as `invalid-response`,
  as the correlation rules above say.
- **A narrow opt-in.** `cxfFaults: true` accepts exactly CXF's default fault action for
  the operation and service called with SteVe's fault name `SoapFault` (CXF names an
  undeclared fault after the exception thrown, so another CXF service may send another
  name, which stays refused), and `Sender` on 500 with it, nothing wider; the
  outcome is `remote` with `details.deviations` naming each tolerance, so that
  evidence never reads as conformance.
- **Not a compatibility profile.** Java-OCA-OCPP's deviations stay #337's, not
  implemented.

### Amendment: one version per endpoint (2026-12-20)

Chosen by the owner on 2026-12-20 (#55), when the sessions gained OCPP 1.2 and 1.5:

- **One version per endpoint.** A SOAP endpoint has exactly one offer, of
  `defineSoapOffer`, and serves its version; a CSMS of several versions runs one
  endpoint per version, on its own URL. SOAP negotiates no version: the namespace of a
  body names it, and an endpoint answers a message of another version as an
  operation its WSDL lacks (`wsa:ActionNotSupported`), opening no session.
- **Not chosen:** several offers on one URL, picked by the namespace of each body, as
  SteVe does. It would make one URL's sessions differ by message, and the identity of a
  station would no longer name one session.
- The idle bound of D2 reads the `heartbeatInterval` of a 1.2 or 1.5
  BootNotification answer, the `interval` of a 1.6 one.

### Amendment: the description of a CALLERROR (2026-12-26)

The migration audit of the simulator
([#462](https://github.com/open-ocpp-stack/ocpp-ts/issues/462)) found that the text a handler gives
to `callError` reached a peer on OCPP-J and was lost on SOAP.

- **The reason of the Fault has it.** It is the code, then `: ` and the description:
  `InternalError: the connector is locked`. A Fault has no place of its own for the OCPP-J code, which
  the reason keeps first. The details are still not sent.
- **"No peer content in the reason" is now about the SDK.** The CALLERRORs that the session makes by
  itself have an empty description, a handler that throws included, and the Faults of the channel have
  constant reasons. What a handler writes there is the application's, as on OCPP-J.
- **A description that XML cannot carry** (a control character, a lone surrogate) is dropped, and the
  Fault names the code alone: the peer still gets its answer.

### Consequences

- Good: the SOAP package is the only new code a SOAP consumer installs; handlers and
  middleware are written once for both bindings.
- Good: a CSMS never calls an address the application did not accept, for a station the
  application did not authorize.
- Bad: the transport SPI becomes a public contract of the SDK, which a change of the
  engine must keep or version.
- Bad: two CI peers, a Java one among them, to pin and keep running.

### Implementation

Six pull requests, each reviewable alone: this record; the SDK SPI (`openSession` on a
`Channel`, SOAP offers); the SOAP channel (mapping, HTTP correlation, Faults, deadlines,
cancellation); sessions and endpoints (`connectSoap`, the server, callbacks, security,
expiry); interoperability against SteVe and Java-OCA-OCPP pinned in CI; negative tests
(Lab HTTP, SSRF, network failures, completing #33).

## More Information

[#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55) adds the 1.2 and 1.5
dialects on the same transport. [#33](https://github.com/open-ocpp-stack/ocpp-ts/issues/33)
takes the SOAP failure scenarios this transport makes observable.
