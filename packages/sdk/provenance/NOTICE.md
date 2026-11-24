# Attribution of the OCPP sources

The project publishes the source manifest and capability matrix to identify the
protocol facts they index and their sources. See the
[Open Charge Alliance download index](https://openchargealliance.org/my-oca/ocpp/)
and the exact files and SHA-256 values in [sources.json](sources.json).
The Open Charge Alliance publishes every archive cited here. It is also named
as the copyright holder of the OCPP 1.6, 2.0.1 and 2.1 material. The OCPP 1.2
and 1.5 material carries copyright notices of e-laad.nl and Logica instead.

## OCPP 1.2

The specification (`OCPP 1.2 specification.pdf.pdf`) carries the notice
"Current copyright e-laad.nl 2010, 2011, 2012", followed by "All rights
reserved." and the statement that it "may not be reprinted, reproduced, copied
or utilized in whole or in part by any means […] without the prior written
consent of e-laad.nl". Its title page reads "Document Version Draft for
working group", "Document Status DRAFT" and "Document Release Date 6-1-2012",
while its version history stops at version 1.2, dated 21.02.2011. The Open
Charge Alliance publishes this document as the OCPP 1.2 specification.

Both WSDLs (`CentralSystemService.wsdl.wsdl` and
`ChargePointService.wsdl.wsdl`) carry the notice "Copyright Logica 2010",
followed by "All rights reserved." and the same kind of prohibition, "without
the prior written consent of Logica".

None of the three files carries an Open Charge Alliance copyright notice or a
CC BY-ND notice. They come from the
[OCPP 1.2 archive](https://openchargealliance.org/download/8f974cb33e065b2ac8f7b3a5cab9d09ee2e5977be2f0cef9ebeb3a44e13311fb).
The repository and the package carry 36 JSON schemas that this project derives
from the two WSDLs, in `derived-schemas/v12/` of the package, and TypeScript
types generated from these schemas: see "Redistribution" below for their status.
The package also ships the manifest entry of the archive and the independently
structured index of the version, bindings, action identifiers and directions.

## OCPP 1.5

The specification (`OCPP 1.5 Specification.pdf`) carries the same e-laad.nl
notice and prohibition as the OCPP 1.2 one. Its title page reads "Document
Version 1.5", "Document Status FINAL" and "Document Release Date 8-6-2012".

Both WSDLs (`OCPP_CentralSystemService_1.5_FINAL.wsdl.wsdl` and
`OCPP_ChargePointService_1.5_FINAL.wsdl.wsdl`) carry the notice "Copyright
e-laad.nl. Free to use without modifications." Their headers read "Version 1.5
draft for approval (1.5 RC4)", although the file names say FINAL.

None of the three files carries an Open Charge Alliance copyright notice or a
CC BY-ND notice. They come from the
[OCPP 1.5 archive](https://openchargealliance.org/download/5082cb08bfcb786d7e2e14d38d94ca96b56469db10b87667cd3cbfcfbc5d14f4).
The repository and the package carry 48 JSON schemas that this project derives
from the two WSDLs, in `derived-schemas/v15/` of the package, and TypeScript
types generated from these schemas: see "Redistribution" below for their status.
The package also ships the manifest entry of the archive and the independently
structured index of the version, bindings, action identifiers and directions.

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

The OCPP 1.2 and 1.5 sections above state the notices of those files. Their
wording differs from the notices below, and none of those files carries a CC
BY-ND notice.

The OCPP 1.2 and 1.5 JSON schemas are derived by this project and are not Open
Charge Alliance schemas. They copy from the WSDLs the names, enumeration
literals, types, cardinality and lengths of the messages, and not the files,
their comments or their documentation text. One property, `connectorId` of the
1.2 RemoteStartTransaction request, comes from the 1.2 specification instead.
The project claims no OCA conformance and no interoperability for them, and
the Apache-2.0 license of the SDK does not relicense the upstream material.
Their redistribution review is recorded in
`docs/decisions/0008-derived-json-binding-for-ocpp-12-and-15.md` of the
repository. The project has not cleared their redistribution under the notices
above; the maintainer accepted this residual risk on 2026-11-23. The package
ships these schemas in `derived-schemas/`, with their manifest and their own
notice, and the TypeScript types generated from them.

The generated validation modules of OCPP 1.2 and 1.5 also carry 45 rules for the
points where a specification and its WSDLs disagree. Each rule holds an id, an
action, a message kind, and the document and section it cites. 44 of them hold
the path of one field and one numeric limit on it, a maximum length or a lower
bound. The last one names the property that only the 1.2 specification has.
These limits, the names of their fields and the section numbers are read from
the OCPP 1.2 and 1.5 specifications, whose e-laad.nl notice, "All rights
reserved.", is quoted above. The rules copy no text of these specifications. The
review above covers them: the project has not cleared their redistribution
either, and the maintainer decided on 2026-11-23 to ship them with the same
residual risk.

The cited OCPP 1.6, 2.0.1 and 2.1 specifications and errata carry
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) notices.
The 1.6 WSDLs and 2.1 schemas also carry that notice in their files. The 2.0.1
schema headers identify their release without an equivalent per-file license
statement. The Apache-2.0 license covers the original SDK code.

The distributed matrix is an independently structured index of protocol facts,
including versions, bindings, action identifiers, message types and directions.
The package ships the source manifest, that matrix and this notice. From this
release, it also ships TypeScript types generated from the official OCPP 1.6,
2.0.1 and 2.1 JSON schemas attributed above. Generated types do not copy the
schema `description` text. The package also ships these official schemas
themselves, copied verbatim with their manifest and their own attribution
notice, for runtime validation. ZIPs, specification and errata documents and
WSDLs stay out of the repository and the package. Any other artifact requires
an artifact-specific redistribution review before inclusion. Review the
upstream terms and notices and obtain permission where needed.
