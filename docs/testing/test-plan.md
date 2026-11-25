# SDK test plan

The [original inventory](https://app.notion.com/p/41f1c4daf27d818a9c8fd301a7d962a3)
defines T01–T110. IDs remain stable. The table maps each case to evidence
on `main` at the [migration baseline](../specification/README.md#implemented-on-main),
to evidence that M1.1 added, or to its next verification task. A linked test file is executable evidence
for the stated scope. A reference fixture, peer declaration, or issue is an
input to verification. Use **E** for evidence meeting the listed scope,
**P** for partial evidence, **O** for open verification, and **R** for a
research or design path whose original prescription has changed. These
statuses describe reviewed evidence and scope. CI supplies execution results.

## Evidence and execution

The [PR workflow](../../.github/workflows/ci.yml) runs type checks, provenance,
generation, lint, unit tests, build and external tarball verification.
The [deep workflow](../../.github/workflows/deep.yml) adds checks and the
reference replay. See [AGENTS.md](../../AGENTS.md) and
[consumer checks](../package-boundaries.md#verification) for reproduction.

Run relevant type, codec, RPC, packaging and dependency checks on PRs.
The source design proposed a two-to-five-minute target for fast feedback.
Measure the workflow before setting a threshold.
Add SOAP fixtures, local wire tests and isolated laboratory checks when those
adapters exist. Use deeper runs for independent peers, fuzzing, stateful
properties, security, performance and release candidates. Keep seeds, peer
revisions and digests, role/version/binding, source editions and clauses,
environment, exact command, transcript and verdict. Distinguish a confirmed
failure, a known peer issue, a skipped case and an unrun test. Classify
divergences as SDK defects, peer behavior, deliberate compatibility or
normative ambiguity. See the [v1 exit criteria](../../ROADMAP.md#v1-exit-criteria).
The published [matrix issue #38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38)
tracks reproducible evidence and ties it to advertised behavior. See the
[proposed matrix model](../specification/conformance-matrix.md) for fields
and status definitions.

Third-party tests are design references. The linked revisions were verified
during migration. The Notion links originally named moving branches. Keep revision, path, license and
attribution with any later adaptation. See [fixture inventory](../interop/fixtures.md),
[interop notices](../interop/NOTICE.md) and
[normative provenance](../normative-provenance.md).

## T01–T30 — Core, interoperability and developer experience

T01–T15 originated as P0, T16–T27 as P1 and T28–T30 as P2.

| ID  | Scenario and acceptance criteria                                                                                                                                                                                   | Status and trace                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T01 | Accept and round-trip CALL, CALLRESULT and CALLERROR with error details. Classify empty input/arrays, invalid types and invalid IDs.                                                                               | E · [golden][golden], [refusals][refusals], [encoder][encode], [properties][properties], [projection properties][projection]. Reference: [framing spec][voltbras-framing].                                                              |
| T02 | Validate requests and responses against the selected schema, including valid and invalid Authorize cases, with actionable diagnostic codes and paths.                                                              | E · [entry points][validation], [diagnostics][diagnostics]. Reference: [validation spec][voltbras-validation].                                                                                                                          |
| T03 | Match CALLRESULT to the original CALL ID and action and validate against that action's response schema.                                                                                                            | P · [session][session] covers correlation and payload shape; [#19][i19] covers full RPC validation. Reference: [CALLRESULT test][typed].                                                                                                |
| T04 | Reject invalid role, action, version, payload, result use and SOAP on 2.x at compile time.                                                                                                                         | P · [API types][types], [payload types][session-types], [encoder payload types][wire-payloads], [extension types][extension-types]; final transport and API typing [#18][i18]. Reference: [typed-ocpp test][typed] as a starting point. |
| T05 | Exchange BootNotification, Heartbeat, Reset and GetConfiguration between station and CSMS, with concurrent connections and typed results.                                                                          | P · [prototype][api], [1.6J peer replay][interop]; live SDK matrix [#29][i29]. Reference: [integration spec][voltbras-integration] for OCPP-J.                                                                                          |
| T06 | Parse and map SOAP 1.2 actions, headers and namespaces.                                                                                                                                                            | O · [#55][i55]. Reference: [1.2 SOAP parser test][izivia12].                                                                                                                                                                            |
| T07 | Map 1.5S Authorize, BootNotification, DataTransfer and diagnostics.                                                                                                                                                | O · [#55][i55]. Reference: [1.5 SOAP parser test][izivia15].                                                                                                                                                                            |
| T08 | Validate SOAP 1.6 required elements, namespace variations, constraints and explicitly scoped tolerance. Review the reference parser’s forced-field and ignored-null cases against the pinned schema.               | O · [SOAP fixtures][fixtures], [#30][i30]. Reference: [1.6 SOAP parser test][izivia16].                                                                                                                                                 |
| T09 | Verify SOAP identity, Action, From, To, ReplyTo, MessageID, RelatesTo and mustUnderstand.                                                                                                                          | O · [SOAP fixtures][fixtures], [#30][i30]. Reference: [SOAP factory support][izivia-addressing] and [1.6 parser][izivia16].                                                                                                             |
| T10 | Fail explicitly when a SOAP callback requires a listener or an advertised URL and either is missing.                                                                                                               | O · [SOAP fixtures][fixtures], [#31][i31]. Reference: [callback settings test][izivia-callback].                                                                                                                                        |
| T11 | Exercise 1.6S station-to-CSMS BootNotification, Authorize, Heartbeat, Start/StopTransaction, StatusNotification, MeterValues and DataTransfer.                                                                     | O · [#31][i31]. Reference: [BootNotification spec][chargetime-boot] and [SOAP core suite][chargetime].                                                                                                                                  |
| T12 | Exercise 1.6S CSMS-to-station Reset, ClearCache, UnlockConnector, Get/ChangeConfiguration, ChangeAvailability and RemoteStart/Stop. Check acceptance and relevant state.                                           | O · [#31][i31]. Reference: [Reset spec][chargetime-reset] and [SOAP core suite][chargetime].                                                                                                                                            |
| T13 | Run real SDK wire exchanges in both roles against independently pinned JSON and SOAP peers, including applicable IZIVIA, Java-OCA-OCPP and SteVe cases. Cover 1.5S and 1.6S, and 1.2S if a compatible peer exists. | P · [external-peer baseline][interop]; SDK runs [#29][i29], [#31][i31], [#90][i90].                                                                                                                                                     |
| T14 | If an object façade is adopted, prove identical exchanges, errors and observations through the same engine.                                                                                                        | R · [ADR 0001][adr1] and [#18][i18].                                                                                                                                                                                                    |
| T15 | Install npm archives in clean Node and Bun projects. Run station/CSMS JSON and SOAP via public exports.                                                                                                            | P · [tarball verification][package] covers the current package and memory smoke; SOAP and real transport [#25][i25], [#31][i31]. Reference: [simulator #1063][simulator-1063].                                                          |
| T16 | Route handlers, including absent handler, exception, invalid response and async completion.                                                                                                                        | P · [prototype][api], [session frames][session]; full middleware and validation [#19][i19], [#22][i22]. Reference: [routing test][mobility] and [server-client test][mikuso].                                                           |
| T17 | Verify WS negotiation, rejected auth, keepalive, graceful close and reconnect.                                                                                                                                     | O · [#25][i25], [#26][i26], [#27][i27], [#112][i112]. Reference: [server-client test][mikuso] and [client tests][mikuso-client].                                                                                                        |
| T18 | Test competing connections for the same identity, old-socket retirement and pending-call isolation.                                                                                                                | O · [#20][i20], [#27][i27]. Reference: [integration spec][voltbras-integration].                                                                                                                                                        |
| T19 | Use memory links with simulated time, timeouts and injected failures.                                                                                                                                              | P · [memory exchanges][api] and [session frames][session]; deterministic controls [#23][i23]. Reference: [transport test][ocpptools] and [clock test][ocpptools-clock].                                                                 |
| T20 | Verify strict behavior, audit diagnostics, opt-in compatibility and preservation of raw traffic. The original tolerant/off modes need an explicit policy decision.                                                 | P · [strict validation][validation], [wire fidelity][fidelity]; [#24][i24]. Reference: [gocpp lenient schema test][gocpp] and [typed-ocpp payload cases][typed].                                                                        |
| T21 | Reproduce observed field-length boundary cases, including the reference 720/2049-character GetConfiguration values, and confirm the applicable rule or opt-in tolerance.                                           | O · [typed-ocpp reference][typed], [#24][i24]                                                                                                                                                                                           |
| T22 | Verify structured Result errors for remote CALLERROR, SOAP Fault, validation, timeout, abort and transport.                                                                                                        | P · [API][api], [session][session]; deadlines and SOAP [#20][i20], [#31][i31].                                                                                                                                                          |
| T23 | Abort before and after write, clean pending state, handle late replies and close.                                                                                                                                  | O · [#20][i20], [#27][i27]. Reference: [server-client test][mikuso].                                                                                                                                                                    |
| T24 | Check pinned 1.6, 2.0.1 and 2.1 editions, schemas, actions and error vocabularies.                                                                                                                                 | E · [provenance][provenance], [action coverage][actions], [wire codes][wire-codes]. Reference: [real schemas test][ocpptools-schemas] and [typed-ocpp cases][typed].                                                                    |
| T25 | Observe raw and decoded messages, errors and timestamps and export compatible Open OCPP Trace records.                                                                                                             | P · [wire inspection][inspection], [fidelity][fidelity]; producer [#37][i37]. Reference: [Trace JSONL round-trip][trace-round-trip].                                                                                                    |
| T26 | Verify parser and transport controls for unsafe XML features, input size, invalid identity, HTTP abuse and malformed faults.                                                                                       | P · [validation bounds][bounds], [wire refusals][refusals]; network and XML [#26][i26], [#30][i30], [#39][i39].                                                                                                                         |
| T27 | Generate and retain reproducible seeds for round-trips and malformed JSON/XML/WS inputs.                                                                                                                           | O · [#97][i97], [#39][i39]. Reference: [ocpp-kit property tests][ocppkit] and [fuzz regressions][ocppkit-fuzz].                                                                                                                         |
| T28 | If a buffered async iterator is exposed, verify slow readers, cancellation, close and memory bounds.                                                                                                               | O · [#28][i28]                                                                                                                                                                                                                          |
| T29 | Verify public ESM types and exports on Node/Bun, browser/bundler model and codec, NodeNext and tree shaking.                                                                                                       | P · [tarball checks][package]; browser and tree-shaking claims need evidence.                                                                                                                                                           |
| T30 | Keep unknown or vendor messages explicit and observable in the Lab while nominal validation remains active.                                                                                                        | P · [extension registries][extensions], [wire fidelity][fidelity]; Lab [#32][i32].                                                                                                                                                      |

## T31–T49 — Laboratory and package isolation

T31–T35 are P0 laboratory cases. T36–T38 are P1. T39–T49 are package and
tooling gates where applicable.

| ID  | Scenario and acceptance criteria                                                                                                                                           | Status and trace                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| T31 | Send an invalid OCPP payload within a valid CALL envelope from an explicitly isolated Lab context. Confirm nominal validation remains active.                              | O · [expert calls][expert], [#32][i32]                                                                                    |
| T32 | Deliver malformed OCPP messages over valid WS TEXT. Cover invalid JSON, type or ID and duplicate replies in controlled peers.                                              | O · [raw-frame references][fixtures], [#32][i32], [#112][i112]. Reference: [RawFrameSender][raw-sender].                  |
| T33 | Preserve received text before parsing and expose diagnostics. Invalid input must produce no typed application message.                                                     | P · [wire fidelity][fidelity], [session frames][session]; actual endpoint behavior [#112][i112].                          |
| T34 | Use controlled peers to return invalid replies or SOAP faults and deliver wrong-role requests. Confirm business callbacks are isolated from rejected input.                | P · [session tests][session], [authorization][authorization]; Lab and SOAP [#31][i31], [#32][i32].                        |
| T35 | Exercise raw SOAP requests and responses, envelope and WS-Addressing diagnostics, namespaces, HTTP status/headers and raw response preservation.                           | O · [#30][i30], [#32][i32]. Reference: [SOAP client test][izivia-http-client] and [SOAP server test][izivia-http-server]. |
| T36 | Separate invalid OCPP in valid WS TEXT from RFC 6455 framing faults. Qualify lower-layer test adapters independently.                                                      | O · [#32][i32], [#33][i33]                                                                                                |
| T37 | Inject deterministic drop, delay, duplicate and reorder behavior per test connection. Preserve other peers and nominal behavior.                                           | O · [#33][i33]. Reference: [memory transport test][ocpptools].                                                            |
| T38 | Verify explicit Lab entry, isolated network, bounded resources, safe redaction, late response handling and close.                                                          | O · [#32][i32], [#33][i33], [#39][i39]                                                                                    |
| T39 | Install JSON-only npm archives in a clean project and inspect the resolved dependency tree for SOAP, XML and WSDL.                                                         | E · [tarball and package boundary checks][package] for the current SDK; rerun when adapters are added.                    |
| T40 | Compile clean NodeNext and bundler consumers, run station/CSMS, and inspect the JSON-only bundle and type dependencies.                                                    | P · [consumer checks][package]; production WS and bundle checks remain.                                                   |
| T41 | Add SOAP explicitly in a second consumer, exercise both roles with shared handlers, and rerun untouched JSON-only use.                                                     | O · [#31][i31]                                                                                                            |
| T42 | Enforce manifest and import boundaries, including transitive, optional and peer dependency paths, for JSON, SOAP and Lab.                                                  | P · [boundary script][boundaries], [package checks][package]; add adapter checks when available.                          |
| T43 | Verify real archives in isolated clean consumers under pinned runtimes and strict dependency resolution without workspace hoisting.                                        | E · [clean consumers][package], [CI][ci]                                                                                  |
| T44 | Use a pinned lockfile, frozen isolated Bun install and undeclared import/dependency checks.                                                                                | E · [CI][ci], [boundary checker][boundaries]                                                                              |
| T45 | Run publint, Are the Types Wrong?, and NodeNext/bundler declarations and exports checks against the npm archive.                                                           | E · [package verifier][verify-package]                                                                                    |
| T46 | Compile positive and negative examples for inferred actions, roles, bindings, handlers and Result. Guard against overly broad types or accidental any.                     | P · [API types][types], [session payload types][session-types]; final contracts [#18][i18], [#22][i22].                   |
| T47 | Run real station and CSMS package examples outside the workspace on Node and Bun. Check model and codec in an independent browser or bundler.                              | P · [tarball checks][package], [sample tests][samples]; live and browser scenarios remain.                                |
| T48 | Verify clean npm builds, archive allowlist and metadata, bundle size and side effects, and dependency isolation for JSON-only and opt-in SOAP. The current build uses tsc. | P · [package checks][package]; two-bundle comparison awaits the SOAP path.                                                |
| T49 | Reproduce release versions and clean dry runs with Changesets, approved publishing and trusted OIDC where supported.                                                       | P · [contribution guide][contributing], [#41][i41], [#95][i95].                                                           |

## T50–T76 — Quality, protocol extensions and external peers

T50–T61 supplement the packaging gates. T62–T75 are P0 targets. T76 follows
the reference harness evaluation as P1.

| ID  | Scenario and acceptance criteria                                                                                                                                                             | Status and trace                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T50 | Pin provenance, editions and errata. Regenerate deterministically from JSON Schema or legacy WSDL/XSD, check drift in types and validators, and keep the SOAP pipeline independent.          | P · [generation][generate], [provenance][provenance]; SOAP generation remains.                                                                                              |
| T51 | Evaluate Ajv standalone through differential and performance evidence and verify a dependency-light JSON runtime.                                                                            | R · [ADR 0004][adr4] retains the in-house engine; [differential tests][differential] and [benchmark][benchmark] implement the evaluation.                                   |
| T52 | Generate stateful encode/decode and RPC sequences across correlation, timeout, abort, late/duplicate replies, reuse, reconnect and cleanup. Retain seeds.                                    | O · [#97][i97], [#20][i20], [#23][i23]                                                                                                                                      |
| T53 | Compare common fixtures and wire exchanges with at least two independent peers where available. Attribute divergences by version, binding and cause.                                         | P · [reference replay][interop] uses two external peers in one pair; SDK/JSON/SOAP comparisons [#29][i29], [#31][i31].                                                      |
| T54 | Evaluate targeted mutation tests (Stryker is a candidate) for framing, validation, roles, correlation, deadlines and WS-Addressing. Review surviving mutants.                                | O · Strategy to confirm with [#39][i39] and [#97][i97].                                                                                                                     |
| T55 | Copy a quickstart into a clean project. Compile and run typed BootNotification with injected transport and clear Result. Evaluate time to first success against the five-minute target.      | P · [doc samples][samples] and [tarball checks][package]; real WS quickstart [#40][i40].                                                                                    |
| T56 | Assess completion latency, inference and errors in representative consumers, detect changes to exported types, and document breaking migrations.                                             | P · [type contracts][types], [exports checks][package]; editor measurements and stabilization [#40][i40].                                                                   |
| T57 | Verify actionable version/role/action/ID/binding/schema diagnostics and secret-safe failures across JSON and SOAP.                                                                           | P · [diagnostics][diagnostics], [inspection privacy][inspection]; transport redaction [#28][i28], [#39][i39].                                                               |
| T58 | Check declared public exports and detect unused dependencies and files with Knip. Retain consumer isolation tests.                                                                           | E · [Knip config][knip], [CI][ci], [package checks][package]                                                                                                                |
| T59 | Keep contributor commands, source regeneration and API examples synchronized with exports. Evaluate TypeDoc and VitePress for published guides.                                              | P · [AGENTS][agents], [doc samples][samples], [#40][i40].                                                                                                                   |
| T60 | Verify dependency update automation, SAST, vulnerability and workflow checks, license review and hostile-input assessment.                                                                   | P · [Dependabot][dependabot]; [#94][i94], [#95][i95], [#39][i39]. The source's Renovate suggestion was optional.                                                            |
| T61 | Establish reproducible parser and validation baselines plus RPC throughput, latency, memory per connection and saturation metrics.                                                           | P · [schema benchmark][benchmark]; RPC and pressure [#20][i20], [#29][i29], [#39][i39].                                                                                     |
| T62 | Verify frames 2/3/4 on 1.6J and 2.0.1J and frames 2/3/4/5/6 on 2.1J. Verify version-appropriate endpoint handling and connection behavior.                                                   | P · [codec refusals][refusals], [wire codes][wire-codes]; endpoint behavior [#112][i112].                                                                                   |
| T63 | Check SEND role/action/version, local receipt, absence of a pending CALL and SEND during a CALL, including NotifyPeriodicEventStream.                                                        | P · [prototype][api], [API types][types]; scheduling and peer verification [#20][i20], [#21][i21].                                                                          |
| T64 | Correlate received CALLRESULTERROR with the emitted response. Observe it without a reply loop and verify whether invalid 2.1 CALLRESULTs trigger type 5. Exclude type 5 from older versions. | P · [codec][golden], [refusals][refusals]; session behavior [#21][i21].                                                                                                     |
| T65 | Verify late and duplicate responses, ID reuse across sessions, bounded response history, abort/close and SEND independence across bindings.                                                  | O · [#20][i20], [#21][i21], [#27][i27]                                                                                                                                      |
| T66 | Test typed DataTransfer codecs with multiple vendors, request/response validation, unknown-vendor policy and binding-specific data representations.                                          | P · [registries][extensions], [extension types][extension-types], which refuse a registry when the version is known to be exactly 1.2; opt-in 1.6 JSON decoding [#56][i56]. |
| T67 | Test 2.x CustomData by version/location and Device Model by variable. Keep standard fields and explicit proprietary actions.                                                                 | P · [registries][extensions], [extension types][extension-types]; Device Model policy open.                                                                                 |
| T68 | Reject invalid data in strict mode. Audit without mutation. Apply only eligible opted-in compatibility rules and retain raw, normalized and rule metadata.                                   | P · [strict validation][validation], [divergence tests][divergences]; vendor policy [#24][i24].                                                                             |
| T69 | Prove compatibility cannot weaken TLS, certificates, auth, signatures, size/memory or XML safety. Unauthenticated BootNotification data cannot enable a rule.                                | O · [#24][i24], [#26][i26], [#39][i39], [#54][i54]                                                                                                                          |
| T70 | Link version, edition/errata, binding, role, feature, action, clause and test evidence. Document implementation limits for each claim.                                                       | P · [provenance][provenance], [legacy matrix tests][legacy]; published matrix [#38][i38], profiles [#106][i106].                                                            |
| T71 | Reference available PICS/OCTT cases, check edition/action coverage including SEND, and distinguish model, RPC, business behavior, interop and certification.                                 | P · [model and actions][actions], [OCA provenance][provenance]; [#38][i38].                                                                                                 |
| T72 | Verify profile 1 on confined networks, profile 2 with TLS and Basic, profile 3 with mutual TLS and production 2.x policy per edition. Reserve profile 0 for fixtures.                        | O · [#26][i26], [#29][i29]                                                                                                                                                  |
| T73 | Verify trust chains, SAN, absence/expiry/revocation as configured, URL/certificate identity and CSMS tenant policy.                                                                          | O · [#26][i26], [#29][i29]                                                                                                                                                  |
| T74 | Verify injected credentials, rotation, CA changes, CSR/actions, refusal events, reverse proxy and compression. Keep host adapters out of portable core.                                      | P · [catalog metadata][actions] only; runtime [#26][i26], [#29][i29].                                                                                                       |
| T75 | Qualify the draft Docker contract, digest pins, reproducibility, JSONL, roles and result handling including SKIP/KNOWN_ISSUE, with a real 1.6J peer pair.                                    | P · [closed #12][i12] and [recorded replay][interop] establish the reference path. SDK peer integration and remaining qualification cases [#29][i29].                       |
| T76 | Exercise 2.1 SEND/CALLRESULTERROR with capable cB-Sigma or ocpp-kit peers and test profiles 2/3 with compatible adapters. Keep SOAP in its own suite.                                        | O · [interop gaps][interop], [#21][i21], [#29][i29], [#31][i31]                                                                                                             |

## T77–T97 — Hybrid API and observability

T77–T81, T83–T84 and T86–T94 are P0 stabilization targets. T82, T85 and
T95–T97 qualify ergonomics and opt-in integrations.

| ID  | Scenario and acceptance criteria                                                                                                                                                                           | Status and trace                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| T77 | Use the same `call` API for 1.6J and 1.6S in both directions. Compare payload and response semantics and preserve SOAP callback and transport errors.                                                      | O · [#19][i19], [#31][i31]                                                                     |
| T78 | Submit allowed CALLs without blocking in 1.6J, 1.6S, 2.0.1J and 2.1J. Track replies and clean up on abort, timeout, close and late response, with no false remote acknowledgement or unobserved rejection. | P · [prototype][api], [#20][i20], [#31][i31].                                                  |
| T79 | Keep SEND exclusive to 2.1 SEND actions. NotifyPeriodicEventStream must create no pending CALL or expected result.                                                                                         | P · [prototype][api], [API types][types]; runtime completion [#21][i21].                       |
| T80 | Negotiate 1.6J/2.0.1J/2.1J on a multi-version CSMS and narrow requests and results by session. Verify compile-time rejection of mismatched payloads.                                                       | P · [API types][types]; WS negotiation and helper design [#18][i18], [#25][i25].               |
| T81 | If dynamic dispatch is adopted, validate descriptors and discriminate unsupported action, version, binding and role outcomes.                                                                              | O · [#18][i18], [#19][i19]                                                                     |
| T82 | Permit shared helpers only with demonstrated semantic equivalence. Use version-specific BootNotification shapes and verify that fields and meaning survive explicit mapping.                               | O · [ADR 0001][adr1], [#18][i18]                                                               |
| T83 | Reject SOAP on 2.x and prevent silent security downgrade or fallback. Diagnose unsupported bindings and require explicit callback and identity configuration.                                              | P · [type constraints][types]; runtime [#26][i26], [#31][i31].                                 |
| T84 | Run JSON-only typed and any adopted hybrid helpers with injected WS. Package and type resolution must remain SOAP-free. Exercise separate SOAP activation.                                                 | P · [current npm isolation][package]; production adapters [#25][i25], [#31][i31].              |
| T85 | Install strict and dynamic examples on Node and Bun, check completion, typing, runtime diagnostics and documentation, and keep one engine.                                                                 | P · [consumer checks][package]; dynamic and live examples [#18][i18], [#40][i40].              |
| T86 | Narrow a discriminated session to 2.1 JSON SEND. Reject older/SOAP sessions and invalid actions/roles in types and JavaScript.                                                                             | P · [API types][types], [prototype][api]; confirm with production session profiles [#18][i18]. |
| T87 | Guard session construction with SDK-owned identity. Real negotiation creates the session, distinguishes endpoint and connection, and rejects false subprotocols.                                           | P · [API contract][api]; real handshakes [#18][i18], [#25][i25], [#112][i112].                 |
| T88 | Subscribe before connect/listen. Observe connection and failed handshake without a session, plus accept and close.                                                                                         | O · [#27][i27], [#28][i28]                                                                     |
| T89 | Infer event payloads by event kind across WS/SOAP, session, RPC including SEND/CALLRESULTERROR, security and compatibility. Omit unknown pre-negotiation metadata.                                         | P · [session events][api], [inspection][inspection]; endpoint contract [#28][i28].             |
| T90 | Verify idempotent unsubscribe, local ordering, multiple listeners, isolation of sync/async failures and absence of observer-induced loops or RPC blocking.                                                 | P · [session API tests][api], [relay tests][relay]; endpoint and async contract [#28][i28].    |
| T91 | Bound buffered events by count and volume. Test explicit losses, slow sinks, close/abort cleanup and non-blocking transport.                                                                               | O · [#28][i28], [#39][i39]                                                                     |
| T92 | Default to metadata. Exclude secrets, credentials, certificates and PII from routine capture. Test opt-in copying, redaction and limits on successful and malformed paths.                                 | P · [wire inspector privacy][inspection]; transport-wide coverage [#28][i28], [#39][i39].      |
| T93 | Record timestamp and local sequence with available connection/session/action/message/direction fields and timeout duration. Verify correlation across multiple sessions.                                   | P · [inspection][inspection], [session][session]; endpoint sequencing [#28][i28].              |
| T94 | Observe WS negotiation, compression, reconnect and close, SOAP HTTP and callbacks, TLS and auth causes. Claim only observable layers.                                                                      | O · [#27][i27], [#28][i28], [#31][i31]                                                         |
| T95 | Qualify opt-in OpenTelemetry spans/metrics, host-owned context and sampling, bounded label cardinality and no compulsory exporter dependency.                                                              | O · Observability design [#28][i28].                                                           |
| T96 | Map eligible messages to Open OCPP Trace v1.1 via an optional adapter. Preserve separate transport events unless the format evolves. Reuse its SDK.                                                        | P · [mapping and gaps][inspection]; producer [#37][i37].                                       |
| T97 | Type-check event examples from npm archives and benchmark no listeners versus multiple listeners. Verify bounded loss, teardown and JSON/SOAP isolation.                                                   | O · [#28][i28], [#37][i37], [#40][i40]                                                         |

## T98–T110 — Scheduling, lifecycle and operational safeguards

T98–T108 are P0 before stabilizing the corresponding APIs. T109 qualifies
determinism. T110 combines fidelity with release evidence.

| ID   | Scenario and acceptance criteria                                                                                                                                            | Status and trace                                                                                                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| T98  | Apply the 2.0.1 Part 4 §4.1.1 outgoing CALL rule per connection and direction. Incoming CALLs still progress. Verify 1.6 and 2.1 separately against their pins.             | O · [#20][i20], [normative provenance][provenance]                                                                            |
| T99  | Concurrent submissions preserve defined order and per-session correlation. Test queue size in items and bytes, saturation, rejection/backpressure and priority.             | O · [#20][i20]                                                                                                                |
| T100 | During a pending CALL, send a permitted 2.1 SEND under the applicable ordering rule, with no pending reply or implicit CALL conversion.                                     | P · [SEND prototype][api]; overlap and normative order [#20][i20], [#21][i21].                                                |
| T101 | Exercise valid lifecycle transitions, concurrent connect policy, listen/close, failed handshakes without sessions, abort and no reconnect after intentional close.          | O · [#25][i25], [#27][i27], [#28][i28]                                                                                        |
| T102 | Verify new connection identity after reconnect, edition-specific message ID scope, simultaneous sessions and cleanup. Reject miscorrelation from late or duplicate replies. | O · [#20][i20], [#27][i27]                                                                                                    |
| T103 | Distinguish queue admission, completed write, received response and business verdict. Verify local monotone order and known-only pre-handshake fields.                      | P · [prototype write receipt][adr1]; [#28][i28].                                                                              |
| T104 | Exercise queue/write/response/total budgets, pre/post-write cancellation and late responses. Surface unknown remote execution without an exactly-once guarantee.            | O · [#20][i20]                                                                                                                |
| T105 | Prevent implicit replay of Reset, transaction commands and other potentially non-idempotent operations on timeout/reconnect. Qualify action-scoped opt-in retry.            | O · [#20][i20], [#27][i27]                                                                                                    |
| T106 | Test middleware order, deadlines, exception handling and teardown independently from passive events. Preserve auth, TLS, validation and limits.                             | O · [#22][i22], [#26][i26], [#28][i28]                                                                                        |
| T107 | Measure pressure and structured refusals across handshake/session counts, queues, handlers, payload size/depth, compression, shutdown, traces and memory.                   | P · [validation budget][bounds], [inspection][inspection]; transport and saturation [#29][i29], [#39][i39].                   |
| T108 | Verify graceful drain and force close, pending outcomes, handler/timer/listener cleanup and no unintended reconnect in WS and SOAP.                                         | O · [#27][i27], [#31][i31]                                                                                                    |
| T109 | Inject time, scheduler and IDs for deterministic loss/reconnect, replay and fuzz tests. Verify monotonic durations separately from timestamps.                              | P · [inspection clock][inspection]; broader controls [#23][i23], [#97][i97].                                                  |
| T110 | Distinguish available wire data, decoded and validated content. Verify edition-specific ID/unknown-type rules and protect secrets and JSON-only isolation.                  | P · [relay][relay], [refusals][refusals], [package isolation][package]; endpoint evidence [#112][i112], redaction [#28][i28]. |

[golden]: ../../packages/sdk/test/wire-golden.test.ts
[refusals]: ../../packages/sdk/test/wire-refusals.test.ts
[encode]: ../../packages/sdk/test/wire-encode.test.ts
[properties]: ../../packages/sdk/test/wire-properties.test.ts
[projection]: ../../packages/sdk/test/wire-projection-properties.test.ts
[wire-payloads]: ../../packages/sdk/test/wire-payloads.types.ts
[validation]: ../../packages/sdk/test/validation-entry-points.test.ts
[diagnostics]: ../../packages/sdk/test/validation-codes.test.ts
[session]: ../../packages/sdk/test/session-frames.test.ts
[types]: ../../packages/sdk/test/api-contract.types.ts
[session-types]: ../../packages/sdk/test/session-payloads.types.ts
[api]: ../../packages/sdk/test/api-contract.test.ts
[interop]: ../interop/README.md
[fixtures]: ../interop/fixtures.md
[adr1]: ../decisions/0001-functional-session-api.md
[package]: ../package-boundaries.md#verification
[fidelity]: ../../packages/sdk/test/wire-inspect-fidelity.test.ts
[provenance]: ../normative-provenance.md
[actions]: ../../packages/sdk/test/action-maps.test.ts
[wire-codes]: ../../packages/sdk/test/wire-error-codes.test.ts
[inspection]: ../wire-inspection.md
[bounds]: ../validation.md#bounds-and-diagnostics
[extensions]: ../../packages/sdk/test/validation-extensions.test.ts
[authorization]: ../../packages/sdk/test/authorization.test.ts
[boundaries]: ../../scripts/check-boundaries.mjs
[ci]: ../../.github/workflows/ci.yml
[verify-package]: ../../scripts/verify-package.mjs
[samples]: ../../packages/sdk/test/doc-samples.test.ts
[contributing]: ../../CONTRIBUTING.md
[generate]: ../../scripts/generate-model.test.mjs
[adr4]: ../decisions/0004-in-house-json-schema-subset-engine.md
[differential]: ../../packages/sdk/test/json-schema-differential.test.ts
[benchmark]: ../../scripts/benchmark-json-schema.mjs
[knip]: ../../knip.json
[agents]: ../../AGENTS.md
[dependabot]: ../../.github/dependabot.yml
[extension-types]: ../../packages/sdk/test/validation-extensions.types.ts
[divergences]: ../../packages/sdk/test/validation-divergences.test.ts
[legacy]: ../../packages/sdk/test/legacy-matrix.test.ts
[relay]: ../../packages/sdk/test/wire-relay.test.ts
[i12]: https://github.com/open-ocpp-stack/ocpp-ts/issues/12
[i18]: https://github.com/open-ocpp-stack/ocpp-ts/issues/18
[i19]: https://github.com/open-ocpp-stack/ocpp-ts/issues/19
[i20]: https://github.com/open-ocpp-stack/ocpp-ts/issues/20
[i21]: https://github.com/open-ocpp-stack/ocpp-ts/issues/21
[i22]: https://github.com/open-ocpp-stack/ocpp-ts/issues/22
[i23]: https://github.com/open-ocpp-stack/ocpp-ts/issues/23
[i24]: https://github.com/open-ocpp-stack/ocpp-ts/issues/24
[i25]: https://github.com/open-ocpp-stack/ocpp-ts/issues/25
[i26]: https://github.com/open-ocpp-stack/ocpp-ts/issues/26
[i27]: https://github.com/open-ocpp-stack/ocpp-ts/issues/27
[i28]: https://github.com/open-ocpp-stack/ocpp-ts/issues/28
[i29]: https://github.com/open-ocpp-stack/ocpp-ts/issues/29
[i30]: https://github.com/open-ocpp-stack/ocpp-ts/issues/30
[i31]: https://github.com/open-ocpp-stack/ocpp-ts/issues/31
[i32]: https://github.com/open-ocpp-stack/ocpp-ts/issues/32
[i33]: https://github.com/open-ocpp-stack/ocpp-ts/issues/33
[i37]: https://github.com/open-ocpp-stack/ocpp-ts/issues/37
[i38]: https://github.com/open-ocpp-stack/ocpp-ts/issues/38
[i39]: https://github.com/open-ocpp-stack/ocpp-ts/issues/39
[i40]: https://github.com/open-ocpp-stack/ocpp-ts/issues/40
[i41]: https://github.com/open-ocpp-stack/ocpp-ts/issues/41
[i54]: https://github.com/open-ocpp-stack/ocpp-ts/issues/54
[i55]: https://github.com/open-ocpp-stack/ocpp-ts/issues/55
[i56]: https://github.com/open-ocpp-stack/ocpp-ts/issues/56
[i90]: https://github.com/open-ocpp-stack/ocpp-ts/issues/90
[i94]: https://github.com/open-ocpp-stack/ocpp-ts/issues/94
[i95]: https://github.com/open-ocpp-stack/ocpp-ts/issues/95
[i97]: https://github.com/open-ocpp-stack/ocpp-ts/issues/97
[i106]: https://github.com/open-ocpp-stack/ocpp-ts/issues/106
[i112]: https://github.com/open-ocpp-stack/ocpp-ts/issues/112
[izivia-http-client]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/ocpp-transport-soap/src/test/kotlin/com/izivia/ocpp/http/test/OcppSoapClientTransportTest.kt
[izivia-http-server]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/ocpp-transport-soap/src/test/kotlin/com/izivia/ocpp/http/test/OcppSoapServerTransportTest.kt
[mikuso-client]: https://github.com/mikuso/ocpp-rpc/blob/9a8ef4a5e85e39b5def30588ab0b8c7ff04aef7f/test/client.js
[ocpptools]: https://github.com/ocpptools/ocpptools/blob/d9271e03a452193e6f8d12a3ef2e64773e96dfba/packages/testing/test/transport.test.ts
[ocpptools-clock]: https://github.com/ocpptools/ocpptools/blob/d9271e03a452193e6f8d12a3ef2e64773e96dfba/packages/testing/test/clock.test.ts
[ocpptools-schemas]: https://github.com/ocpptools/ocpptools/blob/d9271e03a452193e6f8d12a3ef2e64773e96dfba/packages/testing/test/real-schemas.test.ts
[gocpp]: https://github.com/shiv3/gocpp/blob/b079a7a203d7585a436e25bcfd154b963093d4de/internal/e2e/lenient_schema_test.go
[ocppkit]: https://github.com/hupe1980/ocpp-kit/blob/2f1223053b27da5e6f1f76b0ebc77f07f971cb34/tests/properties.rs
[ocppkit-fuzz]: https://github.com/hupe1980/ocpp-kit/blob/2f1223053b27da5e6f1f76b0ebc77f07f971cb34/tests/fuzz_regressions.rs
[trace-round-trip]: https://github.com/open-ocpp-trace/sdk/blob/a5b387f0d363e55cb7d543a65e30387f69ac1c73/typescript/packages/jsonl/test/writer/round-trip.test.ts
[simulator-1063]: https://github.com/shiv3/ocpp-cp-simulator/issues/1063
[voltbras-framing]: https://github.com/voltbras/ts-ocpp/blob/961da9e4398b83f456dde5a7778030b0d43e54de/src/ws/format.spec.ts
[voltbras-validation]: https://github.com/voltbras/ts-ocpp/blob/961da9e4398b83f456dde5a7778030b0d43e54de/src/messages/validation.spec.ts
[voltbras-integration]: https://github.com/voltbras/ts-ocpp/blob/961da9e4398b83f456dde5a7778030b0d43e54de/src/integration.spec.ts
[typed]: https://github.com/jacoscaz/typed-ocpp/blob/96a911db7bfefe9fd00c27769819afc275783766/src/ocpp16/callresult.test.ts
[izivia12]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/ocpp-1-2-soap/src/test/kotlin/com/izivia/ocpp/soap12/Ocpp12SoapParserTest.kt
[izivia15]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/ocpp-1-5-soap/src/test/kotlin/com/izivia/ocpp/soap15/Ocpp15SoapParserTest.kt
[izivia16]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/ocpp-1-6-soap/src/test/kotlin/com/izivia/ocpp/soap16/Ocpp16SoapParserTest.kt
[izivia-addressing]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/toolkit/src/test/kotlin/com/izivia/ocpp/integration/test/SoapFactoryTestSupport.kt
[izivia-callback]: https://github.com/IZIVIA/ocpp-toolkit/blob/17da6b843960dadb0fa2cf5001da18dc939835d6/toolkit/src/test/kotlin/com/izivia/ocpp/integration/test/SoapClientSettingsRequirementTest.kt
[chargetime]: https://github.com/ChargeTimeEU/Java-OCA-OCPP/tree/d098fc6616b374357f284257e060042791a4783b/ocpp-v1_6-test/src/test/groovy/eu/chargetime/ocpp/test/profiles/core/soap
[chargetime-boot]: https://github.com/ChargeTimeEU/Java-OCA-OCPP/blob/d098fc6616b374357f284257e060042791a4783b/ocpp-v1_6-test/src/test/groovy/eu/chargetime/ocpp/test/profiles/core/soap/SOAPBootNotificationSpec.groovy
[chargetime-reset]: https://github.com/ChargeTimeEU/Java-OCA-OCPP/blob/d098fc6616b374357f284257e060042791a4783b/ocpp-v1_6-test/src/test/groovy/eu/chargetime/ocpp/test/profiles/core/soap/SOAPResetSpec.groovy
[mobility]: https://github.com/mobilityhouse/ocpp/blob/dad5896ac92e3dca8f9e7f19ba09d216b0d07fa5/tests/test_routing.py
[mikuso]: https://github.com/mikuso/ocpp-rpc/blob/9a8ef4a5e85e39b5def30588ab0b8c7ff04aef7f/test/server-client.js
[expert]: https://github.com/shiv3/ocpp-cp-simulator/blob/0b96e7d482922f85367e4f1e364bd2f45931a836/docs/concepts/expert-ocpp-calls.md
[raw-sender]: https://github.com/shiv3/ocpp-cp-simulator/blob/0b96e7d482922f85367e4f1e364bd2f45931a836/packages/core/src/cp/infrastructure/transport/RawFrameSender.ts
