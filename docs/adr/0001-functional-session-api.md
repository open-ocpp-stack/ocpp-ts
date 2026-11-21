# ADR 0001. Functional session API

Status: proposed for the M0 prototype.

## Context

The [API design][api-design] calls for a functional API shared by tools that
initiate exchanges and tools that observe OCPP traffic. Before handshake an
`EndpointConfig` contains a role and offered profiles. After selection a
`Session<Version, Binding, Role>` represents a single immutable combination
with a private identity. Runtime operations check the identity using
SDK-owned state. `NegotiatedSession` is a discriminated union. Callers narrow
its version, binding and role before dispatching; event observers can use the
union directly.

## Decision

`call` waits for a correlated `Result`. `submit` starts the same exchange and
returns its message ID and an `outcome` promise. Both represent expected
failures as resolved union values. A normal OCPP response can carry a business
rejection and still be a successful RPC exchange. A peer CALLERROR carries
its code, description and details. Invalid session identity and invalid handler
registration throw as programmer errors.

OCPP 2.1 `send` resolves with a local write receipt containing `messageId` and
`written`. The peer may process the SEND after the receipt and it emits no
response. `onCall` and `onSend` register one handler per action and return
idempotent unsubscribe functions. `onEvent(session, name, listener)` exposes
frame direction, type and correlation ID plus handler error metadata.
`inspectWire` accepts text independently of a session, preserves the original
text and reports whether it contains a recognized base OCPP-J envelope.

The memory transport requires both peers to select the same JSON profile and
serializes exchanges across the two endpoints. SOAP 1.6 participates in
type checking and has no runtime adapter in M0. The package uses hand-authored
types for the prototype's BootNotification, Reset and NotifyPeriodicEventStream
shapes. Provenance tests check that each action has the expected sender and
message type in the pinned OCA matrix. The runtime validates the JSON envelope
shape and delegates payload interpretation to the typed API and registered
handlers.

## Open questions

- Keep message IDs independent of application operation IDs, and decide when
  an ID becomes visible if writes are queued.
- Define cancellation, deadlines, disconnect handling and scheduling before
  adding external transports. A pending prototype call waits for its handler.
- Decide how to make endpoint lifecycle events observable before negotiation
  and how to include payloads in trusted diagnostic consumers.
- Decide whether payload validation belongs at the RPC boundary or in an
  injected codec. Specify signed/extended envelopes and SOAP inspection
  alongside their respective adapters.
- Define CALLRESULTERROR processing and cover invalid JSON wire cases in the
  later runtime phases. The prototype inspector recognizes its base envelope.

[api-design]: https://app.notion.com/p/41f1c4daf27d81e1a1eae62a6944403b
