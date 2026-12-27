---
status: "accepted"
date: 2026-11-23
decision-makers: Julien Herr
---

# Derive the JSON binding of OCPP 1.2 and 1.5 from the pinned WSDLs

## Context and Problem Statement

Issue #85 adds OCPP 1.2 and 1.5 models and JSON payload validation. The pinned
Open Charge Alliance (OCA) archives of these versions hold a specification and
two SOAP WSDLs each. The 1.5 archive also holds a technical description and a
service stub archive. Their member lists, nested archives included, show no JSON
schema. Where do the JSON payload schemas of 1.2 and 1.5 come from, and what may
the project say about them?

The sources establish the following:

- The OCPP-J 1.6 specification lists `ocpp1.2` and `ocpp1.5` next to `ocpp1.6`
  (J16 §3.1.2, Table 1) and adds: "Since the JSON over WebSocket solution is
  independent of the actual message content the solution can be used for older
  OCPP versions as well. Please keep in mind that in these cases the
  implementation should preferably also maintain support for the SOAP based
  solution to be interoperable." It gives no payload schema for them. Its
  version history contains "remove JSON schema for 1.5" and "Added 1.5 json
  schema"; the pinned archives contain no 1.5 JSON schema.
- The [IANA WebSocket subprotocol registry](https://www.iana.org/assignments/websocket/subprotocol-name.csv)
  (read 2026-11-23) lists `ocpp1.2` ("OCPP 1.2") with the reference
  `http://www.gir.fr/ocppjs/ocpp_srpc_spec.shtml`, and `ocpp1.5` ("OCPP 1.5")
  with the reference `https://www.openchargealliance.org/downloads/`. The
  registrant of both is Open_Charge_Alliance.
- The GIR SRPC specification behind the first entry (initial version
  2013-02-14) has a [page of 1.5 payloads](https://www.gir.fr/ocppjs/ocpp_1.5.shtml)
  (read 2026-11-23). It is informative here.
- The 1.2 specification is marked "DRAFT" and "6-1-2012", although the OCA
  publishes it as the OCPP 1.2 specification.

## Decision Drivers

- Every schema must trace to pinned bytes, reproducibly and offline.
- The upstream notices differ from those of 1.6 and 2.x and must be stated
  exactly, with the risk they leave.
- The promise that `packages/sdk/schemas/` holds verbatim OCA files stays true
  ([ADR 0003](0003-vendored-oca-schemas-and-generated-types.md)).
- The schemas must fit the keyword subset of the in-house engine
  ([ADR 0004](0004-in-house-json-schema-subset-engine.md)).
- No statement may suggest that the OCA published or endorses the result.

## Considered Options

- Ship schemas derived from the pinned WSDLs
- Ask the OCA and the notice holders first
- Write the schemas by hand
- Copy the GIR 2013 schemas
- Alias both versions to the 1.6 schemas

## Decision Outcome

Chosen option: "Ship schemas derived from the pinned WSDLs", because it is the
only option whose every schema can be regenerated from, and compared with, the
pinned sources of the version it describes.

- `scripts/derive-legacy-schemas.py` writes 36 schemas for 1.2 and 48 for 1.5,
  a request and a response per action, to
  `packages/sdk/derived-schemas/{v12,v15}/`, next to a manifest and a
  [notice](../../packages/sdk/derived-schemas/NOTICE.md).
  `packages/sdk/schemas/` is unchanged.
- The repository carries these files. The npm package ships them with their
  manifest and notice.

### Sources and exception

The WSDL of a version governs its schemas. A field, a length or a numeric bound
that only the specification PDF states is not added. The 1.2 WSDLs declare no
length, so no 1.2 schema has a `maxLength`. The validator checks such lengths
and the lower bounds of `connectorId` as named rules, apart from the schemas
([ADR 0006](0006-strict-validation-and-extension-registries.md#specification-divergences)).

There is one named exception, `1.2-remote-start-transaction-connector-id`:
the 1.2 RemoteStartTransaction request gains an optional `connectorId` of type
`integer`. The 1.2 specification lists it in §6.22 (`int`, cardinality 0..1)
and the WSDL omits it. A rule of the same id as the exception reports or refuses
the property, whatever its value, depending on the level of ADR 0006. The
"connectorId > 0" of the same table is not in the schema. It is a rule apart,
`1.2-remote-start-transaction-request-connector-id`, added on 2026-11-25
([#136](https://github.com/open-ocpp-stack/ocpp-ts/issues/136)): the first
version of this record left it out, which made 0 and 1 give the same result. The
exception is in the `EXCEPTIONS` table of the converter and in the manifest entry
of that file. It fails if a later WSDL pin declares the property.

### Conversion rules

- The converter follows each WSDL operation to its message part, element and
  type, and checks the actions of each service against the inventory. It
  refuses an XSD construct, attribute or facet outside its reviewed grammar
  instead of approximating it.
- `string`, `int`, `boolean`, `dateTime` and `anyURI` become `string`,
  `integer`, `boolean`, `string` with format `date-time` and `string` with
  format `uri`. `decimal` is refused, except in the calibration below.
  `enumeration` becomes `enum` and `maxLength` is kept.
- The JSON types do not have the value space of the XSD ones
  ([XML Schema Part 2](https://www.w3.org/TR/2004/REC-xmlschema-2-20041028/)).
  `integer` drops the range of `int`, -2147483648 to 2147483647 (§3.3.17).
  `date-time` refuses a `dateTime` with no time zone or at hour 24 (§3.2.7.1),
  and `uri` refuses a relative `anyURI` (§3.2.17). The converter keeps the
  mapping of the official 1.6 schemas, and no rule of ADR 0006 adds the range.
  This list is not exhaustive.
- A sequence becomes an object with `additionalProperties: false`. An element
  is required unless it has `minOccurs="0"`, since the XSD default is 1.
- `maxOccurs="unbounded"` becomes an array. `minItems` and `maxItems` are never
  emitted, so any bound they would carry is refused: a `minOccurs` above 1 or a
  finite `maxOccurs` other than 1. A required array may be empty.
- Simple content becomes an object with a required string property `value` and
  one property per attribute, required only if its `use` is `required`.
- 1.5 declares `DataTransfer` in both services. Both must derive to the same
  bytes.
- Schemas are inline draft-04 in XSD order, with no `title`, `id` or
  `description`.

JSON keys are the XSD names. A 1.5 MeterValues request therefore nests
`values[].value[].value`, where the GIR page nests `values[].values[].value`.
Accepting the GIR spelling is left to the application: since
[ADR 0014](0014-opt-in-compatibility-profiles.md), a compatibility profile can define the
rename, and no session of 1.5 runs it.

### Frames

The JSON frames of 1.2 and 1.5 follow OCPP-J 1.6 Edition 2: the frame envelope,
the message types, the limit on the message id, the error codes with their 1.6
spellings (`FormationViolation`, `OccurenceConstraintViolation`) and the
response owed to a frame the decoder refuses.

- This is the project's choice. It is anchored on J16 §3.1.2, quoted above, and
  no pinned source specifies it for 1.2 or 1.5.
- The 1.2 and 1.5 rows of the codec tables are the 1.6 row, so the decoder and
  the encoder have no branch for these versions.
- The message id keeps the 1.6 rule, a non-empty string of at most 36
  characters (J16 §4.1.4). The informative
  [GIR specification](https://www.gir.fr/ocppjs/ocpp_srpc_spec.shtml) (read
  2026-11-23) limits it to 36 letters and digits (`[0-9A-Za-z]`). The codec
  does not restrict the characters.
- Sessions do not negotiate these versions in this change: `ProtocolProfile`
  names neither.

### Evidence for the mapping

`scripts/calibrate_legacy_schemas.py` applies the converter to the pinned 1.6
WSDLs and compares the result with the 56 official 1.6 core schemas, ignoring
annotations and the order of sets. The only differences are in a closed list,
of which an unused entry also fails:

- `meterValue` is required in the official MeterValues request and has
  `minOccurs="0"` in the WSDL;
- the official schemas also accept the unit "Celcius";
- the official schemas put `multipleOf` on `limit` and `minChargingRate`, where
  the converter drops `fractionDigits`;
- the official schemas put `additionalProperties: false` on string
  enumerations, where it has no effect ([JSON Schema draft-04 validation
  §4.1](https://www.ietf.org/archive/id/draft-fge-json-schema-validation-00.txt)).

This shows that, apart from these differences, the rules that the 1.6 WSDLs
exercise reproduce the published OCA mapping for 1.6. It shows neither that the
mapping is correct for 1.2 or 1.5 nor that any implementation of them uses it.

The 1.6 WSDLs contain no `simpleContent`, `extension`, `attribute` or anonymous
`complexType`, so the calibration covers neither the rule that maps a 1.5
MeterValue `value` to an object of `value` and its attributes, which rests on
the XSD names and on the maintainer's decision only, nor the refusals.

### Redistribution review

The upstream files carry these notices:

| Source                     | Notice                                                                                                                                                                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.2 WSDLs                  | "Copyright Logica 2010" and "All rights reserved. This document is protected by international copyright law and may not be reprinted, reproduced, copied or utilised in whole or in part by any means including electronic, mechanical, or other means without the prior written consent of Logica." |
| 1.5 WSDLs                  | "Copyright e-laad.nl. Free to use without modifications."                                                                                                                                                                                                                                            |
| 1.2 and 1.5 specifications | "Current copyright e-laad.nl 2010, 2011, 2012", "All rights reserved." and the prohibition quoted in the [attribution notice](../../packages/sdk/provenance/NOTICE.md)                                                                                                                               |

- The derived schemas copy from the WSDLs the names of actions, properties and
  attributes, enumeration literals, types, cardinality and lengths. From the
  specifications they take the one property of the named exception.
- The divergence rules of
  [ADR 0006](0006-strict-validation-and-extension-registries.md#specification-divergences)
  carry more material read from the two specifications, which are under the
  third notice of the table. Each of the 46 rules (25 for 1.2, 21 for 1.5)
  holds an id, an action, a message kind, and the document and section it cites.
  45 hold the path of one field and one numeric limit on it, a maximum length or
  a lower bound, read from that section. The rule of the named exception names
  its property in the id and lists the other property of the message, which the
  WSDL has too. The rules copy no text of the specifications. They are in
  `normative/legacy-divergences.json` in the repository, and the package ships
  them in the generated modules of `./validation/v12` and `./validation/v15`.
- The derived schemas do not copy the files, their comments or their
  documentation text. No archive, WSDL or PDF is in the repository or the
  package.
- The Apache-2.0 license of the SDK does not relicense upstream material.

The project has not cleared the redistribution of the derived schemas or of the
divergence rules under these notices, and this record draws no legal conclusion.
The maintainer decided on 2026-11-23 to ship both and accepted the same residual
risk for both.

On 2026-12-27, before the repository became public, the maintainer confirmed that both
are published with it, and that the question is reviewed if someone objects.

### Consequences

- Good, because every 1.2 and 1.5 schema is regenerated and compared with
  digest-pinned sources.
- Good, because a source construct nobody reviewed fails the conversion.
- Good, because 1.2 and 1.5 frames use the codec of 1.6, with no second set of
  rules to maintain.
- Bad, because the redistribution risk stated above is accepted, not resolved.
- Bad, because the binding is the project's own: a peer may follow the GIR
  page, the lengths and bounds of the specification, another mapping or other
  frame rules. The project claims neither OCA conformance nor interoperability.
  #90 tracks a replay against SteVe.
- Bad, because the converter, its exception and the calibration are ours to
  maintain.

### Confirmation

`scripts/provenance.mjs --check` verifies the directory offline: digests, sizes,
source WSDLs, the exception and unlisted files. The `derived-schemas` job of the
deep workflow runs the converter tests, compares the files with the pinned WSDLs
and runs the calibration. A schema test compiles every derived schema with the
engine. The wire tests run the 1.6 rows on 1.2, 1.5 and 1.6, and a test checks
that the 1.2 and 1.5 tables are the 1.6 objects.

## Pros and Cons of the Options

### Ship schemas derived from the pinned WSDLs

- Good, because it is reproducible, and checked against the pinned sources.
- Good, because the rules that the 1.6 WSDLs exercise are calibrated on a version
  that has both forms. The 1.5 MeterValue `value` mapping and the refusals are
  not.
- Bad, because redistribution is not cleared with the notice holders.
- Bad, because constraints only the specifications state are missing from the
  schemas. ADR 0006 has rules for some of them, the string lengths and the lower
  bounds of `connectorId`.

### Ask the OCA and the notice holders first

- Good, because an answer could settle the redistribution question.
- Bad, because the notices name e-laad.nl and Logica, so an answer from the OCA
  alone may not settle it.
- Bad, because #85 would wait on answers the project does not control.

### Write the schemas by hand

- Good, because no converter is needed.
- Good, because fields and lengths of the specifications could be included.
- Bad, because 84 files would have no verifiable link to their source.
- Bad, because the same names and literals would be copied from the same
  sources.

### Copy the GIR 2013 schemas

- Good, because the IANA entry of `ocpp1.2` refers to the GIR specification.
- Bad, because no copyright or license notice was found on its pages.
- Bad, because they are a third source to pin, and `values[].values[].value`
  differs from the WSDL names.

### Alias both versions to the 1.6 schemas

- Good, because no new file is needed.
- Bad, because the payloads differ: 1.6 MeterValues uses `meterValue` and
  `sampledValue`, 1.5 uses `values` and `value`.
- Bad, because it would present 1.6 schemas as those of other versions, whose
  sources list 18 and 24 actions instead of 28.

## More Information

See [normative provenance](../normative-provenance.md#derived-json-schemas) for
the commands. Section references use the abbreviations of the
[OCPP-J codec](../ocpp-j-codec.md).

Note (2026-11-28): #184 later added 1.2 and 1.5 JSON session profiles, on the
memory link only. See [Sessions](../legacy-ocpp-json.md#sessions).
