# Architecture decision records

Decisions that shape the SDK's public surface or its constraints are recorded
here, one file per decision, in the
[MADR 4.0.0](https://github.com/adr/madr/tree/4.0.0) format (template:
`template/adr-template.md` at tag `4.0.0`). Files follow the MADR naming
pattern `NNNN-title-with-dashes.md` in `docs/decisions/`, the folder MADR
recommends. A decision that is replaced is not edited away: its status becomes
`superseded by ADR-NNNN` and a new record explains the change.

| Record                                                            | Status                                      | Decision                                                            |
| ----------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| [0001](0001-functional-session-api.md)                            | accepted for 1.6J, 2.0.1J and 2.1J sessions | Functional session API                                              |
| [0002](0002-station-csms-role-vocabulary.md)                      | accepted                                    | Keep `station` and `csms` as the role vocabulary                    |
| [0003](0003-vendored-oca-schemas-and-generated-types.md)          | accepted                                    | Vendor the OCA JSON schemas verbatim and generate the payload types |
| [0004](0004-in-house-json-schema-subset-engine.md)                | accepted                                    | Validate with an in-house JSON Schema subset engine                 |
| [0005](0005-versioned-ocpp-j-codec.md)                            | accepted                                    | Versioned OCPP-J codec that never throws; `inspectWire` removed     |
| [0006](0006-strict-validation-and-extension-registries.md)        | accepted                                    | Strict per-version validation and immutable extension registries    |
| [0007](0007-ocpp-16-security-whitepaper-in-the-16-catalog.md)     | accepted                                    | Fold the OCPP 1.6 Security Whitepaper actions into the 1.6 catalog  |
| [0008](0008-derived-json-binding-for-ocpp-12-and-15.md)           | accepted                                    | Derive the JSON binding of OCPP 1.2 and 1.5 from the pinned WSDLs   |
| [0009](0009-project-semgrep-rules-and-offline-dependency-scan.md) | accepted                                    | Scan with project Semgrep rules and an offline OSV database         |
| [0010](0010-self-contained-coverage-gate.md)                      | accepted                                    | Gate coverage inside CI, without an external service                |
| [0011](0011-rpc-engine-on-decoded-messages.md)                    | accepted                                    | An RPC engine on decoded messages                                   |
| [0012](0012-outbound-scheduling-of-sessions.md)                   | accepted                                    | Outbound scheduling of sessions                                     |
| [0013](0013-send-and-callresulterror.md)                          | accepted                                    | SEND and CALLRESULTERROR                                            |
| [0014](0014-opt-in-compatibility-profiles.md)                     | accepted                                    | Opt-in compatibility profiles                                       |
| [0015](0015-handlers-and-middleware.md)                           | accepted                                    | Handlers and middleware of the sessions                             |
| [0016](0016-websocket-transport-and-endpoint-events.md)           | accepted                                    | WebSocket transport and endpoint events                             |
| [0017](0017-optional-soap-package-and-xml-policy.md)              | accepted                                    | Optional SOAP package and XML policy                                |
| [0018](0018-deterministic-fault-injection.md)                     | accepted                                    | Deterministic fault injection below the session                     |
| [0019](0019-soap-transport-and-callbacks.md)                      | accepted                                    | OCPP 1.6 SOAP transport and callbacks                               |
| [0020](0020-binding-aware-payload-contracts.md)                   | accepted                                    | Binding-aware payload contracts                                     |
| [0021](0021-duplicated-calls.md)                                  | accepted                                    | Ignore the copy of a CALL being handled                             |
| [0022](0022-what-a-passive-consumer-reads.md)                     | accepted                                    | What a passive consumer reads of a frame                            |
| [0023](0023-relaxed-validation-and-raw-frames.md)                 | accepted                                    | Relaxed validation and raw frames on a nominal session              |
| [0024](0024-observed-messages.md)                                 | accepted                                    | The messages that an endpoint observes                              |
| [0025](0025-optional-trace-package.md)                            | proposed                                    | An optional package for Open OCPP Trace                             |
