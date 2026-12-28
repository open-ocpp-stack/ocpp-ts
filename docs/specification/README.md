# Open OCPP Stack TypeScript specification

This is the repository's specification for the SDK and its v1 target. It
records implemented behavior and identifies contracts still subject to design
and verification. The [roadmap](../../ROADMAP.md) owns release scope and
sequencing. The [test plan](../testing/test-plan.md) owns verification and
evidence. [Migration sources](#migration-sources) map the original material.

## Authority

Use the pinned OCA edition and errata for protocol requirements. See
[normative provenance](../normative-provenance.md) and
[reference sources](../reference-sources.md) for citation and source policy.
Accepted [architecture decisions](../decisions/README.md) govern SDK design.
ADR 0001 describes the session API, accepted for 1.6J, 2.0.1J and 2.1J sessions and not yet stable. Current exports,
implementation, and tests describe what the SDK does today. An open issue,
a target in this specification, or a draft interface records work to resolve.
When the implementation and an accepted decision diverge, record the gap
with a specific issue and evidence.

## Scope and boundaries

The SDK gives Charging Stations and Charging Station Management Systems
(CSMSs) typed protocol models, validation, codecs, sessions and transports.
Station state, charging policies, test verdicts, routing and tenancy, and
trace storage and viewing belong to applications. The SDK develops
independently and is adopted through public versioned artifacts.

The current package is `@open-ocpp-stack/ocpp-ts`. The
[package boundaries](../package-boundaries.md) define its exports and consumer
checks. Model, validation, wire and RPC stay independent of simulator code.
JSON-only installations must remain free of SOAP, XML and WSDL dependencies,
including transitive dependencies and type imports. SOAP and the laboratory
are opt-in boundaries. The façade and telemetry contracts are logical
boundaries. New packages require a consumer or dependency-isolation need.
Bun and Vite+ serve development and CI. Node and Bun consumption is tested
from npm archives, with browser portability targeted for transport-independent
surfaces.

## SDK invariants

Four properties hold on every path of a session, in 1.6J, 2.0.1J and 2.1J.
Each yields only to the opt-in named here, and each has a block of
[`invariants.test.ts`](../../packages/sdk/test/invariants.test.ts), named after
it, that sweeps its paths and editions.

| Invariant              | Statement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | What alone relaxes it                                                                                                                                                             | Source                                                                                                                                                                                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Strict by default      | Without an option, a payload that the validator of the offer refuses is refused on every path: `call` and `submit`, `send` (2.1), a CALL or SEND received before its handler, a CALLRESULT received, and the response of a handler or a middleware. Nothing is written for an outgoing one.                                                                                                                                                                                                                                                                                                                                                                | `compatibility` with `mode: "apply"` and profiles, on `defineOffer` or for one connection of `connectMemory`. `audit` reports what the rules would do and still refuses.          | Implementation policy. [OCPP 2.0.1 Edition 4, Part 4 §4.1.2 and 2.1 Edition 2, Part 4 §4.1.2](../normative-provenance.md) give the Charging Station and the CSMS "the right to reject" messages that do not conform to the JSON schemas: a permission, with no MUST or SHALL. Neither the OCPP-J 1.6 text nor its errata sheet has such a clause. |
| Integrity by design    | No compatibility rule may change signed data or what holds it: a rule at, above or below a path of the inventory (`signature` and `signingCertificate` of a firmware, `signedMeterValue`, the 1.6 SampledValue `value` and `format`, the 2.1 `signatureId` and `priceScheduleSignature`) is refused when its profile is defined. When a message is received, a rename whose moved value holds, at any depth, a property whose name has `signature`, `signed` or `signing` is rejected (`signed-data`): what the schemas leave open, such as `customData`, is guarded by these names only. What a rule does elsewhere leaves the signed fields as received. | Nothing.                                                                                                                                                                          | Implementation policy: no clause speaks of compatibility rules.                                                                                                                                                                                                                                                                                   |
| Compatibility per peer | The policy of a connection is its own: the override given to `connectMemory` for one connection, or else that of the offer. No connection of an endpoint sees the profiles or the mode of another.                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Nothing: a peer cannot select a profile.                                                                                                                                          | Implementation policy.                                                                                                                                                                                                                                                                                                                            |
| Privacy by default     | No event of a session and no wire observation in `metadata` capture holds a value that the peer sent: payload values, CALLERROR and CALLRESULTERROR descriptions and details. They carry envelope metadata only (message type, id, action, error code).                                                                                                                                                                                                                                                                                                                                                                                                    | The `capture` of `defineOffer`, which gets the payloads of a compatibility event and the description and details of a CALLRESULTERROR; `capture: "raw"` of `createWireInspector`. | Implementation policy. Two exceptions stay in events: `failure.instancePath`, which names properties of the peer's payload, and the `code` of a CALLRESULTERROR received. Their redaction belongs to [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28).                                                                                 |

## Implemented on main

M3 is complete in [0.0.1-alpha.3](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.3).
M4 is complete in [0.0.1-alpha.4](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.4).
M4.5 is complete in [0.0.1-alpha.5](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.5), which also has what the
first M5 prototypes lacked.
[0.0.1-alpha.6](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.6), the first version on npm, has what the
TCK prototype and the migration audit found missing.
[0.0.1-alpha.7](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.7), the first version released through
trusted publishing, has what the simulator migration needed next.
[0.0.1-alpha.8](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.8) has what the sessions of the
simulator need to take the CALLs of the CSMS, and takes less CPU for each message.
[0.0.1-alpha.9](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.9) has what the simulator
needs to drop its own RPC and schema packages.
The [interoperability matrix](../interop/README.md#supported-runtime-and-interoperability-matrix)
links tested capabilities and runtime limitations to executable evidence.
SOAP and Lab remain planned in the [M4 handoff](../../ROADMAP.md#m4-execution-handoff).

The migration baseline is [36d7604](https://github.com/open-ocpp-stack/ocpp-ts/commit/36d7604392fc16b0dff7c25c36031c3c58e80058).

| Surface                        | Current contract and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary and generated model | Public roles are `station` and `csms` (ADR 0002). OCA action and direction metadata also represents Local Controller where specified. Runtime Local Controller routing is open. The generated model consumes pinned schemas (ADR 0003) and includes the approved 1.6 Security Whitepaper actions in the 1.6 catalog (ADR 0007).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| JSON validation                | Strict per-version payload validation uses the SDK's JSON Schema subset engine (ADR 0004). Ajv is a development oracle. Opt-in immutable registries handle custom actions, DataTransfer and CustomData (ADR 0006). See [validation](../validation.md) for strictness, `multipleOf`, diagnostic budgets, and registry behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Legacy compatibility           | The 1.2 and 1.5 JSON compatibility bindings derive from pinned WSDLs with 1.6-style framing (ADR 0008). The WSDL-derived validator decides the default verdict and named specification divergences warn. `block` rejects violations of the implemented divergence rules. See [the compatibility matrix](../legacy-ocpp-json.md) and [how to read warnings](../validation.md#specification-divergences). SOAP runtime and legacy peer evidence are open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Framing and inspection         | [`decodeFrame` and `encodeFrame`](../ocpp-j-codec.md) handle versioned frames (ADR 0005). The type family is 2/3/4 and additionally 5/6 in 2.1. The original text and decoder verdict remain available. [`createWireInspector`](../wire-inspection.md) supports passive relay inspection. The earlier `inspectWire` entry point was removed. A decoder's advised response and an endpoint's actual reply or silence are separately tested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Sessions                       | `call`, `submit`, `send`, `onCall`, `onSend` and session-level `onEvent` run over the memory transport. Session types and SDK-owned state constrain version, binding, role and permitted operations. The memory transport selects a common JSON profile. Payloads are checked with the validator of the offer, and a reply with the action of its call. The [engine](../rpc.md) answers refused frames, refuses the id of a CALL being handled, and numbers and dates its events (ADR 0011). On 2.1 it answers an invalid CALLRESULT that is the first reply to a CALL with a CALLRESULTERROR, lets the application refuse a valid one with `callResultError`, and tells of those received (ADR 0013). It sends one CALL at a time per connection and direction, bounds and times what waits, cancels, tells apart what may have reached the peer, and settles everything when its connection ends (ADR 0012), where it aborts the messages that its handlers hold (ADR 0015). M2 delivered them under ADR 0001, accepted for these sessions; [Sessions and RPC](../rpc.md) gives their rules. The WebSocket transport carries the same sessions over real connections. |
| WebSocket transport            | [`/transports/websocket`](../websocket.md) carries sessions over OCPP-J 1.6, 2.0.1 and 2.1 (ADR 0016): a station connects with `wsClient` (Node.js with `ws`) or `globalClient` (WHATWG `WebSocket`), a CSMS listens with `wsServerAdapter` (`ws`) or `bunServerAdapter` (`Bun.serve`), and the handshake selects the first subprotocol of the station that the CSMS offers too. It implements security profiles 0 to 3, reconnection with `retryBackOff`, liveness, limits and a draining shutdown. It never sends again what a lost connection had. OCPP 1.2 and 1.5 negotiate `ocpp1.2` and `ocpp1.5`, at security profile 0 only, on the project's derived binding; their [replay against SteVe](../interop/legacy-json.md) records what differs ([#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90)). On 2.0.1 and 2.1, a session drops a signed CALL, with no reply and no event: signed messages wait for [#54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54) (M6).                                                                                                                                                                             |
| Peer evidence                  | The [M0 replay](../interop/README.md) demonstrates selected 1.6J exchanges between pinned external peers. SDK runs against the pinned independent peers pass BootNotification and Reset on 1.6J, 2.0.1J and 2.1J in both roles on Node.js, and on 1.6J in both roles on Bun. The [interoperability matrix](../interop/README.md#supported-runtime-and-interoperability-matrix) gives each cell and links its evidence in [`evidence/sdk/`](../interop/evidence/sdk/), which [`interop.yml`](../../.github/workflows/interop.yml) checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Handlers of sessions get a context, may refuse a CALL with a CALLERROR of their edition, and run
under a bound, a deadline and the middleware of their endpoint (ADR 0015).
[Handlers](../rpc.md#handlers) and [middleware](../rpc.md#middleware) give the limits.

An offer can have compatibility profiles, rules that run on a payload that strict validation
refuses (ADR 0014). Strict is the default, and nothing that a peer says selects a profile.
[Compatibility](../rpc.md#compatibility) says what they do, and what stays with the product.

## Target session and transport contracts

### Nominal messaging

- Keep the functional API primary. An endpoint advertises supported profiles.
  The selected version, binding and role determine the opaque session and the
  actions available to it. Narrow a discriminated session before dispatch. See the [session API alternatives](design-proposals.md#session-api-alternatives).
  Validate untrusted inputs and JavaScript callers at runtime. Use the same
  engine for any later convenience façade.
- `call` waits for the correlated result. `submit` returns a handle to the
  same exchange and tracks the outcome. A protocol response may carry an
  application rejection. Expected failures return discriminated results.
  Invalid use of SDK-owned objects can throw as a programmer error.
- `send` applies to permitted 2.1 JSON SEND actions and roles. It creates no
  pending CALL and reports local write completion. A received CALLRESULTERROR is
  correlated with a bounded history of the results given, and an invalid result is
  answered at most once for a CALL and a connection
  ([ADR 0013](../decisions/0013-send-and-callresulterror.md)). Keep framing, payload
  validation, action authorization and session behavior separately testable.
- Preserve binding-specific errors, including SOAP faults. Make every version,
  binding and security choice explicit. Helpers may normalize proven common
  semantics. Conversion between protocol versions or bindings belongs to an
  explicit translation layer. SOAP 2.x combinations are invalid.

### Scheduling, failure and lifecycle

- Apply the CALL scheduling rule for each pinned version and binding. Use
  [OCPP 2.0.1 Part 4 §4.1.1](https://downloads.regulations.gov/FHWA-2022-0008-0404/attachment_1.pdf)
  as the source pointer for T98 and verify the pinned edition before fixing the
  policy. Keep each direction independent so an incoming CALL can finish while
  an outgoing CALL waits. Resolve SEND ordering separately.
- Bound queued items and bytes, in-flight handlers and correlation history.
  Specify ID uniqueness by edition and errata. A late reply or duplicate
  must never settle another exchange across sessions or reconnects.
- Define queue, write, response and total deadlines, cancellation before and
  after transmission, and cleanup. When remote execution remains indeterminate,
  surface the unknown outcome. Retry and replay require an explicit policy
  with application knowledge of idempotence or compensation.
- Distinguish endpoint, transport connection and negotiated session identity.
  Specify simultaneous connect/listen/close, negotiation failure, abort,
  reconnect and shutdown. Voluntary close ends reconnect attempts. Provide
  bounded drain and force-close behavior with pending outcomes and resource
  cleanup. Keep transport readiness separate from OCPP boot acceptance.
- Make clocks, schedulers and ID sources injectable for deterministic tests.
  Use monotonic time for durations and wall-clock timestamps for records.

### Extensions, security and operational limits

- Keep versioned registries and compatibility policies scoped to the
  application-authorized endpoint or peer. See the proposed
  [vendor codec API](design-proposals.md#vendor-extension-codecs) and the
  [compatibility profiles](../rpc.md#compatibility) of an offer (ADR 0014).
- Enforce supported security profiles per binding and version. Validate the
  TLS chain, hostname and peer identity, including CSMS identity and tenant
  checks, through transport and host policy. Support injected secret and
  certificate providers, controlled rotation and revocation where configured.
  Keep credentials out of diagnostics. Treat unauthenticated profile 0 as a
  test setup. The proposed WS policy uses profile 1 only on confined
  networks, TLS with Basic for profile 2, and mutual TLS for profile 3.
  Confirm edition-specific requirements and reverse-proxy trust before
  advertising support. SOAP has its own HTTP/TLS policy. Compatibility
  and middleware preserve authentication, TLS,
  signatures and resource limits.
- Set limits for connections, handshakes, frame size and depth, decompression,
  XML parsing, handler concurrency and observation buffers. Surface structured
  pressure or refusal outcomes. SOAP requires bounded, safe XML handling,
  correct namespaces and WS-Addressing, bidirectional callbacks, HTTP/TLS and
  SOAP fault mapping.

### Observability and laboratory

- Support subscriptions on the endpoint before connection or listen to observe
  rejected handshakes. Emit typed events with local ordering, timestamps and
  available connection/session/message correlation. Keep queue admission, local
  write, remote response and application acceptance distinct. An event before
  negotiation carries only known metadata. Cover transport, session,
  message, RPC, security and compatibility events. A local sequence
  provides ordering within its source.
- Observers are passive and have idempotent teardown. Bound buffered consumers,
  report drops and isolate slow or failing sinks. A typed middleware pipeline
  may participate in processing with explicit order and deadlines. Capture
  metadata by default and require bounded, redacted opt-in raw capture. Leave
  OpenTelemetry and Open OCPP Trace exporters to adapters. Synchronous
  callbacks run on the host event loop, so expensive work belongs in a
  bounded asynchronous sink. Track overhead with and without listeners.
- Preserve observable wire data for passive relay. Distinguish available raw
  bytes, transport-delivered messages, OCPP text, decoded frames and validated
  payloads. An observer reports only layers its transport exposes.
- A separate laboratory may exercise unchecked payloads, raw OCPP text, raw
  SOAP requests and replies, and deterministic fault injection with isolated
  correlation and resource limits. A valid WebSocket TEXT message carrying
  malformed OCPP differs from invalid network framing. Lower-layer network
  tests need a separate adapter and controlled environment. Nominal endpoints
  retain their normal validation and resource protections. See the
  [transport, telemetry and Lab design follow-ups](design-proposals.md#transport-telemetry-and-lab-follow-ups).

### Evidence required for claims

Record version, edition, errata, binding, role, action, feature/profile,
requirement and test or replay, including known limitations. See the
[proposed conformance matrix](conformance-matrix.md) for its data model and
status definitions. Keep normative
inventory, generated model, codec, runtime behavior, peer exchange, PICS/OCTT
results and formal certification distinguishable. Validate npm exports,
declarations and clean consumers. Before stabilizing the session API, exercise
both roles in 1.6J, 2.1J and 1.6S from tarballs, including scheduling,
observability, cancellation, reconnect and shutdown.

## Decisions still open

| Decision                                                                                       | Resolution evidence and tracking                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stabilize ADR 0001; decide Local Controller handling                                           | ADR 0001 is accepted for 1.6J, 2.0.1J and 2.1J sessions, which M2 implements through [ADR 0011](../decisions/0011-rpc-engine-on-decoded-messages.md) to [ADR 0015](../decisions/0015-handlers-and-middleware.md), the `submit` handle and deadlines included ([ADR 0012](../decisions/0012-outbound-scheduling-of-sessions.md)). Endpoint events were delivered by [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28) in M3 ([guide](../rpc.md#endpoint-events)). Stabilization still requires 1.6S evidence ([#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31)); the historical ADR status is not a claim that endpoint events remain unimplemented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Verify the reply rules of M2 against peers and over reconnection                               | [ADR 0012](../decisions/0012-outbound-scheduling-of-sessions.md) decides scheduling, message ID scope, saturation and unknown outcome, and offers no retry. [ADR 0013](../decisions/0013-send-and-callresulterror.md) decides SEND, malformed replies and CALLRESULTERROR. SDK runs against independent peers are recorded in the [interoperability matrix](../interop/README.md#supported-runtime-and-interoperability-matrix), with their [evidence](../interop/evidence/sdk/); the peers of ocpp-interop v0.10.1 support neither 2.1 SEND nor CALLRESULTERROR, so those cells are `unsupported-by-peer`, and capable peers stay with [#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38) (T76). [#112](https://github.com/open-ocpp-stack/ocpp-ts/issues/112) compared the wire regressions of upstream simulators ([comparison](../ocpp-j-codec.md#upstream-simulator-regressions-112)). Reconnection, delivered by [#27](https://github.com/open-ocpp-stack/ocpp-ts/issues/27), runs on 1.6J from the SDK station against the ocpp-go CSMS under [Node](../interop/evidence/sdk/16-S-go-16-reconnect.json) and [Bun](../interop/evidence/sdk/16-S-go-16-reconnect-bun.json). |
| Set resource and event policies                                                                | Handlers and middleware are set by [ADR 0015](../decisions/0015-handlers-and-middleware.md), and compatibility profiles by [ADR 0014](../decisions/0014-opt-in-compatibility-profiles.md). M3 delivered close/reconnect in [#27](https://github.com/open-ocpp-stack/ocpp-ts/issues/27) and bounded event streams with drop reporting in [#28](https://github.com/open-ocpp-stack/ocpp-ts/issues/28) ([guide](../rpc.md#event-streams)). Load, memory and observer-loss measurements remain with [#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39); tenant policy remains outside the nominal SDK.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Qualify security profiles, certificate identity/rotation, SOAP dialects and Lab API boundaries | M3 delivered the security profiles of [#26](https://github.com/open-ocpp-stack/ocpp-ts/issues/26), within the [runtime limits](../websocket.md#runtimes). External profile qualification remains with [#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38). Callback and fault scenarios, legacy 1.2/1.5 SOAP and simulator parity need their own evidence. [#30](https://github.com/open-ocpp-stack/ocpp-ts/issues/30), [#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31), [#32](https://github.com/open-ocpp-stack/ocpp-ts/issues/32), [#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Decide adapter coverage and release attribution                                                | SDK runs against external peers are recorded in the [interoperability matrix](../interop/README.md#supported-runtime-and-interoperability-matrix), with their [evidence](../interop/evidence/sdk/). Extend them and resolve distribution questions per artifact. [#37](https://github.com/open-ocpp-stack/ocpp-ts/issues/37), [#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38), [#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90), [#95](https://github.com/open-ocpp-stack/ocpp-ts/issues/95).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Migration sources

The specification began as six Notion pages, named below without a link. Their technical content is
maintained here and in the linked repository documents. The independent SDK
decision supersedes the initial simulator-extraction or full-fork sequence.
Portfolio planning and organization-wide discussions stay with their source.
The [section-by-section migration audit](migration-audit.md) records how the
technical material was consolidated, superseded, tracked or excluded.

| Notion source                              | Repository destination                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Open OCPP Stack project brief              | This specification, the [roadmap](../../ROADMAP.md) and [package boundaries](../package-boundaries.md).     |
| Architecture proposals                     | This specification, [ADRs](../decisions/README.md) and the feature references above.                        |
| Test inventory                             | [T01–T110 test plan](../testing/test-plan.md).                                                              |
| V1 roadmap                                 | [Roadmap](../../ROADMAP.md).                                                                                |
| ocpp-interop study                         | [Interop replay](../interop/README.md) and [research follow-ups](../research/interop-and-catalog.md).       |
| External references and provenance catalog | [Reference sources](../reference-sources.md) and [research follow-ups](../research/interop-and-catalog.md). |
