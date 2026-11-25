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

OCPP 1.2 and 1.5 have two official sources each, a specification and WSDLs,
which disagree on some points. Their schemas are derived from the WSDLs
([ADR 0008](0008-derived-json-binding-for-ocpp-12-and-15.md)). What does a
payload get when one of these sources allows it and the other does not?

## Decision Drivers

- Interoperability: a peer must get the code its version defines.
- Profiles and relaxed modes are a separate, later decision (#24).
- No global mutable state; registries must be safe to share.
- The standard defines the codes but never maps a schema keyword to a code.
- Where two official sources of a version disagree, neither is silently
  dropped, and the versions without such a disagreement do not change.

## Considered Options

- Strict, per-version validation with immutable registries passed by value
- Lax mode or version conversion built into the validator
- Global registries mutated at start-up

For the disagreements between the specification and the WSDLs of 1.2 and 1.5:

- Named rules with one level, whose warnings are on the success result
- Warnings through a callback
- A third verdict between valid and invalid

## Decision Outcome

Chosen options: "Strict, per-version validation with immutable registries
passed by value", and "Named rules with one level, whose warnings are on the
success result" for the [specification divergences](#specification-divergences).

- `createValidator({ version, schemas, extensions })` validates against one
  version's schemas. There is no version conversion and no lax mode: no option
  admits a payload that the schema of its action refuses. Profiles are left to
  #24: since [ADR 0014](0014-opt-in-compatibility-profiles.md), sessions run them, and a
  validator stays strict. An action of another version is `unknown-action`.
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
  wire. Since 2026-11-25
  ([#56](https://github.com/open-ocpp-stack/ocpp-ts/issues/56)), a 1.6
  registration may opt in to decoding with `dataEncoding: "json"`: the schema of
  its `vendorId` and `messageId` then applies to the value of the JSON text. It is
  off by default and refused on the other versions. It is not a version conversion
  nor a lax mode: the normative schema still decides first, the payload keeps the
  received text, and a success carries the value next to it, in `decodedData`. A
  text that is not JSON is a `value` failure with the keyword `dataEncoding`, hence
  `PropertyConstraintViolation`: implementation policy, since the frame itself is
  valid JSON and `data` is the string the schema requires.

### Specification divergences

On OCPP 1.2 and 1.5, `createValidator` also takes `specificationDivergences`:
`"ignore"`, `"warn"` (the default) or `"block"`, one level for all the named
rules of the version's schema set.

- A rule is a point where the specification and the WSDL disagree. It adds to
  the derived schema, which always applies: the rules run on a payload the
  schema accepts, and cannot make a refused one valid. The level governs these
  rules only: this option makes no other check configurable, so it is not a lax
  mode.
- `ignore` does not evaluate the rules. `warn` keeps the verdict, and the
  success lists the broken rules in `warnings`. `block` refuses the payload with
  ordinary diagnostics, whose category and code come from the category table and
  whose `rule` names the rule.
- 1.6, 2.0.1 and 2.1 refuse the option, in the types and with a `TypeError`.
  Their results and diagnostics are unchanged.
- Rules come from the structural columns of the specification: types and the
  bounds in their cells, lengths, cardinality, enumeration members and data type
  definitions. Today they are string lengths and the lower bounds of
  `connectorId`, plus the presence of `connectorId` in the 1.2
  RemoteStartTransaction request, the exception of ADR 0008. That property is in
  the schema, so `block` refuses its presence, `warn` accepts it with a warning
  and `ignore` accepts it. Its lower bound is a rule of its own since 2026-11-25
  ([#136](https://github.com/open-ocpp-stack/ocpp-ts/issues/136)): the presence
  contradicts the WSDL, and a value of 0 or less also contradicts the
  specification. Such a value breaks both rules, the presence first. Before, the
  presence rule gave 0 and 1 the same result.
- A bound stated in prose or in a description is not a rule. Any other point
  where the WSDL is the stricter source is not one either: the schema applies.
- `warn` is the default because both sources are official and a peer may follow
  either one. `block` would refuse payloads one of them allows, and `ignore`
  would hide that the other does not allow them. `warn` keeps the verdict of the
  schema and shows the disagreement.
- By default, then, the WSDLs decide the verdict on 1.2 and 1.5 (ADR 0008), and
  the specification only adds warnings. A consumer that must also refuse what
  breaks a rule, such as a conformance tool, sets `block`. A consumer that keeps
  `warn` has to read `warnings`, so it cannot rely on `parse`. `block` is not a
  claim of conformance: it knows the named rules only.
- Warnings are on the success result, which stays a `Result`: `ok` keeps its two
  values and its meaning, and the warnings travel with the payload they
  concern. `warnings` is absent when there is none.
- The rules are data (`normative/legacy-divergences.json`), reviewed by hand.
  They hold field names, limits and section numbers of the specifications, and
  none of their text.

### Consequences

- Good, because a peer receives the code its version defines, and neither
  diagnostics nor warnings echo payload values.
- Good, because validators are independent and can be built per connection or
  profile.
- Bad, because the category to code rows are our reading of the code meanings,
  not the standard's.
- Good, because the diagnostics of the blocking divergence rules, of the
  DataTransfer `data` and of `customData` share the validator's `maxIssues`
  budget: many broken rules or invalid `customData` objects cannot multiply it.
- Good, because an application sees, by rule and by section, where a payload
  follows one official source of 1.2 or 1.5 and not the other, and can choose to
  refuse it.
- Good, because a 1.2 or 1.5 payload that breaks no rule gets the same result
  at every level.
- Bad, because `parse` drops the warnings: it returns the payload only, so
  reading them needs `safeParse` or `validate`.
- Bad, because the list of warnings is cut at `maxIssues` and nothing says that
  it was: a warning always names a rule, so there is no `maxIssues` entry.
- Bad, because the result of a validator typed over a union of versions, such as
  `Validator<"1.5" | "1.6">`, does not show `warnings`, though it may hold some.
  A union of validators shows them once narrowed by `version`.
- Bad, because the list of rules is reviewed by hand: the checks verify its form
  and its references, not that it is complete nor that a limit is the one the
  specification states.
- Good, because a 1.6 `data` that carries JSON by vendor agreement can be
  validated as such, without an effect on registrations that do not ask for it.
- Bad, because `decodedData` is typed `unknown`, and `parse` drops it as it drops
  the warnings.
- Bad, because the pointer of a decoding diagnostic goes on below `/data`, where
  the payload holds a string.

### Confirmation

A version × category fixture matrix derived from the tables, a guard that
compiles every vendored schema, a test that an action of another version is
refused, and boundary rules keeping validation away from SOAP modules.

For the divergences, `validation-divergences.test.ts` breaks each rule at the
three levels from cases written by hand, and runs valid payloads at `block`.
`validation-divergences.types.ts` checks that the option, `warnings` and `rule`
exist on 1.2 and 1.5 only. `scripts/provenance.mjs --check` verifies each rule
against the sources, the inventory and the derived schema it completes, and
`scripts/generate-model.mjs --check` that the schema sets carry the rules.

## Pros and Cons of the Options

### Strict, per-version validation with immutable registries passed by value

- Good, because it is predictable and has no hidden state.
- Bad, because tolerant peers need profiles (#24), which did not exist yet
  ([ADR 0014](0014-opt-in-compatibility-profiles.md) adds them to sessions).

### Named rules with one level, whose warnings are on the success result

- Good, because the verdict of the schema is unchanged unless the application
  asks for `block`.
- Good, because code that reads `ok` and `value` needs no change.
- Bad, because a caller that never reads `warnings` learns nothing at `warn`.

### Warnings through a callback

- Good, because `parse` could report warnings too.
- Bad, because a warning is separated from the result and the payload it
  concerns.
- Bad, because a callback that throws would break the promise that `validate`
  and `safeParse` never throw for a payload.

### A third verdict between valid and invalid

- Good, because a caller could not overlook a broken rule.
- Bad, because the result would no longer be a `Result`, and every caller
  would handle a third case that only 1.2 and 1.5 can produce.

### Lax mode or version conversion built into the validator

- Good, because it accepts more peers out of the box.
- Bad, because it hides non-conformance and ties the validator to profile
  policy that is not designed.

### Global registries mutated at start-up

- Good, because registration is one call.
- Bad, because tests and several endpoints would share and corrupt state.

## More Information

See [validation](../validation.md) for the check order, the divergence rules and
the code tables, and [package boundaries](../package-boundaries.md) for the
entry points.
