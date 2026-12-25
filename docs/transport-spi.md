# Transport SPI

`@open-ocpp-stack/ocpp-ts/rpc/transport` is the Service Provider Interface of the
SDK ([ADR 0019](decisions/0019-soap-transport-and-callbacks.md)): what a transport
of this project that lives in another package needs to open sessions on the RPC
engine. Its consumer is the SOAP package. It is not an application API: an
application creates endpoints, defines handlers and calls through `/rpc` and the
transports, whatever the binding. The SPI is versioned with the SDK, names no SOAP
type, and has no plugin mechanism: a transport imports it explicitly.

| Export                  | Gives                                                                                                                |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `createSoapEndpoint`    | a station or a CSMS of one SOAP offer (1.2, 1.5 or 1.6), with the options and errors of `createStation`/`createCsms` |
| `openLogicalSession`    | the session of a logical connection on a SOAP endpoint, over the `Channel` the transport gives                       |
| `drainLogicalSession`   | waits for what a session has in flight, as a closing transport does                                                  |
| `Channel` and its types | `encode`, `write(raw, head)`, `subscribe`, `abandon`; the listener's `lost`; the messages; `MessageHead`             |
| `defineBindingOffer`    | the offer of a binding with its own payload check: SOAP on 1.2, 1.5 or 1.6, with `check` and `actions`               |
| `PayloadRefusedError`   | what a channel's encoder rejects with when the binding refuses a payload, with its `BindingDiagnostic`               |
| `NotTransmittedError`   | the SDK's class, re-exported so that a transport loads `/rpc/transport` only                                         |
| `systemScheduler`       | the SDK's runtime timers, delays past 2^31 − 1 ms included, for a transport's own deadlines                          |
| `readBoundedBody`       | reads an HTTP body stream up to a byte bound, under a signal; cancels and releases it past the bound                 |
| `discardBody`           | cancels a body that will not be read                                                                                 |

## Offers and endpoints of a binding

`defineOffer` is JSON-only ([ADR 0020](decisions/0020-binding-aware-payload-contracts.md)).
A SOAP offer is `defineBindingOffer({ version, binding: "soap", check, actions,
extensions? })`, `version` being `"1.2"`, `"1.5"` or `"1.6"`, which the SOAP package's `defineSoapOffer` calls: `check` is
the binding's payload check, a function of JSON values, and `actions` lists, per
requester, the actions it has a message for: exactly those the SOAP catalog of that
version authorizes, each once. A missing, extra or repeated action throws a `TypeError`, so a
list that drifts from the catalog is refused. It takes no `schemas`, `compatibility`,
`specificationDivergences` or `capture`, which nothing of a 1.6 binding offer would reach.

- `check(target, payload)` gets `{ action, kind, requester }`, `requester` being the
  role that sent the CALL, a response's included, and the payload the peer reads,
  deeply frozen. It returns `undefined` for a valid payload or a `BindingDiagnostic`
  (`instancePath`, `keyword`, `category`: `structure`, `occurrence`, `type`, `value`
  or `unknown-action`), never a value of the payload. There is no fallback to the
  JSON schemas.
- A check that throws, or returns anything else, is a failure of the validator: the
  engine takes the path it takes for a validator that throws.
- A channel whose encoder refuses a payload rejects with `PayloadRefusedError`, which
  carries a `BindingDiagnostic`: the CALL ends as `invalid-payload`, not `transport`.

The action types of a SOAP session already exclude the actions that only have a JSON
binding. An endpoint offers one binding: `createStation` and
`createCsms` take JSON offers, `createSoapEndpoint` the one SOAP offer, and each
throws a `TypeError` on the other binding. The WebSocket and memory transports refuse
a SOAP endpoint (`Expected an endpoint of JSON offers`), and `openLogicalSession` a
JSON one.

## The channel

A transport gives the engine a `Channel`: `encode` turns an outbound message into the
text it writes and the payload the receiver reads, without throwing; `write(raw,
head)` hands the text over as `Transport.write` does, and fails as it does, with
`NotTransmittedError` when no part of it left; `subscribe` sets the listener of
inbound messages and of the end. `head` names the kind and the id of the message the
text encodes, so that a binding which answers a CALL on the exchange that carried it
finds that exchange. The byte bounds of the session (the outbound queue, the event
streams) count the UTF-8 bytes of the text `encode` gives, whatever the binding.

`encode` runs before the payload is checked and before the message waits its turn:
a channel creates no network resource there. With `unchecked`, for a reply that the handler gave
[unchecked](rpc.md#relaxed-validation), it writes an error whose code or description the edition does
not admit; a channel whose errors carry any code ignores it.

`encode` may attach `meta` to what it returns: opaque to the engine, which hands it
back as `head.meta` in the `write` of that same encoding, CALL, result or error. A
channel uses it to carry what its write needs (the destination it encoded for, the
status of a reply) and to refuse a text it did not encode, without a cache keyed by
the text.

### The texts of a message

For an endpoint that [observes its messages](rpc.md#observed-messages), the listener has `aside`,
and the channel then gives it the texts: `raw` on each message, and `aside(message)` for a text that
the engine does not see, one that the channel drops, or answers by itself, and that answer. Its
`verdict` is `valid`, `refused` or `unchecked`. On other endpoints `aside` is undefined, and `raw`
has no use. A binding whose texts cost too much to be read twice also gives `envelope`, on these and on
what `encode` returns: the `addressing` ids of the message, whole, and its decoded `payload`. The event
[bounds the first and copies the second](rpc.md#observed-messages). The OCPP-J channel gives none.
The `payload` is JSON data: null, booleans, finite numbers, strings, arrays and plain objects. When any
part of it is something else (a `Map`, a typed array, a `bigint`, a cycle), or reading it throws, the event
has no `payload`, and neither its other fields nor the message change.

A channel that writes any text of the application, as the OCPP-J one does, has `describe(raw)`, which
tells the kind, the id and the action that the text claims, and asks `listener.claim`, when it is
defined, before it gives a frame: [raw frames](rpc.md#raw-frames). A channel without `describe`, as
the SOAP one, refuses both with a `TypeError`.

### Message ids and exchanges

The `messageId` of a channel's messages is the engine's correlation key, which a
binding may keep apart from its protocol's id. An OCPP-J channel uses the frame's id.
A binding whose replies travel on the exchange of their request gives the engine one
id per exchange, opaque and of that channel alone, and maps it to the protocol's id
itself: two requests that carry the same protocol id then never share a reply, and the
engine's correlation never depends on what the peer sent. The SOAP channel does so,
and admits one exchange per WS-Addressing `MessageID` in progress (ADR 0019).

### A CALL on an exchange of its own

| Moment       | Contract                                                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `write`      | resolves once the request is handed to the client, without waiting for its response: the outbound queue, replies included, is never held by an HTTP exchange                                                                   |
| The response | delivered through `ChannelListener.message`, as a reply of the CALL's id, or a refused reply (`invalid-response`)                                                                                                              |
| A failure    | `ChannelListener.lost(messageId, cause)`: that CALL alone settles, `transport` on a `NotTransmittedError`, `outcome-unknown` otherwise; the session stays                                                                      |
| Giving up    | a CALL that ends without its reply (canceled, a deadline, the end) calls `Channel.abandon(messageId)`: the channel stops the local exchange, never the peer, and tells `lost` at once, whatever its client does with the abort |
| The end      | the channel releases every exchange in progress before it tells `closed`                                                                                                                                                       |

A lost CALL gives its place to the next one at once; a canceled CALL keeps it until its
exchange is lost or its response deadline elapses, as on OCPP-J. The SOAP channel loses
an abandoned exchange at once, so its place is free in the next microtask. Both methods are for
bindings of that shape: the OCPP-J channel never calls `lost` and has no `abandon`.

## Logical connections

No socket backs a logical connection. Its endpoint tells
`logical-connection-opened` (`connectionId`, `identity`) before the
`session-opened` of its session, and `logical-connection-closed` (`initiator`, and
`reason`: `closed` when a side closed it, `expired` when it went idle past its
transport's bound) after its `session-ended`. `connection-opened` and
`connection-closed` stay WebSocket events: a logical connection has no close code
and no compression. A SOAP endpoint keys its stations by identity as given, case
included: OCPP 1.6 gives no case rule.
