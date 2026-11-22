---
status: "accepted"
date: 2026-11-22
decision-makers: Julien Herr
---

# Validate with an in-house JSON Schema subset engine

## Context and Problem Statement

Payload validation ([ADR 0006](0006-strict-validation-and-extension-registries.md))
needs a JSON Schema interpreter for the vendored OCA schemas. Which engine
runs them?

The schemas use only 13 assertions (`type`, `properties`, `required`,
`additionalProperties`, `enum`, `maxLength`, `minimum`, `maximum`,
`multipleOf`, `items`, `minItems`, `maxItems`, `format`) and local
`#/definitions/` references. OCPP 1.6 mixes draft-04 and draft-06 `$schema`
values.

## Decision Drivers

- Zero runtime dependencies, including optional and peer ones.
- No `eval` and no `new Function`, so the SDK runs under a strict CSP and in
  browsers.
- No global state: validators are created per instance (profiles, #24).
- Draft-04 and draft-06 in the same version (1.6).
- Bounded resources and secret-free diagnostics (#39).

## Considered Options

- An in-house engine for the subset the schemas use
- Ajv, including its standalone code generation
- zod `fromJSONSchema`

## Decision Outcome

Chosen option: "An in-house engine for the subset", because it is the only one
that meets the zero-dependency and no-code-generation drivers at once.

The engine lives in `packages/sdk/src/json-schema/` with no public entry
point. It is generic (nothing OCPP) and `scripts/check-boundaries.mjs` forbids
it to import outside its folder, so it can be extracted into a package later.
`createSchemaCompiler` has one cache per instance. An unsupported keyword is
refused at compile time with a `TypeError`. Depth and issue count are bounded
by documented defaults.

### Consequences

- Good, because the package keeps zero runtime dependencies and works under a
  strict CSP.
- Good, because the supported keywords are explicit and a guard fails on any
  other keyword in the vendored schemas.
- Bad, because the maintenance is lasting: string formats, numeric edge
  cases (`multipleOf` with floats, code-point `maxLength`) and performance are
  ours.
- Bad, because behaviour is not yet compared with a reference implementation
  on the OCPP corpus.

### Confirmation

- A subset of the official JSON-Schema-Test-Suite (MIT, pinned at tag 1.041)
  runs the draft-04 and draft-06 cases of the supported keywords, and asserts
  that unsupported groups throw.
- A keyword guard compiles every vendored schema and fails on any keyword the
  engine does not support.
- A boundary rule keeps the module independent of the rest of the SDK.

## Pros and Cons of the Options

### An in-house engine for the subset

- Good, because zero dependency, no `eval`, no global state.
- Good, because it handles draft-04 and draft-06 per file.
- Bad, because we own correctness and performance.

### Ajv, including standalone code

- Good, because it is mature and complete.
- Bad, because the default compiler needs `unsafe-eval`.
- Bad, because standalone code generation moves compilation to build time
  but adds generated code to the package and a dev-time dependency chain.
- Bad, because it brings four or more dependencies.

### zod `fromJSONSchema`

- Good, because zod may already be in an application.
- Bad, because the conversion is experimental and does not handle draft-06.
- Bad, because it depends on a global registry.
- Bad, because the SDK would depend on zod at runtime.

## More Information

Revisit trigger: a differential test against Ajv over the OCPP schemas and
fixtures, asking whether both agree on every verdict. The external review
asked for it. It is not done yet;
[#74](https://github.com/open-ocpp-stack/ocpp-ts/issues/74) owns it. A
disagreement, or a keyword outside the subset in a future schema edition,
reopens this decision.
