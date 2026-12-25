---
status: "accepted for 1.6J, 2.0.1J and 2.1J sessions; stabilization waits for 1.6S and endpoint events"
date: 2026-11-26
---

# Functional session API

## Context and Problem Statement

The [API design][api-design] calls for a functional API shared by tools that
initiate exchanges and tools that observe OCPP traffic. Before handshake an
`Endpoint` contains a role and offers. After selection a
`Session<Version, Binding, Role>` represents a single immutable combination
with a private identity. Runtime operations check the identity using
SDK-owned state. `NegotiatedSession` is a discriminated union. Callers narrow
its version, binding and role before dispatching; event observers can use the
union directly.

## Decision Outcome

`call` waits for a correlated `Result`. `submit` starts the same exchange and
returns its message ID and an `outcome` promise. Both represent expected
failures as resolved union values. A normal OCPP response can carry a business
rejection and still be a successful RPC exchange. A peer CALLERROR carries
its code, description and details. Invalid session identity and invalid handler
registration throw as programmer errors.

OCPP 2.1 `send` resolves with a local write receipt containing `messageId` and
`taken: true` once the transport has taken the text; the field was `written`
until [#295](https://github.com/open-ocpp-stack/ocpp-ts/issues/295). The promise that the
memory transport returns for a write is fulfilled once the link has taken the
serialized frame, before the peer receives it and even if the link then loses
it. The session learns of it in a later microtask: the peer may receive the
frame, and run its handler synchronously, before the sender's `outgoing` event
and write receipt. Between two sessions, the sender's `outgoing` event of a CALL
still comes before its `incoming` event for the reply, and the call settles
after the peer's `outgoing` event of that reply. A completed write has no remote
acknowledgement or business result.
A queued message is still awaiting write completion. For CALL, the correlated
response and its application status represent separate outcomes.

`onCall` and `onSend` register one handler per action and return idempotent
unsubscribe functions. `onEvent(session, name, listener)` exposes frame
direction, type and correlation ID, handler error metadata, `invalid-payload`
(message type, correlation ID and action of an incoming CALL or SEND whose
payload is invalid), `refused-frame`, `invalid-response` and `write-failure`, and a
payload-free `receive-error` when processing an incoming frame rejects. Every event has a
`sequence` and the date `at` ([RPC](../rpc.md#events)). A handler only receives valid
payloads: a `null`, array or scalar CALL payload is answered with a CALLERROR
carrying the version's payload code (`FormationViolation` for 1.6,
`ProtocolError` for 2.x), an object that the validator refuses with the code of
its failure, and a SEND is not answered. An outgoing frame
event follows local write completion. A reply write failure is a `write-failure` event
at the receiver and does not trigger a second reply. The peer's pending call
awaits a response until its deadline
([ADR 0012](0012-outbound-scheduling-of-sessions.md)).

`decodeFrame` accepts text independently of a session, preserves the original
text and reports whether it is a valid OCPP-J frame for the negotiated
version. It replaced the M0 `inspectWire` prototype in M1, and the session
decodes incoming text with it.

The memory transport selects the first JSON offer of the station that the CSMS
has too, as a `Result`, and serializes exchanges across the two endpoints. Its
`link` option takes a link of `createMemoryLink`, for one connection only: a link
that has already ended is a `disconnected` failure with its cause, and an unknown
or used one is a `TypeError`. SOAP 1.6 participates in type checking and in the
runtime guard, and has no runtime adapter.

Operations take the actions of the generated model that have a route from the
sender to its peer, in the version and on the binding of the session, with their
generated payload types. Actions exchanged with a Local Controller only, such as
the 2.x PublishFirmware, are left out, and SEND is for a 2.1 JSON station. A
session or an action that is a union is narrowed first. One guard, built on
`authorizeAction` and the registries of the offer, holds the same rules at run
time: an outgoing action it refuses is an `unsupported-action` failure and writes
nothing, a handler for one is a `TypeError`, an incoming CALL is answered with
the code of the authorization failure and an incoming SEND is not answered, before
their payload is looked at: neither gives an `invalid-payload` event. An
action that the session may receive and that has no handler is answered
`NotSupported` ([ADR 0011](0011-rpc-engine-on-decoded-messages.md)). The runtime validates the OCPP-J frame for the session's version.

The validator of the offer checks payloads at four boundaries: outgoing and incoming
requests (CALL and SEND), outgoing and incoming responses. An outgoing payload is
checked as its receiver will read it, on the decoded text of the encoded frame, so
that a getter or a later mutation cannot separate the value checked from the one
sent. An invalid outgoing request is an `invalid-payload` failure with the
`ValidationFailure`, and nothing is written. A response is checked with the action
of its pending call, and a DataTransfer response with the `vendorId` and
`messageId` of the request as it travelled: an invalid incoming one settles the call
as `invalid-response`, an invalid outgoing one is a `handler-error` and an
`InternalError` without details. Incoming messages are authorized, then validated,
then given to their handler; a CALL whose id is still being handled is refused first
(ADR 0011). When the validator throws, which a malformed schema
causes, nothing passes: the exception reaches the caller of an outgoing request, the
pending call settles as `invalid-response`, an incoming CALL is answered
`InternalError` and an incoming SEND is dropped, both with a `receive-error`. The
order of these checks and the answers to an exception are implementation policy.

## More Information

Follow-up milestones and API stabilization:

- M1 will align generated actions, payload validation and direction rules
  with the normative model. The matrix includes the OCPP 2.x Local Controller.
  The M0 `Role` type models the station and CSMS pair. Define the Local
  Controller's role, routing and action eligibility with the generated
  model before stabilizing that type. [Model and action maps][models]
- M2 owns RPC scheduling and queues, deadlines, cancellation, disconnect and
  late response handling, and processing of CALLRESULTERROR. The
  [engine](0011-rpc-engine-on-decoded-messages.md) ([#19][rpc]) sends the response that
  `decodeFrame` reports a refused frame is owed. [Scheduling][scheduling] ·
  [OCPP 2.1 messages][message-types]
- M3 will support subscriptions on endpoints before connect or listen so
  failed handshakes and transport lifecycle events are observable. Define
  session and endpoint event boundaries and transport completion semantics
  together with the WebSocket adapter. [Transport events][events]
- M2 implements this decision for 1.6J, 2.0.1J and 2.1J sessions through
  [ADR 0011](0011-rpc-engine-on-decoded-messages.md),
  [ADR 0012](0012-outbound-scheduling-of-sessions.md),
  [ADR 0013](0013-send-and-callresulterror.md),
  [ADR 0014](0014-opt-in-compatibility-profiles.md) and
  [ADR 0015](0015-handlers-and-middleware.md).
- Stabilization requires real SDK exchanges in 1.6J, 2.1J and 1.6S, npm artifact
  consumption, concurrent RPC and observability evidence. 1.6S ([#31][soap]) and
  endpoint events ([#28][events]) are still missing. The functional API and its
  signatures are not stable until those criteria are met.

[api-design]: ../specification/README.md#target-session-and-transport-contracts
[models]: https://github.com/open-ocpp-stack/ocpp-ts/issues/14
[rpc]: https://github.com/open-ocpp-stack/ocpp-ts/issues/19
[scheduling]: https://github.com/open-ocpp-stack/ocpp-ts/issues/20
[message-types]: https://github.com/open-ocpp-stack/ocpp-ts/issues/21
[events]: https://github.com/open-ocpp-stack/ocpp-ts/issues/28
[soap]: https://github.com/open-ocpp-stack/ocpp-ts/issues/31
