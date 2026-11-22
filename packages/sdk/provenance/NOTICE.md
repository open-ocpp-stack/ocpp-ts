# Open Charge Alliance attribution

The project publishes the source manifest and capability matrix to identify the
protocol facts used in the SDK. See the
[Open Charge Alliance download index](https://openchargealliance.org/my-oca/ocpp/)
and the exact files and SHA-256 values in [sources.json](sources.json).

## OCPP 1.6 Edition 2

Open Charge Alliance, protocol specification copyright 2010–2017. The OCPP-J
and OCPP-S specifications, errata sheets and WSDLs carry Open Charge Alliance
notices. The all-files archive includes the April 2025 general and JSON errata,
the December 2019 SOAP errata and the updated JSON schemas.

The generated OCPP 1.6 types of the 28 core actions derive from the 56 JSON
schemas in the 2025-04 archive snapshot
(`OCPP_1.6_documentation/schemas/json/`) of the
[all-files archive](https://openchargealliance.org/download/7b06ab293c68fb6b4f4ae0960e502579c1c5516aa2b7acf0fdcedba585b9ea7f).
The schema files carry no per-file license statement.

## OCPP 1.6 Security Whitepaper Edition 4

Open Charge Alliance, "Improved security for OCPP 1.6-J", Edition 4 dated
2026-02-05, copyright 2026. The whitepaper is made available under
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/). It applies to
OCPP 1.6-J only and defines no SOAP binding.

The generated OCPP 1.6 types of the 11 whitepaper actions derive from the 22
JSON schemas (`JSON_schemas.zip`, directory `schema/`) of the
[whitepaper archive](https://openchargealliance.org/download/cd0eabc67e9b6ef5b6df2367f94bb3dd88b4898c5a2b90de5a1f794e077eaac9).
The schema files carry no per-file license statement.

## OCPP 2.0.1 Edition 4

Open Charge Alliance, edition copyright 2010–2025 and September 2026 errata
copyright 2010–2026. The edition archive includes the March 2020 Part 3 JSON
schemas. The official readme records that the Part 3 schemas were unchanged
when the other parts moved to Edition 4.

The generated OCPP 2.0.1 types derive from the 128 JSON schemas of the
2020-03-31 Part 3 JSON schemas (`OCPP-2.0.1_part3_JSON_schemas.zip`) of the
[edition archive](https://openchargealliance.org/download/caaab79c63336ff203104d9940c8eba29adb7d324c384e0578f7f3b7265e03ac).
The schema headers identify their release without an equivalent per-file
license statement.

## OCPP 2.1 Edition 2

Open Charge Alliance, edition copyright 2010–2025 and September 2026 errata
copyright 2010–2026. The official archive includes the January 2025 Part 3 JSON
schemas. The official readme records that the Part 3 schemas were unchanged
when the other parts moved to Edition 2.

The generated OCPP 2.1 types derive from the 181 JSON schemas of the
2025-01-23 Part 3 JSON schemas (`OCPP-2.1_part3_JSON_schemas.zip`) of the
[edition archive](https://openchargealliance.org/download/f6531d9fc45e3603186edb68e78b11c281b260f71af967330aaa611bda4888da).
Each file carries the
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) notice.

## Redistribution

The cited OCA specifications and errata carry
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) notices.
The 1.6 WSDLs and 2.1 schemas also carry that notice in their files. The 2.0.1
schema headers identify their release without an equivalent per-file license
statement. The Apache-2.0 license covers the original SDK code.

The distributed matrix is an independently structured index of protocol facts,
including versions, bindings, action identifiers, message types and directions.
The package ships the source manifest, that matrix and this notice. From this
release, it also ships TypeScript types generated from the official JSON
schemas attributed above. Generated types do not copy the schema
`description` text. The package also ships the schemas themselves, copied
verbatim with their manifest and their own attribution notice, for runtime
validation. ZIPs, specification and errata documents and
WSDLs stay out of the repository and the package. Any other artifact requires
an artifact-specific redistribution review before inclusion. Review the
upstream terms and notices and obtain permission where needed.
