# Open OCPP Stack TypeScript roadmap

Build and verify the standalone SDK first. Adopt public, versioned npm
artifacts incrementally in the simulator, TCK and gateway. GitHub
[#1](https://github.com/open-ocpp-stack/ocpp-ts/issues/1) and its milestones
track delivery. The [specification](docs/specification/README.md) and
[test plan](docs/testing/test-plan.md) define the target and evidence. Phases
can overlap. The prerelease numbers below describe the original intended
progression. Consult GitHub for active work and actual releases.

| Phase                                    | Gate and baseline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Tracking                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0 · Foundation and API design           | Standalone repository, pinned provenance, functional memory prototype, external npm consumers and recorded reference-peer replay. Foundation closed. The session ADR is accepted for the M2 JSON sessions; endpoint events were delivered in M3, and stabilization still requires 1.6S evidence.                                                                                                                                                                                                                                                                                                                                                                                                          | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/1), [epic #2](https://github.com/open-ocpp-stack/ocpp-ts/issues/2)                                                                                                                                                                                                                                                                                                                    |
| M1 · Models and wire codec · 0.1.x       | Generated action/payload model, validation, versioned framing and passive inspection landed. 1.6 Security Whitepaper actions and derived 1.2/1.5 JSON landed. Closed with release [0.0.1-alpha.1](CHANGELOG.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/2), [epic #3](https://github.com/open-ocpp-stack/ocpp-ts/issues/3), [legacy #85](https://github.com/open-ocpp-stack/ocpp-ts/issues/85), [properties #97](https://github.com/open-ocpp-stack/ocpp-ts/issues/97)                                                                                                                                                                        |
| M1.1 · Model and codec follow-ups        | The model, validation, wire codec and test follow-ups found while delivering M1 are resolved, or closed with a recorded reason. Closed. Does not gate M2 or later milestones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/8), [epic #126](https://github.com/open-ocpp-stack/ocpp-ts/issues/126)                                                                                                                                                                                                                                                                                                                |
| M2 · Typed RPC and sessions · 0.2.x      | Build on the memory prototype with negotiated session types, CALL ordering and bounded queues, deadlines, cancellation, handlers/middleware, 2.1 SEND and CALLRESULTERROR, deterministic controls and scoped compatibility. Evidence: the [SDK invariants](docs/specification/README.md#sdk-invariants), the [RPC guide](docs/rpc.md), ADR 0011–0015 and the [test plan](docs/testing/test-plan.md). Closed with release [0.0.1-alpha.2](CHANGELOG.md).                                                                                                                                                                                                                                                   | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/3), [epic #4](https://github.com/open-ocpp-stack/ocpp-ts/issues/4)                                                                                                                                                                                                                                                                                                                    |
| M3 · WebSocket and observability · 0.3.x | Station and CSMS adapters on supported runtimes, with negotiation, identity/security profiles, lifecycle, resource bounds and events before handshake. SDK runs against the pinned independent peers pass BootNotification and Reset on 1.6J, 2.0.1J and 2.1J in both roles on Node.js 26.13.1, and on 1.6J in both roles on Bun 1.4.5; [`interop.yml`](.github/workflows/interop.yml) checks every cell against its committed evidence ([matrix](docs/interop/README.md#supported-runtime-and-interoperability-matrix)). Closed with the GitHub prerelease [0.0.1-alpha.3](https://github.com/open-ocpp-stack/ocpp-ts/releases/tag/v0.0.1-alpha.3).                                                      | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/4), [epic #5](https://github.com/open-ocpp-stack/ocpp-ts/issues/5), [wire regressions #112](https://github.com/open-ocpp-stack/ocpp-ts/issues/112), [bounded writes #283](https://github.com/open-ocpp-stack/ocpp-ts/issues/283), [negotiated compression #284](https://github.com/open-ocpp-stack/ocpp-ts/issues/284)                                                                |
| M4 · SOAP and Lab · 0.4.x                | Opt-in 1.6S in both directions with callbacks, addressing, faults and safe XML/HTTP. Isolated Lab for invalid protocol messages and deterministic tests. Establish 1.2/1.5 SOAP scope and migration evidence independently. SteVe covers the separate legacy JSON qualification. Its issues are closed. Its prerelease is [0.0.1-alpha.4](CHANGELOG.md), on GitHub only: a publication on npm waits for CI on the released commit.                                                                                                                                                                                                                                                                        | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/5), [epic #6](https://github.com/open-ocpp-stack/ocpp-ts/issues/6), [legacy #55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55), [legacy interop #90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90), [validator divergences #282](https://github.com/open-ocpp-stack/ocpp-ts/issues/282), [network faults #285](https://github.com/open-ocpp-stack/ocpp-ts/issues/285) |
| M4.5 · TypeScript API quality gate       | An audit of the public types, their use, the generated models, the extensions, the published packages and the checks, with one decision per observation. It gates the consumer adoption of M5 and leaves the publication conditions of M4 as they are. Its changes ship in [0.0.1-alpha.5](CHANGELOG.md). [Audit and decisions](docs/research/typescript-api-audit.md).                                                                                                                                                                                                                                                                                                                                   | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/10), [epic #399](https://github.com/open-ocpp-stack/ocpp-ts/issues/399), [vendor codecs #147](https://github.com/open-ocpp-stack/ocpp-ts/issues/147) (after v1)                                                                                                                                                                                                                       |
| M5 · Consumer integrations · 0.9.x       | Run one production-relevant integration in each first consumer from a versioned artifact. Cover regressions and have a rollback path. Trace export is optional. What the first prototypes, in the simulator and the gateway, lacked ships in [0.0.1-alpha.5](CHANGELOG.md), what the TCK prototype and the migration audit found in [0.0.1-alpha.6](CHANGELOG.md), the simulator's proof that a frame never left, the schema value of each diagnostic and validation without formats in [0.0.1-alpha.7](CHANGELOG.md), what its sessions need to take the CALLs of the CSMS in [0.0.1-alpha.8](CHANGELOG.md), and what it needs to drop its own RPC and schema packages in [0.0.1-alpha.9](CHANGELOG.md). | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/6), [epic #7](https://github.com/open-ocpp-stack/ocpp-ts/issues/7), [trace #37](https://github.com/open-ocpp-stack/ocpp-ts/issues/37)                                                                                                                                                                                                                                                 |
| M6 · Stable release · 1.0.0              | Sign off the v1 exit criteria with evidence, licenses, release-specific software SBOM, consumer guides, SemVer and reproducible artifacts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | [Milestone](https://github.com/open-ocpp-stack/ocpp-ts/milestone/7), [epic #8](https://github.com/open-ocpp-stack/ocpp-ts/issues/8), [release #41](https://github.com/open-ocpp-stack/ocpp-ts/issues/41), [signed messages #54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54), [inbound rate #207](https://github.com/open-ocpp-stack/ocpp-ts/issues/207)                                                                                      |

## M3 closure baseline

M3 and [epic #5](https://github.com/open-ocpp-stack/ocpp-ts/issues/5) are
closed, with all 30 direct sub-issues completed and no open milestone issue.
[PR #318](https://github.com/open-ocpp-stack/ocpp-ts/pull/318) released
`0.0.1-alpha.3` at `06f456f03dbd590b0c662d2e4e5564fe116ba518`.
Release verification is recorded by [CI](https://github.com/open-ocpp-stack/ocpp-ts/actions/runs/48254036826),
[Security](https://github.com/open-ocpp-stack/ocpp-ts/actions/runs/48254036860),
[SDK interop](https://github.com/open-ocpp-stack/ocpp-ts/actions/runs/48254036934)
and [Deep verification](https://github.com/open-ocpp-stack/ocpp-ts/actions/runs/48285463533)
on that commit. The package remains private: this is a GitHub tag and prerelease,
without an npm publication or release asset. The stable npm release remains
with [#41](https://github.com/open-ocpp-stack/ocpp-ts/issues/41); later
`0.0.1-alpha.N` prereleases go to npm under the `next` dist-tag, the SOAP package
included, once the owner enables it
([#338](https://github.com/open-ocpp-stack/ocpp-ts/issues/338)). The owner does so when
the library has every function that the simulator, the TCK and the gateway need to
migrate to it (decided on 2026-12-26).

The [runtime and interoperability matrix](docs/interop/README.md#supported-runtime-and-interoperability-matrix)
and [normalized evidence](docs/interop/evidence/sdk/summary.json) record 21
cells: 10 pass, 1 known upstream defect and 10 unsupported by peer. Unsupported
cells are not successful interoperability. External cells use security profile
0 without compression; broader qualification and production limits remain open.
No OCA certification is claimed.

Accepted follow-ups keep their existing milestones:

| Milestone | Remaining scope and tracking                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M4        | Legacy JSON WebSocket interoperability [#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90); lower-layer network fault adapter [#285](https://github.com/open-ocpp-stack/ocpp-ts/issues/285).                                                                                                                                                                                                                                                                                                            |
| M6        | External and normative qualification [#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38); load, memory, huge payloads and observability benchmarks [#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39); signed CALLs [#54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54); OCA confirmation of the 2.1 unreadable-ID interpretation [#165](https://github.com/open-ocpp-stack/ocpp-ts/issues/165); compression parameters [#294](https://github.com/open-ocpp-stack/ocpp-ts/issues/294). |
| Post-v1   | Per-connection TLS trust and runtime capabilities [#258](https://github.com/open-ocpp-stack/ocpp-ts/issues/258); certificate revocation and tenant policy [#300](https://github.com/open-ocpp-stack/ocpp-ts/issues/300).                                                                                                                                                                                                                                                                                        |

## M4 execution handoff

M4 starts from the released M3 APIs. This is the execution order for
[epic #6](https://github.com/open-ocpp-stack/ocpp-ts/issues/6), not a claim that
SOAP or Lab APIs already exist. Keep model and RPC independent of SOAP/XML,
and retain `Result` values for expected failures. Cite the pinned OCA edition,
section and errata for each protocol decision.

### First five issues

Start the first four preparation streams independently; #31 consumes #30's
agreed codec and addressing contract.

| Order | Issue                                                                           | First deliverable and dependency                                                                                                                                                                                                                          |
| ----- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | [#30](https://github.com/open-ocpp-stack/ocpp-ts/issues/30), SOAP codecs        | Agree the optional package boundary and XML dependencies; audit pinned 1.6 WSDL/XSD provenance. Add envelope, operation, WS-Addressing correlation and Fault fixtures before the codec. Keep a dialect extension point for #55.                           |
| 2     | [#32](https://github.com/open-ocpp-stack/ocpp-ts/issues/32), raw Lab            | Define isolated raw WebSocket text and HTTP body paths, capture, matching and no-response strategies. Valid transport framing remains mandatory. This does not depend on #30's nominal encoder.                                                           |
| 3     | [#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90), legacy JSON peers  | Pin SteVe and its database; audit the already-derived schemas and memory sessions. Add the still-missing `ocpp1.2`/`ocpp1.5` transport negotiation and replay both directions, including 1.5 MeterValues. Record differences before applying corrections. |
| 4     | [#282](https://github.com/open-ocpp-stack/ocpp-ts/issues/282), divergence types | Add a failing negative type test for a version union mixing editions with and without divergences; narrow the public option and document its breaking type impact. Independent of SOAP.                                                                   |
| 5     | [#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31), SOAP transport     | After #30, implement both HTTP roles, callback advertisement, authentication/TLS, deadlines, cancellation and session lifecycle. Pin an independent SOAP peer and verify callbacks, Faults and HTTP failures from clean consumers.                        |

### Critical path and parallel work

- **SOAP:** #30 -> #31 -> binding-aware validation and payload types of SOAP
  sessions ([#348](https://github.com/open-ocpp-stack/ocpp-ts/issues/348), ADR 0020) ->
  independent bidirectional 1.6S and callback evidence
  (owned by #31) -> legacy dialects and migration regression evidence in
  [#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55). Sources, generated
  models and JSON sessions already delivered by earlier milestones are inputs,
  not work to repeat.
- **Lab:** #32 -> [#33](https://github.com/open-ocpp-stack/ocpp-ts/issues/33).
  Reuse Clock, Scheduler and seeded IDs for scoped drop, delay, duplicate,
  reorder and rewrite scenarios. Integrate nominal SOAP failures when #31 is
  available; keep Lab correlation separate from nominal sessions.
- **Legacy compatibility:** inventory blocked corrections in
  [#174](https://github.com/open-ocpp-stack/ocpp-ts/issues/174) before exceptions
  in [#171](https://github.com/open-ocpp-stack/ocpp-ts/issues/171). Any container
  rename must preserve signed content byte-for-byte. #90 can establish strict
  peer behavior in parallel; qualification of any applied correction depends
  on #171. No implicit cross-version translation is introduced.
- **Network faults:** #285 qualifies RFC 6455/TLS faults outside nominal
  transports and the OCPP-level Lab. Reuse #33's fault model where suitable,
  but keep distinct verdicts and T36 evidence. Its existing p2 scope does not
  gate v1; do not silently move it to another milestone.

### Decisions before implementation

The owner approves the SOAP package/dependency boundary and XML parser choice,
HTTP/XML security and resource policy (including external entity handling),
callback URL trust, authentication and TLS policy, and the independent SOAP
peer and scenario matrix. Record architecture choices as MADR records with
options and normative citations. Existing ADRs remain historical evidence.

Confirm the required legacy dialect and migration scenarios against #55 before
claiming completion; a narrower scope needs an explicit owner decision. Decide
any signature-preserving compatibility exception through #174/#171. No such
exception is authorized by this handoff.

### Definition of Done

- An independent, pinned peer demonstrates 1.6S in both SDK roles, including a
  CSMS callback, correlated SOAP Fault, HTTP failure and bounded timeout.
- WSDL/XSD provenance and generated outputs reproduce from verified source
  digests. Source archives and WSDLs remain outside the repository and package.
- Tests cover HTTP/XML security refusals, cancellation, lifecycle, correlation
  and bounded resources; positive and negative type tests cover public APIs.
- Lab scenarios replay deterministically in both roles without settling or
  weakening unrelated nominal sessions. Distinguish invalid OCPP from invalid
  network framing, and link results to T01–T110 rather than claiming certification.
- Clean Node/Bun consumers verify exports, package contents and declarations.
  An untouched JSON-only consumer has no SOAP/XML/WSDL transitive dependencies
  or type imports; SOAP is installed explicitly.
- #55, #90, #171, #174 and #282 have evidence for their accepted scope. Track
  #285 separately with its existing priority. Document unqualified capabilities
  without counting them as passing exchanges.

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
