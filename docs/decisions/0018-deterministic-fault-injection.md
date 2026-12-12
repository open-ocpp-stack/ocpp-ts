---
status: "accepted"
date: 2026-12-12
decision-makers: Julien Herr
---

# Deterministic fault injection below the session

## Context and Problem Statement

[#33](https://github.com/open-ocpp-stack/ocpp-ts/issues/33) asks for deterministic
drop, delay, duplicate, reorder and rewrite of OCPP traffic, scoped to one test
connection (T37), with negative suites in both roles that report the wire evidence
they observed (T36, T38). The pieces exist apart:

- the memory link already loses, delays, duplicates and rejects frames on virtual
  time (`MemoryDelivery`, T19), for memory sessions only;
- the Lab ([#32](https://github.com/open-ocpp-stack/ocpp-ts/issues/32)) sends and
  captures raw OCPP-J and HTTP, with no session behind it;
- sessions are opened only by the transports of the package
  ([ADR 0011](0011-rpc-engine-on-decoded-messages.md)), so a test cannot hand a
  session a `Transport` of its own over WebSocket.

Where are faults injected, so that a nominal session under test meets them over
memory and over WebSocket, without a fault reaching another connection or a
production build?

## Decision Drivers

- No change to `rpc`, the session or the codec: nothing in the nominal path can be
  switched on by configuration.
- Scope is one connection, by construction rather than by a filter.
- Deterministic: the Clock, Scheduler and IdGenerator ports, and a plan that is a
  pure function of the frame and its index.
- Valid framing always: invalid OCPP in valid TEXT is this issue's, invalid
  RFC 6455 or TLS is [#285](https://github.com/open-ocpp-stack/ocpp-ts/issues/285)'s
  (T36).
- Every decision is evidence: what the plan did to each frame is recorded, so a
  verdict never rests on an assumption about what was sent.
- Zero runtime dependencies; the SDK's entry points that production code imports
  stay free of it.

## Considered Options

1. **A fault plan applied beneath the session, in `/testing`**: a wrapper of the
   WebSocket adapter contract (`ClientAdapter`, `ServerAdapter`) whose sockets pass
   every text frame through the plan, and the same plan type for the memory link.
2. **Lab only**: negative scenarios drive raw Lab peers; nominal sessions never meet
   a fault, and T37 stays limited to the memory link.
3. **Named stages inside the session**: hooks before validation and after encoding.

## Decision Outcome

Chosen option: 1, decided by the owner on 2026-12-12, because it is the only one that puts a nominal session over a
real transport under faults without touching the nominal path. The adapter
contract is the narrowest seam the package already exposes: text in, text out,
below the codec and above the framing. Wrapping it changes nothing the session or
the endpoint does, and a connection opened without the wrapper cannot meet a fault.

The plan is decided per frame, in each direction:

| Action      | Effect                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------- |
| `deliver`   | as is                                                                                        |
| `drop`      | lost; the write still succeeds, as a network that lost it after the socket took it           |
| `delay`     | delivered `ms` later on the scheduler; later frames may overtake it                          |
| `duplicate` | delivered, then `copies` more, at once or `ms` later                                         |
| `hold`      | kept until a later `release`, which delivers the held frames in the order it gives (reorder) |
| `rewrite`   | another text delivered in its place: still one valid TEXT frame                              |
| `close`     | the connection closed with a chosen code after the frame, delivered or not                   |

The trace records, for each frame, its direction, index, original text, action and
the texts the next layer accepted or refused, with `at` from the clock; it is
bounded as the Lab's capture is. A delivery means the socket or the core took the
text, not that the peer read it: the faults are those of application messages,
not a simulation of TCP. The negative matrix pairs a nominal session with a Lab peer: a Lab CSMS
against the SDK station, a Lab station against the SDK CSMS endpoint, each case
naming the T case it gives evidence for.

### Consequences

- Good: no line of `rpc` changes; the boundary check can hold `testing/` away from
  every module production imports, and nothing nominal away from `testing/`.
- Neutral: the memory link keeps its own `MemoryDelivery` (T19), whose `reject`
  has no WebSocket counterpart; the action names are shared, the types are not.
- Bad: faults are only as fine as a frame. A fault between decoding and validation
  is not expressible; the Lab covers that by sending the invalid text itself.
- Bad: an adapter wrapper sees what the runtime hands it, so a fault inside a
  fragmented message or a compressed frame is out of reach, which is #285's by
  scope.
- Neutral: SOAP callback faults wait for #31's transport; the HTTP Lab already
  answers what a test says, which covers the CSMS-under-test side until then.

### Confirmation

A test per action and direction over fake sockets on virtual time
(`faults.test.ts`); nominal sessions under faults in both roles over the WebSocket
loopback, a second station on the same CSMS meeting no fault
(`faults-websocket.test.ts`); the negative matrix of Lab peers against nominal
sessions (`negative-matrix.test.ts`); and the boundary check, which holds what
`testing/` imports to an allowlist and refuses a nominal module that reaches it.

## Pros and Cons of the Options

### A fault plan beneath the session, in `/testing`

- Good, because it reaches nominal sessions over WebSocket and memory alike.
- Good, because scope is a connection by construction.
- Bad, because it adds a public surface to `/testing` that must stay stable.

### Lab only

- Good, because it adds no API.
- Bad, because a nominal session never meets a dropped, late or reordered frame
  over WebSocket, which is what T37 asks.

### Named stages inside the session

- Good, because faults could sit between decoding and validation.
- Bad, because it puts test hooks in the nominal path, which a misconfiguration
  could switch on in production, the risk #33 names.
