# Fault injection

`/testing` injects deterministic faults beneath a nominal session
([#33][i33], [ADR 0018](decisions/0018-deterministic-fault-injection.md)): it
wraps the WebSocket adapter a session runs over, so a station or a CSMS of this
SDK meets lost, late, repeated, reordered or rewritten frames without any line of
`rpc` changing. It is for tests only: no nominal module reaches `testing/`, and
what `testing/` imports is an allowlist (the ports and the adapter contract),
both held by the [boundary check](package-boundaries.md#verification).

```ts
import { createFaultyClient } from "@open-ocpp-stack/ocpp-ts/testing";

const { client, trace } = createFaultyClient(wsClient(WebSocket), {
  plan: ({ direction, text }) =>
    direction === "received" && text.startsWith("[3,") ? { kind: "drop" } : { kind: "deliver" },
});
await connectWebSocket(station, { url, identity: "CP1", client });
```

`createFaultyClient(client, options)` wraps a `ClientAdapter`, for a station
under test; `createFaultyServer(server, options)` wraps a `ServerAdapter`, for a
CSMS under test. A connection opened without the wrapper meets no fault, and
the plan is given each connection's number and, on the server, its
`ConnectionInfo`, to fault one station and spare another.

## The plan

`plan(frame)` decides every text frame, in both directions: `sent` by the local
side, `received` from the peer. `frame` carries the `connection` (from 0), the
`direction`, the `index` (from 0, per connection and direction) and the `text`.
A plan that is a function of the frame alone replays the same faults on every
run; every `ms` goes through the `scheduler` given (the runtime's by default),
so on virtual time the run is deterministic.

| Action                                 | Effect                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `{ kind: "deliver" }`                  | as is                                                                                       |
| `{ kind: "drop" }`                     | lost; a write still succeeds, as a network that lost the frame after the socket took it     |
| `{ kind: "delay", ms }`                | delivered `ms` later; later frames may overtake it                                          |
| `{ kind: "duplicate", copies?, ms? }`  | delivered, then `copies` more (1 by default), at once or `ms` later                         |
| `{ kind: "hold" }`                     | held back in its direction until a `release`                                                |
| `{ kind: "release", held?, reverse? }` | delivers the held frames `before` (default) or `after` this one, in their order or reversed |
| `{ kind: "rewrite", text }`            | another text delivered in its place, in one TEXT frame                                      |
| `{ kind: "close", code?, deliver? }`   | closes with `code` (1000 by default, or 3000 to 4999) after the frame, or instead of it     |

Every fault stays inside valid framing: a frame is never split, corrupted or
sent as binary, and a close carries a code a peer may receive. Invalid RFC 6455
framing and TLS faults are [#285][i285]'s. A plan that throws, or answers
anything but one of these actions, delivers nothing and closes the connection
with 1011, recorded as `plan-error`: a broken plan never passes for one that
applied.

A write through `sendWithCompletion` completes with the first text handed to the
socket; a frame dropped, held or delayed completes at once, as the network took
it. Everything else about a socket, its close, ping, state, buffered amount and
extensions, is the runtime's own.

## The trace

`trace.records()` is the evidence, in order: a `decision` for each frame (its
text and the action), a `delivery` for each text handed to the socket or to the
core, an `undelivered` for a frame still delayed or held when its connection
ended, which is never delivered after the close, and a `plan-error`. Each record
has `at`, the clock reading. A verdict reads what was delivered, not what the
plan was meant to do. `maxRecords` (4,096 by default) bounds the trace, the
oldest evicted first, and `trace.lost()` counts them: a verdict over a trace
that lost records is partial.

## The negative matrix

[`negative-matrix.test.ts`](../packages/sdk/test/negative-matrix.test.ts) pairs
a [Lab](lab.md) peer with a nominal session in both roles over the loopback:
a Lab station against the SDK CSMS, and a Lab CSMS against the SDK station. Each
row sends one invalid exchange in valid framing and states what the wire carried
back and what reached a handler, with the T case it gives evidence for. The
verdicts are this SDK's [documented answers](rpc.md#answers), observed; they are
no OCA certification.

[`faults-websocket.test.ts`](../packages/sdk/test/faults-websocket.test.ts) puts
nominal sessions under the plan. One of its rows records a behaviour worth
knowing: a CALL the network duplicates reuses an id still in use, so the CSMS
answers the copy with a `GenericError` CALLERROR before its handler's
CALLRESULT, and that CALLERROR settles the station's call. The handler runs
once.

[i33]: https://github.com/open-ocpp-stack/ocpp-ts/issues/33
[i285]: https://github.com/open-ocpp-stack/ocpp-ts/issues/285
