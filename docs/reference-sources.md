# Reference sources

This guide tells developers and coding agents which OCPP sources may be used
for the SDK's models, validation, framing, RPC, interoperability and security,
and for what. It is not a directory of e-mobility resources.

The OCA publications define the normative rules.
[sources.json](../packages/sdk/provenance/sources.json) only selects and pins
the editions, errata and artifacts the SDK follows: it is not a specification,
and no other file or source may select them.
[Normative provenance](normative-provenance.md) describes its contents and how
to verify or update them. This guide changes neither.

## Order of evidence

1. **Official OCA publications, as pinned**: the edition, its errata, its
   schema or WSDL, and the section.
2. **Searchable mirrors** of OCA documents.
3. **Explanatory guides**.
4. **Experimental proposals**.

- Levels 2 to 4 help to find or understand a passage. They never establish a
  rule, a type, a validator or a conformance claim.
- Level 1 wins a disagreement. Report the disagreement; do not settle it
  silently.
- Cite level 1 with the abbreviations of the [OCPP-J codec](ocpp-j-codec.md),
  for example `E201 §4.2`.
- The specification PDFs are not in the repository. To check a claim, download
  the archive from its manifest URL outside the checkout, compare its SHA-256,
  and read the pinned document. Otherwise label the claim as unverified. Do not
  cite a section from memory or from a mirror.
- A citation the repository already holds may be repeated only for the same
  statement, version, edition and errata revision, with a link to where it
  stands. It does not cover a broader, narrower or neighboring claim, and an
  interpretation next to it is not evidence. The document, commit or pull
  request that introduced it must say that it was checked against the pinned
  document, and the pin must not have changed since. Failing that, the claim is
  unverified until someone opens the document.

## Name the kind of claim

Say which kind a statement is in the code comment, documentation, commit or
review where it appears.

| Kind                      | Evidence to give                                                                                                                        | Consequence in the SDK                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Normative rule            | Pinned edition, section, and errata when one applies, with the requirement level of the text (SHALL, SHOULD, MAY) and its preconditions | Depends on that level, see below                                                                                                                                                      |
| Vendor behavior           | Peer, its version and the observation                                                                                                   | Never a strict default; a candidate for an opt-in [compatibility profile](rpc.md#compatibility). Reference peers are recorded in the [interoperability experiment](interop/README.md) |
| Implementation policy     | The gap in the pinned text, and the choice made                                                                                         | Marked _not specified_ as in the [decoder decisions](ocpp-j-codec.md#decoder-decisions); a [decision record](decisions/README.md) when it shapes the public API                       |
| Unverified interpretation | The source consulted, and the check that is still owed                                                                                  | No type, validator or conformance test may rest on it                                                                                                                                 |

A normative rule is not always mandatory. The key words are those of RFC 2119
(J16 and P4 §1.4; OCPP 1.6 Edition 2 §2.1; P2-201 and P2-21 §2.1.3):

- **Mandatory** (SHALL, MUST, REQUIRED and their negations): strict mode applies
  it, within the rule's preconditions, to the SDK's own behavior and to the peer
  violations its frame, action, payload and session checks can observe.
- **Recommended** (SHOULD, RECOMMENDED): strict mode does not refuse a peer that
  departs from it. The SDK follows it when it is the party addressed. A
  departure is an implementation policy and needs a technically valid reason:
  OCPP 1.6 Edition 2 §2.1 and P2-201 and P2-21 §2.1.3 exclude commercial
  grounds, cost of implementation and likelihood of use.
- **Optional** (MAY, OPTIONAL, and optional features or messages): allowed, not
  imposed. A peer may lack it, and the SDK need not enable it by default. Once a
  party uses it, the mandatory rules on its use apply.

## Sources

Each entry gives the same six fields. The commit of a repository is the one
that was read on its last check.

### OCA releases and errata

- **Purpose**: every normative statement.
- **Trust**: normative (level 1).
- **Versions**: 1.6 Edition 2 with the Security Whitepaper Edition 4, 2.0.1
  Edition 4 and 2.1 Edition 2, with the errata in the
  [edition table](normative-provenance.md#normative-provenance).
- **License**: CC BY-ND 4.0 for the specifications and errata; see the
  [notice](../packages/sdk/provenance/NOTICE.md) for schemas, WSDLs and
  redistribution.
- **Last checked**: 2026-11-21, the `retrievedOn` date of the manifest.
- **Verify**: the [archive audit](normative-provenance.md#reproduce-or-update)
  compares the downloads with the pinned digests.

### SAP charging station simulator documents

[docs at f8e4f62](https://github.com/SAP/e-mobility-charging-stations-simulator/tree/f8e4f62ccfb4db26bf50618f80cda75c9a83e5b7/docs)

- **Purpose**: searching OCPP-J Part 4, the 1.6 OCPP-J and SOAP documents, the
  1.6 Security Whitepaper and the 2.0.1 Part 6 test cases as Markdown.
- **Trust**: unofficial mirror (level 2), produced by document conversion. The
  simulator's own code is one implementation, hence vendor behavior.
- **Versions**: several documents are older than the pins.

  | Document                | Mirror            | SDK pin                               |
  | ----------------------- | ----------------- | ------------------------------------- |
  | 1.6                     | Edition 2         | Edition 2                             |
  | 1.6 Security Whitepaper | Edition 3         | Edition 4                             |
  | 1.6 general, J errata   | 2025-04           | 2025-04                               |
  | 1.6 S errata            | 2019-12-04        | 2019-12-04                            |
  | 2.0.1                   | Edition 3         | Edition 4                             |
  | 2.0.1 errata            | Edition 3 2025-09 | Edition 4 2026-11 (reviewed: 2026-09) |
  | 2.1                     | Edition 1         | Edition 2                             |
  | 2.1 errata              | Edition 1 2025-09 | Edition 2 2026-11 (reviewed: 2026-09) |

- **License**: the repository's `REUSE.toml` declares Apache-2.0 for every
  path, but the OCA documents carry their own CC BY-ND 4.0 notice. Do not copy
  them.
- **Last checked**: 2026-11-23, at the commit above.
- **Verify**: find the passage in the pinned edition, then read that edition's
  errata. Compare names and values with `packages/sdk/schemas/`.

The drift changes answers. Both mirrored 2.x Part 4 documents define
`MessageTypeNotSupported`, and neither mirrored errata mentions it. The pinned
errata deprecate it (E201 §4.2, E21 §4.3). Section numbers drift too: §4.1 of
the mirrored 2.0.1 errata is about the connection URL, while E201 §4.1 is about
unknown message types.

Conversion also alters text: the 2.1 errata mirror contains `Onldle` for the
schema value `OnIdle`, words run together, and figures are links to a
third-party host.

### ocpp.md

[alexeimoisseev/ocpp.md at d0a5b4e](https://github.com/alexeimoisseev/ocpp.md/tree/d0a5b4ea4c19ed9ba4057073c26d90b53400144f)

- **Purpose**: optional orientation on message flows and behavior, and a list
  of questions the specifications leave open.
- **Trust**: explanatory guide (level 3). Its
  [methodology](https://github.com/alexeimoisseev/ocpp.md/blob/d0a5b4ea4c19ed9ba4057073c26d90b53400144f/docs/METHODOLOGY.md)
  separates tables extracted from OCA schemas from prose written by an AI
  model, largely from training data. Take neither as a source of types or
  validators.
- **Versions**: 1.6 Edition 2 without the Security Whitepaper actions, 2.0.1
  without a stated edition, and 2.1 Edition 2. The methodology excludes 2.0.1
  errata.
- **License**: Apache-2.0 for its original content. It does not relicense OCA
  material.
- **Last checked**: 2026-11-23, at the commit above.
- **Verify**: fields against `packages/sdk/schemas/`; behavior against the
  pinned section and errata.

Errors do occur: its 2.0.1 overview lists an error code `FormatViolationError`.
The code is `FormatViolation` (P4-201 §4.3 Table 8).

Its escalation markers ask a question; they do not prove that the specification
is silent.

| Marker             | What to do in this repository                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SPEC-SILENT`      | Check the pinned edition and errata first. If they do answer, it is a normative rule. If they do not, propose an implementation policy and ask a maintainer |
| `VENDOR-DEPENDENT` | Treat as vendor behavior and ask which peer and version show it. Do not hard-code it                                                                        |
| `POLICY-DEPENDENT` | Leave the decision to the application through its handlers or options. Ask a maintainer when the SDK cannot stay neutral                                    |

If the pinned document is not at hand, the answer is an unverified
interpretation. Do not enable the project's "pragmatic" mode here: it picks a
default instead of asking.

### OCPP-SBOM

[OpenChargingTechnology/OCPP-SBOM at 9af2167](https://github.com/OpenChargingTechnology/OCPP-SBOM/tree/9af21671b4061244153a339a5c4be99864cae265)

- **Purpose**: comparing provenance records only.
- **Trust**: secondary, unofficial record. Never a source of pins.
- **Versions**: 2.1 Edition 2 only, as SPDX 2.3 and CycloneDX 1.5.
- **License**: CC0-1.0 for the SBOM files, which grants nothing on the OCA
  documents they describe.
- **Last checked**: 2026-11-23, at the commit above.
- **Verify**: the archive audit against `sources.json`. The bundle SHA-256
  differs from the SDK's archive pin. The cause is not established, so treat
  neither as wrong on that basis; #84 investigates it.

### Signed messages white paper

[SignedMessages at dc8019b](https://github.com/OpenChargingTechnology/Whitepapers/tree/dc8019baec54a68b23897f311e23ec6a562437a3/SignedMessages)

- **Purpose**: telling this proposal apart from the signed messages of OCPP
  2.x.
- **Trust**: experimental proposal (level 4), "Version 0.2, Draft" of
  2026-11-12.
- **Versions**: its own extension. It discusses 2.1 Edition 2 and adds
  elements, such as a `signatures` array and signer roles, that are not part of
  the pinned signed frame.
- **License**: CC BY-SA 4.0. Do not copy its text or test vectors.
- **Last checked**: 2026-11-23, at the commit above.
- **Verify**: P4 §7.1 and §7.2 define the signed CALL and its flattened JWS.
  See [signed messages](ocpp-j-codec.md#signed-messages) for what the codec
  does, and #54 for verification.

## Out of scope

General e-mobility handbooks, cross-protocol agent skills, experimental
transports and charger business logic do not belong in this guide.

## Maintenance

The section citations in this guide were checked on 2026-11-23 against the
pinned documents, after their SHA-256 values.

- When a pin changes, or before relying on a source, read it again and update
  its commit, versions and date. Add a source only with all six fields.
- Link, do not copy: no specification text, PDF or Markdown conversion enters
  the repository.
- No source or agent plugin listed here becomes a runtime or build dependency.
