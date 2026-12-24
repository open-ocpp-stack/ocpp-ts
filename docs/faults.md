# Fault injection

`/testing` injects deterministic faults beneath a nominal session
([#33][i33], [ADR 0018](decisions/0018-deterministic-fault-injection.md)): it
wraps the WebSocket adapter a session runs over, so a station or a CSMS of this
SDK meets lost, late, repeated, reordered or rewritten frames without any line of
`rpc` changing. The faults are at the level of application messages, one text
frame at a time: this is no simulation of TCP, of a network's timing or of its
congestion, and a frame the plan delivers is one the next layer accepted, not
one the remote peer received. It is for tests only: no nominal module reaches `testing/`, and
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
framing and TLS faults are [below the frames](#below-the-frames). A plan that throws, or answers
anything but one of these actions, delivers nothing and closes the connection
with 1011, recorded as `plan-error`: a broken plan never passes for one that
applied. A frame sent through such a plan fails its write: `send` throws the
plan's error, and `sendWithCompletion` completes with it. What a plan throws
that is no `Error`, `undefined` and `null` included, is wrapped in one, the
value as its `cause`, so that no completion reads it as a success. A WHATWG `WebSocket`
(`globalClient`) may not send 1011, so there the connection closes without a
code and the peer sees 1005; the `plan-error` record is the evidence.

Two bounds keep a plan from growing a connection without limit, and a frame
that would pass one is a `plan-error` too: `maxWaiting` (1,024 by default), the
frames held or delayed at once per connection, a duplicate with `ms` counting
as one, and `maxCopies` (64 by default), the most `copies` of a `duplicate`.
Both, like `maxRecords`, are integers from 1, or `createFaultyClient` and
`createFaultyServer` throw a `TypeError`.

A write through `sendWithCompletion` completes with the write of the frame's own
text, never with a copy's or a released frame's; so a `release` that writes held
frames before it still completes with its own frame. On a socket that has
`sendWithCompletion`, every write goes through it, the frame's own, a copy, a
delayed or a released frame, and through `send` too: the completion of a write
the caller did not make only feeds the trace, so that a write the runtime fails
after taking it is never traced as a `delivery`. A frame dropped, held or delayed completes at once, as a network that
took it. A refusal of the frame's own text, by the socket or by the core
receiving it, is raised to the caller, as without the wrapper; the refusal of a
copy, a delayed or a released frame, which has no caller, is recorded and never
thrown from the scheduler. Everything else about a socket, its close, ping,
state, buffered amount and extensions, is the runtime's own.

## The trace

`trace.records()` is the evidence, in order: a `decision` for each frame (its
text and the action); on a socket with `sendWithCompletion`, a `written` for
each text handed to it, in the order of the writes, then its `delivery` once
the runtime completed the write without an error, in the order of the
completions, which may differ; otherwise a `delivery` for each text the socket
or the core accepted, once it did; a `delivery-failed`, with the
`error`, for a text the next layer refused; an `undelivered` for a frame still
delayed or held when its connection ended, or due on a socket no longer open,
which is never handed on; and a `plan-error`. A `delivery` proves that the
socket took the text, not that the peer read it. Each record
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

### Over OCPP-S

[`packages/soap/test/negative-matrix.test.ts`](../packages/soap/test/negative-matrix.test.ts)
does the same over SOAP, on real HTTP on the loopback. The Lab's
[HTTP peer](lab.md#http) faces an endpoint of the SOAP package in each role:

- **Requests to the CSMS.** A Lab station sends one invalid request: a body that
  is no XML, a DOCTYPE, a SOAP 1.1 envelope, an unknown `mustUnderstand` block,
  a body that breaks its XSD sequence, an unknown `Action`, a request of the
  other role's service, a response nobody waits for, an `Action` or a
  `Content-Type` action of another operation, a media type that is not SOAP 1.2,
  a `GET`. Each row states the status, the Fault code and the subcodes it is
  answered with, and that no handler ran.
- **Answers to the station's CALLs.** A Lab CSMS gives one invalid answer to a
  CALL of the SDK's station.
- **Answers to the CSMS's callbacks.** A Lab station gives one invalid answer to
  a callback of the SDK's CSMS, at the address it advertised in its `From`.

In the last two, the invalid answers are a response related to another
`MessageID`, of another operation or breaking its schema, a correlated `Receiver`
Fault, a `Sender` Fault off 400, a 500 that is no SOAP, a redirect, and no answer
within the deadline. Each row states the failure kind the application sees
(`invalid-response`, `remote`, `outcome-unknown`), and that the redirect was not
followed.

After every row, a valid exchange still succeeds. The verdicts are the
documented ones of the [endpoints](soap.md#endpoints), the
[channel](soap.md#the-channel-of-a-session) and the [refusals](soap.md#refusals),
observed. Every invalid body is a valid one with one substitution, and a
substitution that matches nothing fails the row rather than sending the valid
body.

## Below the frames

Faults of RFC 6455 framing and of TLS ([#285][i285]) are written by an adapter
of the tests, not of the package:
[`packages/sdk/test/lower-layer/`](../packages/sdk/test/lower-layer/). It is
outside every entry point and every nominal transport: it imports `node:*` and
its own directory only, and no SDK module reaches it, both held by the
[boundary check](package-boundaries.md#verification). It has three parts:

- `frames.ts` writes a frame bit by bit (FIN, RSV, opcode, mask, length form)
  and reads back the frames a runtime wrote.
- `raw-peer.ts` is a WebSocket server and client on a bare TCP socket: it does
  the opening handshake by hand, then writes the bytes it is given and records
  what comes back, frame by frame, and the end of the stream.
- `tls-records.ts` relays TCP between a client and a TLS server, cut into TLS
  records, and flips a bit of one, truncates it, resets the stream there or
  replaces it.

`framing-faults.ts` lists sixteen faults, each with the section of RFC 6455
that has its receiver fail the connection and the code it sends (1002, 1007,
or 1009 for a length past what it takes), and four valid framings next to them
(fragments, a ping between fragments, an empty last continuation, a character
split between fragments) that a receiver must deliver. Every case carries one
valid CALL, so that a refusal can only be the framing's.

The adapter is qualified on its own before any SDK test relies on it (T36):
[`lower-layer-adapter.test.ts`](../packages/sdk/test/lower-layer-adapter.test.ts)
has `ws` receive each case in both directions, and requires the code of each
fault and the delivery of each valid framing, and has `node:tls` meet each
record fault with its own error. A fault the relay never applied fails its row.
Then [`websocket-framing-faults.test.ts`](../packages/sdk/test/websocket-framing-faults.test.ts)
and [`websocket-tls-faults.test.ts`](../packages/sdk/test/websocket-tls-faults.test.ts)
state what an SDK endpoint reports for each
([a frame the runtime refuses](websocket.md#a-frame-the-runtime-refuses)), next
to invalid OCPP in a valid TEXT frame, which it answers on a connection that
stays. These are this SDK's verdicts, observed on `ws` and Bun 1.5.0; they are
no certification of a runtime.

[i33]: https://github.com/open-ocpp-stack/ocpp-ts/issues/33
[i285]: https://github.com/open-ocpp-stack/ocpp-ts/issues/285
