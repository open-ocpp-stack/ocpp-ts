---
status: "proposed"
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
  outbound queue are those of OCPP-J.
- [ADR 0016](0016-websocket-transport-and-endpoint-events.md): a session is only opened
  by a transport of the project; `openSession` is not a public API for applications.
- [ADR 0017](0017-optional-soap-package-and-xml-policy.md): the SDK has no XML
  dependency and imports nothing of `@open-ocpp-stack/ocpp-ts-soap`; a JSON-only
  install has no SOAP, XML or WSDL transitive or type import.
- A callback address is the peer's content: calling it unchecked lets any client that
  reaches the CSMS make it send requests to any URL (server-side request forgery).
- Allowlists over denylists; no event or error carries a secret or peer content.
- A conformance tool never gives a silent false positive: a refused callback, a Fault
  and an HTTP failure are each observable and correlated with their CALL.

## Considered Options

D1, where the transport lives:

1. **In the SOAP package, over a transport interface the SDK exports** for the
   project's own transports: a subpath such as `/rpc/transport`, documented as a
   contract for transport authors, versioned with the SDK.
2. In the SDK, as `/transports/soap`, with the codec injected by the SOAP package.
3. In the SOAP package, with its own dispatch of handlers.

D2, a session:

1. **One session per station identity**, opened by the first request the CSMS accepts
   (or `connectSoap` on the station), ended by `close()` or after `idleMs` without a
   request (default 3 × the 1.6 heartbeat interval the BootNotification answer gave,
   at least 15 minutes).
2. One session per HTTP request.

D3, the callback address a CSMS calls:

1. **A required policy**, `acceptCallback(identity, url)`, run when a request carries a
   `From` that differs from the address held for the identity. `http:` and `https:`
   only, no userinfo, no fragment; a refused address is not stored and is told as an
   event, and the CSMS's CALLs to that station then fail as `no-callback` until an
   accepted one arrives. A helper `callbackAllowlist([...origins])` covers the common
   case.
2. Trust the `From` of every request, as SteVe does.
3. Pin the address of the BootNotification, and refuse any change.

D4, authentication and TLS:

1. **Delegated to the host, with hooks**: the server side takes the host's HTTP or
   HTTPS server (as the Lab's `listener` and `handle`), and an `authorize(request)` hook
   that answers before any XML is read; the client side takes a `fetch` (TLS, client
   certificates and proxies are its own) and `headers` (HTTP Basic, as an application
   sets it). Plain `http:` callbacks and endpoints only with `allowInsecureHttp: true`.
2. Built-in HTTP Basic and TLS configuration in the transport.

D5, the independent peer:

1. **SteVe for the SDK station** (CSMS of OCPP 1.6S, calls back over the station's
   `From`), **Java-OCA-OCPP's `ocpp16s` module for the SDK CSMS**, both pinned by
   digest in CI, a Lab HTTP peer for the failures they cannot be asked for.
2. SteVe only, the CSMS role qualified against the simulator of
   shiv3/ocpp-cp-simulator.
3. The simulator only, in both roles.

## Decision Outcome

Proposed: option 1 of each. To be accepted by the owner.

- **D1.** The transport needs `openSession`, which stays out of the application-facing
  entry points. Option 2 would put SOAP code in a JSON-only install; option 3 copies
  the engine, which ADR 0011 refuses. The interface carries only what a transport
  provides (a `Channel`, the endpoint events, the clock, scheduler and ids), so the
  SOAP package depends on it and on nothing internal. `defineOffer` accepts
  `binding: "soap"` on 1.6, where the action types already exclude the JSON-only
  actions.
- **D2.** Deadlines, the queue and handlers need a session's lifetime. The idle bound
  is implementation policy: OCPP-S says nothing of a session, and a station that sends
  nothing for three heartbeat intervals is the one the CSMS would consider gone.
- **D3.** SSRF is the reason. Option 2 qualifies against SteVe and is what a test bench
  wants, so the policy may be `() => true`, but only written so: there is no default.
- **D4.** 1.6S has no security profile (the Security Whitepaper binds only OCPP-J), and
  the runtimes already own TLS. A hook keeps credentials out of the transport and of
  its events.
- **D5.** Neither SteVe nor Java-OCA-OCPP shares code with this project, and together
  they cover both roles with an implementation that is not ours. The simulator is a
  consumer of this SDK (#1058), so it qualifies nothing.

### Correlation and failures (no choice, recorded)

The section numbers below are from memory and are checked against the pinned
W3C texts before this record is accepted, as [reference sources](../reference-sources.md)
require.

- A response is correlated by the HTTP exchange that carried it, then checked: its
  `RelatesTo` must name the request's `MessageID` and its `Action` the request's
  response action, or the CALL settles as `invalid-response`.
- A SOAP Fault in a response settles the CALL as `remote`, with the Fault's code and
  subcodes; an HTTP status that carries no SOAP envelope, a network failure and a
  timeout settle it as a transport failure, each with its own reason. SOAP 1.2 Part 2
  §7.5.1.2: a server answers `Sender` with 400 and every other Fault with 500.
- An incoming request refused as `binding-not-supported` (the Security Whitepaper's
  actions, or a `defineAction` one) is answered with a `Sender` Fault whose subcode is
  `wsa:ActionNotSupported` (WS-Addressing 1.0 SOAP Binding §6.4.4), never with an OCPP-J
  error code. An action without a handler gets `Receiver`, as OCPP-J's
  `NotImplemented`.
- An OCPP-J CALLERROR the engine emits on a SOAP session is mapped to a Fault:
  `FormationViolation`, `ProtocolError` and `TypeConstraintViolation` to `Sender`,
  every other code to `Receiver`, with no peer content in the reason.

### Consequences

- Good: the SOAP package is the only new code a SOAP consumer installs; handlers and
  middleware are written once for both bindings.
- Good: a CSMS never calls an address the application did not accept.
- Bad: the transport interface becomes a public contract of the SDK, which a change of
  the engine must keep or version.
- Bad: two CI peers, a Java one among them, to pin and keep running.

## More Information

[#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55) adds the 1.2 and 1.5
dialects on the same transport. [#33](https://github.com/open-ocpp-stack/ocpp-ts/issues/33)
takes the SOAP failure scenarios this transport makes observable.
