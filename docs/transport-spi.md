# Transport SPI

`@open-ocpp-stack/ocpp-ts/rpc/transport` is the Service Provider Interface of the
SDK ([ADR 0019](decisions/0019-soap-transport-and-callbacks.md)): what a transport
of this project that lives in another package needs to open sessions on the RPC
engine. Its consumer is the SOAP package. It is not an application API: an
application creates endpoints, defines handlers and calls through `/rpc` and the
transports, whatever the binding. The SPI is versioned with the SDK, names no SOAP
type, and has no plugin mechanism: a transport imports it explicitly.

| Export                  | Gives                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| `createSoapEndpoint`    | a station or a CSMS of one 1.6 SOAP offer, with the options and errors of `createStation`/`createCsms` |
| `openLogicalSession`    | the session of a logical connection on a SOAP endpoint, over the `Channel` the transport gives         |
| `drainLogicalSession`   | waits for what a session has in flight, as a closing transport does                                    |
| `Channel` and its types | `encode`, `write(raw, head)`, `subscribe`; the inbound and outbound messages; `MessageHead`            |

## Offers and endpoints of a binding

`defineOffer` takes `binding: "soap"` on OCPP 1.6 only, and throws a `TypeError` on
any other version; the action types of a SOAP session already exclude the actions
that only have a JSON binding. An endpoint offers one binding: `createStation` and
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

## Logical connections

No socket backs a logical connection. Its endpoint tells
`logical-connection-opened` (`connectionId`, `identity`) before the
`session-opened` of its session, and `logical-connection-closed` (`initiator`, and
`reason`: `closed` when a side closed it, `expired` when it went idle past its
transport's bound) after its `session-ended`. `connection-opened` and
`connection-closed` stay WebSocket events: a logical connection has no close code
and no compression. A SOAP endpoint keys its stations by identity as given, case
included: OCPP 1.6 gives no case rule.
