---
status: "accepted"
date: 2026-11-22
decision-makers: Julien Herr
---

# Vendor the OCA JSON schemas verbatim and generate the payload types

## Context and Problem Statement

Typing and validating OCPP payloads needs the official Open Charge Alliance
(OCA) JSON schemas of OCPP 1.6, 2.0.1 and 2.1. The M0 rule kept every OCA
artifact out of the repository and the package, and the prototype used
hand-written types. How does M1 obtain the schemas and the payload types?

## Decision Drivers

- The schemas are published under CC BY-ND 4.0: they may be redistributed
  unchanged with attribution, not modified.
- Builds and the published package must be reproducible and verifiable offline.
- The runtime validator needs the schemas at runtime, so the package ships
  them.
- Types must follow the schemas without manual drift.

## Considered Options

- Vendor the schemas verbatim and generate the types
- Download the schemas at build time
- Write the types by hand

## Decision Outcome

Chosen option: "Vendor the schemas verbatim and generate the types", because
it is the only option that is reproducible, offline and license-compatible.

- The official schemas are copied byte for byte into
  `packages/sdk/schemas/{v16,v201,v21}/`, with a per-file SHA-256 manifest
  (`manifest.json`) verified offline by `scripts/provenance.mjs --check`, and
  the deep audit checks it against the pinned archives. Attribution and the CC
  BY-ND 4.0 notice are in `packages/sdk/schemas/NOTICE.md`.
- The schemas are shipped in the package. Each `/validation` version entry
  point imports only its own version.
- The payload types are generated into `packages/sdk/src/model/generated/`
  by an in-house emitter (`scripts/generate-model.mjs`) without copying the
  schemas' `description` text. Output is deterministic and carries the version,
  edition and digests in its header, one archive digest for each archive the
  release declares (its own and any supplement nested under it).
- Source archives, specification PDFs and WSDLs stay out of the repository and
  the package. The M0 rule is replaced by this M1 rule in
  [normative provenance](../normative-provenance.md) and `AGENTS.md`.
- The vendored schemas are never edited, formatted or linted.

### Consequences

- Good, because types and validation derive from the same verified bytes.
- Good, because CI detects a stale generated file or a tampered schema.
- Bad, because the package grows by the schemas (the tarball holds 387 schema
  files across the three versions, 22 of them from the OCPP 1.6 Security
  Whitepaper supplement,
  [ADR 0007](0007-ocpp-16-security-whitepaper-in-the-16-catalog.md)).
- Bad, because the emitter is ours to maintain for the keyword subset the
  schemas use ([ADR 0004](0004-in-house-json-schema-subset-engine.md)).

### Confirmation

`scripts/provenance.mjs --check` verifies the manifest offline,
`scripts/generate-model.mjs --check` fails on stale output (it runs in
`bun run check`), and `bun run package:verify` checks the tarball.

## Pros and Cons of the Options

### Vendor the schemas verbatim and generate the types

- Good, because it is offline, reproducible and respects the no-derivatives
  term.
- Good, because the runtime validator and the types share one source.
- Bad, because the repository carries the vendored JSON schemas.

### Download the schemas at build time

- Good, because the repository stays small.
- Bad, because builds depend on the network and on upstream URLs.
- Bad, because the published package could not ship verified schemas.

### Write the types by hand

- Good, because no generator is needed.
- Bad, because hundreds of payload types would drift from the schemas.
- Bad, because there would still be no schema for runtime validation.

## More Information

The vendored schemas are OCA works licensed CC BY-ND 4.0; original code is
Apache-2.0. See [normative provenance](../normative-provenance.md).
