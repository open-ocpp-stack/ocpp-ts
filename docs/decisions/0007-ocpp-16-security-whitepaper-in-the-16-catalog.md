---
status: "accepted"
date: 2026-11-23
decision-makers: Julien Herr
---

# Fold the OCPP 1.6 Security Whitepaper actions into the 1.6 catalog

## Context and Problem Statement

The OCA OCPP 1.6 Security Whitepaper adds 11 CALL actions
to OCPP 1.6 (certificate management, signed firmware updates, security
events and log retrieval) with 22 JSON schemas of its own, published in a
separate archive (`ocpp-16-security.zip`). Charging stations and CSMSs that
implement the security extensions exchange them on ordinary 1.6-J
connections. How does the SDK type and validate them?

## Decision Drivers

- Users of the security extensions should get typed and validated actions
  without extra wiring.
- The 56 core 1.6 schemas, their provenance and the existing 1.6 behaviour
  stay unchanged.
- A station or CSMS that does not implement the extensions must still answer
  them as the protocol expects.
- The schemas come from a pinned, verified archive, like every other vendored
  schema ([ADR 0003](0003-vendored-oca-schemas-and-generated-types.md)).

## Considered Options

- Fold the whitepaper actions into the 1.6 JSON catalog
- Ship them as opt-in prebuilt `defineAction` registrations

## Decision Outcome

Chosen option: "Fold the whitepaper actions into the 1.6 JSON catalog",
because it gives typed and validated actions with no wiring and leaves the
protocol answer of an implementation that does not use them unchanged.

- Edition 4 of the whitepaper is pinned as the `securityWhitepaper`
  supplement of the 1.6 release in `packages/sdk/provenance/sources.json`,
  and its 22 schemas are vendored verbatim next to the core ones in
  `packages/sdk/schemas/v16/`, with their outer and inner archive digests in
  the manifest ([normative provenance](../normative-provenance.md)).
- `ActionName<"1.6">` and `CallAction<"1.6", …>` gain the 11 actions with the
  direction the whitepaper gives them: `LogStatusNotification`,
  `SecurityEventNotification`, `SignCertificate` and
  `SignedFirmwareStatusNotification` from the Charge Point;
  `CertificateSigned`, `DeleteCertificate`, `ExtendedTriggerMessage`,
  `GetInstalledCertificateIds`, `GetLog`, `InstallCertificate` and
  `SignedUpdateFirmware` from the Central System. `/validation/v16` loads 78
  schemas.
- The generator accepts schemas from the archives a release declares, its own
  and each nested supplement, and lists each of them in the generated headers.
- Edition 4 is pinned rather than Edition 3 because it is the edition the OCA
  download index lists as current, and its `JSON_schemas.zip` is byte-identical
  to Edition 3's (SHA-256 `5c69b84a…a889`).
- The whitepaper covers OCPP 1.6-J only (§1.4): the 1.6 SOAP inventory keeps
  its 28 actions.

### Consequences

- Good, because the actions are typed, validated and authorized like any
  other 1.6 action, with no registration call.
- Good, because the protocol answer of an implementation that does not use the
  extensions is unchanged: a session without a handler still answers
  `NotImplemented`.
- Bad, because a whitepaper action sent in the wrong direction is now refused
  by `authorizeAction` as `direction-not-allowed` (`NotSupported`) instead of
  `unknown-action` (`NotImplemented`).
- Bad, because `ActionName<"1.6">` grows by 11 names, and a `defineAction`
  registration under one of them on a 1.6 validator now throws a `TypeError`.
- Bad, because `/validation/v16` loads 78 schemas instead of 56.

### Confirmation

`scripts/provenance.mjs --check` and the deep audit verify the supplement's
digests, and a provenance test keeps the core and whitepaper manifest entries
apart. `scripts/generate-model.mjs --check` fails on stale output and refuses a
schema from an undeclared archive. A fixture per whitepaper action in the
validation matrix, authorization tests in both directions and type tests on
`CallAction`, `RequestOf` and `ResponseOf` cover the catalog.

## Pros and Cons of the Options

### Fold the whitepaper actions into the 1.6 JSON catalog

- Good, because users get typed and validated actions with no wiring.
- Good, because the provenance, generation and validation paths stay the ones
  every other version uses.
- Bad, because the 1.6 catalog, its types and its schema set grow for users
  who never use the extensions.

### Ship them as opt-in prebuilt `defineAction` registrations

- Good, because the 1.6 core catalog stays strictly untouched.
- Bad, because it needs a manifest partition, a 13th package entry point,
  separate type emission and capability tagging.
- Bad, because every user of the extensions needs two wiring calls.

## More Information

See [normative provenance](../normative-provenance.md) for the supplement
layout and audit, and [validation](../validation.md) for the code tables.
