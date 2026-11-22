---
status: "accepted"
date: 2026-11-22
decision-makers: Julien Herr
---

# Strict per-version validation and immutable extension registries

## Context and Problem Statement

`/validation` checks OCPP payloads against the vendored schemas
([ADR 0003](0003-vendored-oca-schemas-and-generated-types.md)) with the
in-house engine ([ADR 0004](0004-in-house-json-schema-subset-engine.md)).
How strict is it, how do failures map to OCPP error codes, and how do
vendor extensions (DataTransfer, `customData`, unknown actions) plug in
without global state?

## Decision Drivers

- Interoperability: a peer must get the code its version defines.
- Profiles and relaxed modes are a separate, later decision (#24).
- No global mutable state; registries must be safe to share.
- The standard defines the codes but never maps a schema keyword to a code.

## Considered Options

- Strict, per-version validation with immutable registries passed by value
- Lax mode or version conversion built into the validator
- Global registries mutated at start-up

## Decision Outcome

Chosen option: "Strict, per-version validation with immutable registries
passed by value".

- `createValidator({ version, schemas, extensions })` validates against one
  version's schemas. There is no version conversion and no lax mode; profiles
  are left to #24. An action of another version is `unknown-action`.
- A failure is a diagnostic `{ pointer, keyword, category }` mapped to the
  version's RPC error code by a category table (`structure`, `occurrence`,
  `type`, `value`, `limit`, `unknown-action`, `wrong-frame`,
  `direction-not-allowed`). The rows the standard does not state are SDK
  choices, marked « not specified » in [validation](../validation.md), and
  the codes come from `rpcErrorCodes`
  ([ADR 0005](0005-versioned-ocpp-j-codec.md)).
- Authorization (is this sender allowed to send this action to this receiver)
  is separate from syntactic and schema validity (`authorizeAction`).
- Registries are immutable values passed in: vendor DataTransfer
  (vendorId and messageId to a schema, with an optional `required`),
  `customData` per version, and opt-in unknown actions. The normative schemas
  win over a registry entry; nothing mutates global state.
- In OCPP 1.6, DataTransfer `data` is validated as the string it is on the
  wire (#56).

### Consequences

- Good, because a peer receives the code its version defines, and diagnostics
  never echo payload values.
- Good, because validators are independent and can be built per connection or
  profile.
- Bad, because the category to code rows are our reading of the code meanings,
  not the standard's.
- Good, because the DataTransfer `data` and `customData` diagnostics share
  the validator's `maxIssues` budget: many invalid `customData` objects
  cannot multiply it.
- Bad, because a 1.6 `data` that carries JSON is not decoded; an opt-in
  decoding is a possible follow-up.

### Confirmation

A version × category fixture matrix derived from the tables, a guard that
compiles every vendored schema, a test that an action of another version is
refused, and boundary rules keeping validation away from SOAP modules.

## Pros and Cons of the Options

### Strict, per-version validation with immutable registries passed by value

- Good, because it is predictable and has no hidden state.
- Bad, because tolerant peers need profiles (#24) that do not exist yet.

### Lax mode or version conversion built into the validator

- Good, because it accepts more peers out of the box.
- Bad, because it hides non-conformance and ties the validator to profile
  policy that is not designed.

### Global registries mutated at start-up

- Good, because registration is one call.
- Bad, because tests and several endpoints would share and corrupt state.

## More Information

See [validation](../validation.md) for the check order and the code tables,
and [package boundaries](../package-boundaries.md) for the entry points.
