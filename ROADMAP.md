# Open OCPP Stack TypeScript roadmap

Build and verify the standalone SDK first. Adopt public, versioned npm
artifacts incrementally in the simulator, TCK and gateway. GitHub
[#1](https://github.com/open-ocpp-stack/ocpp-ts/issues/1) and its milestones
track delivery. The [specification](docs/specification/README.md) and
[test plan](docs/testing/test-plan.md) define the target and evidence. Phases
can overlap. The prerelease numbers below describe the original intended
progression. Consult GitHub for active work and actual releases.

| Phase                                    | Gate and baseline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Tracking                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0 · Foundation and API design           | Standalone repository, pinned provenance, functional memory prototype, external npm consumers and recorded reference-peer replay. Foundation closed. The session ADR is accepted for the M2 JSON sessions; its stabilization waits for 1.6S and endpoint events.                                                                                                                                                                                                                                                                                                       | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/1), [epic #2](https://github.com/open-ocpp-stack/ocpp-ts/issues/2)                                                                                                                                                                                                                                                                                                                    |
| M1 · Models and wire codec · 0.1.x       | Generated action/payload model, validation, versioned framing and passive inspection landed. 1.6 Security Whitepaper actions and derived 1.2/1.5 JSON landed. Closed with release [0.0.1-alpha.1](CHANGELOG.md).                                                                                                                                                                                                                                                                                                                                                       | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/2), [epic #3](https://github.com/open-ocpp-stack/ocpp-ts/issues/3), [legacy #85](https://github.com/open-ocpp-stack/ocpp-ts/issues/85), [properties #97](https://github.com/open-ocpp-stack/ocpp-ts/issues/97)                                                                                                                                                                        |
| M1.1 · Model and codec follow-ups        | The model, validation, wire codec and test follow-ups found while delivering M1 are resolved, or closed with a recorded reason. Closed. Does not gate M2 or later milestones.                                                                                                                                                                                                                                                                                                                                                                                          | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/8), [epic #126](https://github.com/open-ocpp-stack/ocpp-ts/issues/126)                                                                                                                                                                                                                                                                                                                |
| M2 · Typed RPC and sessions · 0.2.x      | Build on the memory prototype with negotiated session types, CALL ordering and bounded queues, deadlines, cancellation, handlers/middleware, 2.1 SEND and CALLRESULTERROR, deterministic controls and scoped compatibility. Evidence: the [SDK invariants](docs/specification/README.md#sdk-invariants), the [RPC guide](docs/rpc.md), ADR 0011–0015 and the [test plan](docs/testing/test-plan.md). Closed with release [0.0.1-alpha.2](CHANGELOG.md).                                                                                                                | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/3), [epic #4](https://github.com/open-ocpp-stack/ocpp-ts/issues/4)                                                                                                                                                                                                                                                                                                                    |
| M3 · WebSocket and observability · 0.3.x | Station and CSMS adapters on supported runtimes. Verify negotiation, identity/security profiles, lifecycle, resource bounds and events before handshake. SDK runs against the pinned independent peers pass BootNotification and Reset on 1.6J, 2.0.1J and 2.1J in both roles on Node.js 26.13.1, and on 1.6J in both roles on Bun 1.4.5; [`interop.yml`](.github/workflows/interop.yml) checks every cell against its committed evidence ([matrix](docs/interop/README.md#supported-runtime-and-interoperability-matrix)). Released as [0.0.1-alpha.3](CHANGELOG.md). | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/4), [epic #5](https://github.com/open-ocpp-stack/ocpp-ts/issues/5), [wire regressions #112](https://github.com/open-ocpp-stack/ocpp-ts/issues/112), [bounded writes #283](https://github.com/open-ocpp-stack/ocpp-ts/issues/283), [negotiated compression #284](https://github.com/open-ocpp-stack/ocpp-ts/issues/284)                                                                |
| M4 · SOAP and Lab · 0.4.x                | Opt-in 1.6S in both directions with callbacks, addressing, faults and safe XML/HTTP. Isolated Lab for invalid protocol messages and deterministic tests. Establish 1.2/1.5 SOAP scope and migration evidence independently. SteVe covers the separate legacy JSON qualification.                                                                                                                                                                                                                                                                                       | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/5), [epic #6](https://github.com/open-ocpp-stack/ocpp-ts/issues/6), [legacy #55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55), [legacy interop #90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90), [validator divergences #282](https://github.com/open-ocpp-stack/ocpp-ts/issues/282), [network faults #285](https://github.com/open-ocpp-stack/ocpp-ts/issues/285) |
| M5 · Consumer integrations · 0.9.x       | Run one production-relevant integration in each first consumer from a versioned artifact. Cover regressions and have a rollback path. Trace export is optional.                                                                                                                                                                                                                                                                                                                                                                                                        | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/6), [epic #7](https://github.com/open-ocpp-stack/ocpp-ts/issues/7), [trace #37](https://github.com/open-ocpp-stack/ocpp-ts/issues/37)                                                                                                                                                                                                                                                 |
| M6 · Stable release · 1.0.0              | Sign off the v1 exit criteria with evidence, licenses, release-specific software SBOM, consumer guides, SemVer and reproducible artifacts.                                                                                                                                                                                                                                                                                                                                                                                                                             | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/7), [epic #8](https://github.com/open-ocpp-stack/ocpp-ts/issues/8), [release #41](https://github.com/open-ocpp-stack/ocpp-ts/issues/41), [signed messages #54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54), [inbound rate #207](https://github.com/open-ocpp-stack/ocpp-ts/issues/207)                                                                                      |

## Consumer adoption

- **Simulator** ([#34](https://github.com/open-ocpp-stack/ocpp-ts/issues/34)).
  Start with a real exchange. Preserve golden-wire and end-to-end scenarios,
  station business state, network simulation, CLI/UI and storage. Track full
  replacement and parity separately in
  [#111](https://github.com/open-ocpp-stack/ocpp-ts/issues/111).
  Review upstream [RFC #978](https://github.com/shiv3/ocpp-cp-simulator/issues/978),
  issues #1053–#1063, #1074 and
  [PR #1066](https://github.com/shiv3/ocpp-cp-simulator/pull/1066) against the
  actual integrations before closing them. Malformed reply/silence and WS
  negotiation were checked against upstream regressions in
  [#112](https://github.com/open-ocpp-stack/ocpp-ts/issues/112)
  ([comparison](docs/ocpp-j-codec.md#upstream-simulator-regressions-112)). Preserve
  independent wire oracles and import-free fixtures where required.
- **TCK** ([#35](https://github.com/open-ocpp-stack/ocpp-ts/issues/35)).
  Adopt wire/Lab APIs for generation, injection, capture and correlation.
  Keep drivers, normative assertions, scoring and verdict evidence in the TCK.
- **Gateway** ([#36](https://github.com/open-ocpp-stack/ocpp-ts/issues/36)).
  Inspect passively and optionally validate while forwarding the received
  representation. Routing, primary/secondary policy, TLS termination,
  tenancy, quotas, buffering, storage and viewer stay with the gateway.

## V1 exit criteria

- [ ] Packed ESM artifacts work in clean Node and Bun consumers, with valid
      exports and declarations, complete notices, and proven JSON-only isolation.
- [ ] Station and CSMS exchange 1.6J, 2.0.1J and 2.1J on real WebSocket,
      including the applicable 2.1 SEND and CALLRESULTERROR behavior.
- [ ] An external peer demonstrates bidirectional 1.6S with SOAP as an
      explicit install. Simulator migration preserves previously supported
      legacy behavior before replacement. Track legacy JSON and SOAP separately.
- [ ] Lab invalid-input scenarios preserve nominal behavior and limits.
      Verify cancellation, order, reconnect, graceful close, auth/identity,
      resource pressure and observation for the supported transports.
- [ ] The three consumers demonstrate a versioned integration and regression
      coverage. The session API is stabilized with tarball and type evidence.
- [ ] Publish quickstarts, migration guidance and a version/edition/errata
      evidence matrix. Record meaningful test gaps, source attribution, release
      provenance and software supply-chain requirements.
      [Matrix #38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38) ·
      [Security #39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39) ·
      [Guides #40](https://github.com/open-ocpp-stack/ocpp-ts/issues/40) ·
      [Attribution #95](https://github.com/open-ocpp-stack/ocpp-ts/issues/95)

The test inventory is broader than the v1 gate. Prioritize requirements for
advertised behavior and record intentional deferrals. Protocol evidence does
not confer OCA certification.

## Beyond v1

Optional distributed connection-tier and clustering abstractions are a
[post-v1 study (#113)](https://github.com/open-ocpp-stack/ocpp-ts/issues/113).
It covers session ownership, fencing, connection/processing separation,
failure semantics and boundaries with complete gateway products. Other
deferred candidates include broad legacy SOAP workflows beyond adoption
needs, lower-layer network corruption tooling, full OpenTelemetry
integration, firmware or compatibility catalogs and
[action-scoped opt-in retry (#149)](https://github.com/open-ocpp-stack/ocpp-ts/issues/149). Charging logic, a PKI
service, simulator UI, TCK verdicts and gateway product policies remain
application concerns.
