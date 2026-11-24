# Interoperability and metadata research follow-ups

The [specification source map](../specification/README.md#migration-sources)
identifies the original Notion studies. The
[reference sources guide](../reference-sources.md) already covers source
authority, SAP mirrors and their edition gaps, ocpp.md, OCPP-SBOM and research
on signed messages. Use the pinned [normative manifest](../normative-provenance.md)
for actual protocol claims.

## Interoperability

The exploratory Notion note described the draft 0.8 container contract and
recommended an executed reference spike before designing a harness. The
[recorded M0 experiment](../interop/README.md) fulfils the initial evaluation
in [#12](https://github.com/open-ocpp-stack/ocpp-ts/issues/12) and is the
reproduction source. Its v0.10.1 adapters are digest-pinned and run from
opposite roles on an isolated network. Preserve the distinction between
recorded replay, declared adapter capabilities and SDK test evidence.

- Extend the existing reference path in
  [#29](https://github.com/open-ocpp-stack/ocpp-ts/issues/29). Keep the
  container contract outside the SDK. Filter by declared role, version, action,
  security and compression support. Check architecture, digests, CI cost,
  JSONL readiness, timeouts, exit codes, SKIP and KNOWN_ISSUE semantics before
  widening the matrix. Explore an upstream SDK adapter when a real consumer
  scenario justifies it.
- Qualify 2.1 with cB-Sigma and ocpp-kit for SEND and CALLRESULTERROR.
  Add TLS/mTLS coverage with disposable test credentials, verify compression
  against appropriate peers, and preserve raw-wire assertions independently
  of the reference adapters' JSONL. A standalone 1.6S suite covers XML,
  WS-Addressing, callbacks, faults and both roles. Keep legacy JSON SteVe
  [#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90) separate.
- Use the [pinned simulator fixture inventory](../interop/fixtures.md) and
  compare SOAP cases with [IZIVIA](https://github.com/IZIVIA/ocpp-toolkit),
  [Java-OCA-OCPP](https://github.com/ChargeTimeEU/Java-OCA-OCPP) and suitable
  SteVe cases. The historical
  [voltbras/ts-ocpp](https://github.com/voltbras/ts-ocpp) evaluation found 1.6J
  and a 1.5 SOAP server path with limited public station SOAP support.
  Treat it as a targeted SOAP and fixture reference under the SDK-first plan.
  Check the peer's supported versions and roles at its chosen revision.

### Design reference stacks

The original comparison explored functional calls and lifecycle in
[ocpp-rpc](https://github.com/mikuso/ocpp-rpc), action/result type
correlation in [typed-ocpp](https://github.com/jacoscaz/typed-ocpp),
and deterministic test ports in [ocpptools](https://github.com/ocpptools/ocpptools).
[Mobility House](https://github.com/mobilityhouse/ocpp) offers action routing
cases. [gocpp](https://github.com/shiv3/gocpp) and
[ocpp-kit](https://github.com/hupe1980/ocpp-kit) illustrate versioned models,
transport-neutral processing and host-owned policies. The embedded C++
[open-ocpp](https://github.com/c-jimenez/open-ocpp) is a reference for roles
and separation of features from transport. These designs informed the
[proposal](../specification/design-proposals.md). The corresponding
[test plan](../testing/test-plan.md) pins usable upstream fixtures.

## Optional catalog and provenance exports

[#83](https://github.com/open-ocpp-stack/ocpp-ts/issues/83) asks whether a
consumer can use the already-generated metadata without the validator or
transports. Compare the existing `/model` exports, inventory, directions,
capabilities and source manifest before proposing a separate export. If a
real consumer demonstrates a gap, prototype a deterministic offline view of
version, edition/errata, binding, role, direction, action, message kind and
source hashes/attribution. Compare a subpath with a small package and record
an extract/keep/defer decision. Independent release ownership needs concrete
consumer demand. Keep implementation and test verdicts in their relevant
matrix.

[#84](https://github.com/open-ocpp-stack/ocpp-ts/issues/84) explores
SPDX and CycloneDX representations of pinned normative inputs. Compare
archives and known SHA-256s first. The previously observed 2.1 Edition 2
hash discrepancy with OCPP-SBOM needs an archive identity check. Test
current stable schema-valid exports (the source proposed SPDX 3.0.1 and
CycloneDX 1.7 for evaluation), deterministic relationships, links to
errata and generation inputs, and attribution. Keep the exporter a build or
CLI concern. The [release software SBOM in #95](https://github.com/open-ocpp-stack/ocpp-ts/issues/95)
covers shipped software and dependencies. The optional normative exports
remain separate and outside the v1 release gate.

## Further candidate sources

- The [OCPP Handbook](https://github.com/sepehr-safari/ocpp-handbook) can
  inform quickstarts, failure fixtures and trace examples. Its prose and
  examples have different reported licenses. Review the source revision
  before reuse.
- [Codetics electric-mobility](https://github.com/codetics-software/electric-mobility)
  offers topic routing and risk-review ideas. Treat retry, tolerance and
  field lessons as application or observed vendor policy.
- [OpenChargingTechnology Whitepapers](https://github.com/OpenChargingTechnology/Whitepapers)
  include diagnostic, metrology, firmware and experimental transport ideas.
  Keep draft SignedMessages vectors distinct from pinned OCPP 2.x JWS
  rules in [#54](https://github.com/open-ocpp-stack/ocpp-ts/issues/54).
  Other proposals remain research inputs outside v1.

Third-party schema and fixture terms apply per artifact. Review the
[interop notices](../interop/NOTICE.md), [SDK provenance notice](../../packages/sdk/provenance/NOTICE.md),
[original schema notice](../../packages/sdk/schemas/NOTICE.md) and
[derived schema notice](../../packages/sdk/derived-schemas/NOTICE.md).
This migration links sources without importing their artifacts or modifying
the existing license and redistribution decisions.
