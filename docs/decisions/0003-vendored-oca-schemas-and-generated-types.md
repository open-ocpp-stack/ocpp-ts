---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# Vendor the OCA JSON schemas verbatim and generate the payload types

## Context and Problem Statement

Typing and validating OCPP payloads needs the official Open Charge Alliance
(OCA) JSON schemas of OCPP 1.6, 2.0.1 and 2.1. The M0 rule kept every OCA
artifact out of the repository and the package, and the prototype used
hand-written types. How does M1 obtain the schemas and the payload types?

The generated payloads were interfaces, to which TypeScript gives no implicit
index signature. `encodeFrame` takes `Readonly<Record<string, unknown>>`, so a
caller had to copy a generated payload (`{ ...response }`) to send it
([#105](https://github.com/open-ocpp-stack/ocpp-ts/issues/105)). How does a
generated payload go into a frame without a copy?

## Decision Drivers

- The schemas are published under CC BY-ND 4.0: they may be redistributed
  unchanged with attribution, not modified.
- Builds and the published package must be reproducible and verifiable offline.
- The runtime validator needs the schemas at runtime, so the package ships
  them.
- Types must follow the schemas without manual drift.
- A frame takes a generated payload as it is, and its type keeps refusing what
  `encodeFrame` refuses at run time.

## Considered Options

- Vendor the schemas verbatim and generate the types
- Download the schemas at build time
- Write the types by hand

For the form of the generated payload types:

- Emit type aliases
- Widen the parameter of `encodeFrame`
- Add the payloads of each version to its frame types

## Decision Outcome

Chosen options: "Vendor the schemas verbatim and generate the types", because
it is the only option that is reproducible, offline and license-compatible, and
"Emit type aliases" for the
[form of the payload types](#form-of-the-payload-types-2026-11-25-105).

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

### Form of the payload types (2026-11-25, [#105](https://github.com/open-ocpp-stack/ocpp-ts/issues/105))

Every payload and definition is emitted as `export type X = { … };`, for the five
versions. The action maps (`CallRequests`, `CallResponses`, `SendPayloads`), which
no frame carries, stay interfaces. `Payload`, `EncodableFrame` and the types of
decoded frames do not change, and nothing changes at run time.

An interface written by an application is still not a `Payload`: it needs the
copy, or a type alias. `interface X extends AuthorizeRequest` and `class X
implements AuthorizeRequest` still compile.

### Consequences

- Good, because types and validation derive from the same verified bytes.
- Good, because CI detects a stale generated file or a tampered schema.
- Bad, because the package grows by the schemas (the tarball holds 387 schema
  files across the three versions, 22 of them from the OCPP 1.6 Security
  Whitepaper supplement,
  [ADR 0007](0007-ocpp-16-security-whitepaper-in-the-16-catalog.md)).
- Bad, because the emitter is ours to maintain for the keyword subset the
  schemas use ([ADR 0004](0004-in-house-json-schema-subset-engine.md)).
- Bad, because an application can no longer add properties to a generated
  payload type by module augmentation.

### Confirmation

`scripts/provenance.mjs --check` verifies the manifest offline,
`scripts/generate-model.mjs --check` fails on stale output (it runs in
`bun run check`), and `bun run package:verify` checks the tarball.

`packages/sdk/test/wire-payloads.types.ts` passes the generated payloads of the
five versions to the frames of `encodeFrame`, and checks that the frames refuse
arrays, functions, dates, maps, primitives and application interfaces.
`package:verify` passes one through the published types, under TypeScript 7 and
TypeScript 6.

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

### Emit type aliases

- Good, because it is one statement of the emitter, and no frame type changes.
- Good, because the frames keep refusing everything they refused: arrays,
  functions, class instances, and any `object`.
- Bad, because it rewrites about 1,300 lines of generated types, mechanically.
- Bad, because module augmentation of a generated payload type fails with TS2300
  (duplicate identifier).
- Bad, because the interfaces an application writes still need `{ ...x }`.

### Widen the parameter of `encodeFrame`

Give the encodable frames their own payload type: `Payload`, or an `object` whose
excluded built-ins are told by their members (no `Symbol.iterator`, `call` or
`getTime`). Without `Payload` in the union, TypeScript refuses object literals.

- Good, because it accepts the interfaces an application writes too, and the
  generated types stay interfaces.
- Bad, because the type accepts `Error`, `RegExp`, `Promise`, class instances and
  `object`, which run time refuses: TypeScript has no type for a plain object.
- Bad, because it needs a payload parameter on every frame type and a list of
  excluded members to maintain: about 25 lines added, 20 of them replacing others.

### Add the payloads of each version to its frame types

Make the payload of `EncodableFrame<V>` a union with `RequestOf<V, …>`,
`ResponseOf<V, …>` and `SendPayloadOf<V, …>`.

- Good, because neither the generated types nor the runtime check move.
- Bad, because `EncodableFrame<"1.2">` and `EncodableFrame<"1.5">` would no longer
  be `EncodableFrame<"1.6">`, the contract of
  [ADR 0008](0008-derived-json-binding-for-ocpp-12-and-15.md) that
  `packages/sdk/test/wire-codec.types.ts` checks: a 1.6 frame would no longer be
  accepted for 1.2 or 1.5.
- Bad, because the frame types of `/wire` would depend on the payload types of
  every version.

## More Information

The vendored schemas are OCA works licensed CC BY-ND 4.0; original code is
Apache-2.0. See [normative provenance](../normative-provenance.md).
