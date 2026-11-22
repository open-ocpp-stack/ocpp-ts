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

## OCPP 2.0.1 Edition 4

Open Charge Alliance, edition copyright 2010–2025 and September 2026 errata
copyright 2010–2026. The edition archive includes the March 2020 Part 3 JSON
schemas. The official readme records that the Part 3 schemas were unchanged
when the other parts moved to Edition 4.

## OCPP 2.1 Edition 2

Open Charge Alliance, edition copyright 2010–2025 and September 2026 errata
copyright 2010–2026. The official archive includes the January 2025 Part 3 JSON
schemas. The official readme records that the Part 3 schemas were unchanged
when the other parts moved to Edition 2.

## Redistribution

The cited OCA specifications and errata carry
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) notices.
The 1.6 WSDLs and 2.1 schemas also carry that notice in their files. The 2.0.1
schema headers identify their release without an equivalent per-file license
statement. The Apache-2.0 license covers the original SDK code.

The distributed matrix is an independently structured index of protocol facts,
including versions, bindings, action identifiers, message types and directions.
The package ships the source manifest, that matrix and this notice. From M1,
the repository also carries the official JSON schemas, copied verbatim with
their attribution in [schemas/NOTICE.md](../schemas/NOTICE.md), and may ship
them with TypeScript types generated from them. Generated types do not copy
the schema `description` text. ZIPs, specification and errata documents and
WSDLs stay out of the repository and the package. Any other artifact requires
an artifact-specific redistribution review before inclusion. Review the
upstream terms and notices and obtain permission where needed.
