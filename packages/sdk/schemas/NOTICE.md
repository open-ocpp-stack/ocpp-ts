# Open Charge Alliance JSON schemas

The files under `v16/`, `v201/` and `v21/` are the official OCPP JSON schemas
published by the Open Charge Alliance, copied byte for byte from the pinned
archives in [sources.json](../provenance/sources.json). They are not modified:
line endings, whitespace and the absence of a final newline are kept as
published. [manifest.json](manifest.json) records the SHA-256 of every file,
its source archive, inner archive and archive member.
`scripts/audit-oca-sources.py --extract-schemas` regenerates them from the
verified archives.

## OCPP 1.6 Edition 2

Open Charge Alliance, protocol specification copyright 2010–2017. The 56 JSON
schemas of the 28 core actions, under `v16/`, come from the 2025-04 archive snapshot
(`OCPP_1.6_documentation/schemas/json/`) of the
[all-files archive](https://openchargealliance.org/download/7b06ab293c68fb6b4f4ae0960e502579c1c5516aa2b7acf0fdcedba585b9ea7f).
The schema files carry no per-file license statement.

## OCPP 1.6 Security Whitepaper Edition 4

Open Charge Alliance, "Improved security for OCPP 1.6-J", Edition 4 dated
2026-02-05, copyright 2026, made available under
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/). The 22 JSON
schemas of its 11 actions, also under `v16/`, come from `JSON_schemas.zip`
(directory `schema/`) of the
[whitepaper archive](https://openchargealliance.org/download/cd0eabc67e9b6ef5b6df2367f94bb3dd88b4898c5a2b90de5a1f794e077eaac9).
The schema files carry no per-file license statement.

## OCPP 2.0.1 Edition 4

Open Charge Alliance, edition copyright 2010–2025. The 128 JSON schemas come
from the 2020-03-31 Part 3 JSON schemas (`OCPP-2.0.1_part3_JSON_schemas.zip`)
of the
[edition archive](https://openchargealliance.org/download/caaab79c63336ff203104d9940c8eba29adb7d324c384e0578f7f3b7265e03ac).
The schema headers identify their release without an equivalent per-file
license statement.

## OCPP 2.1 Edition 2

Open Charge Alliance, edition copyright 2010–2025. The 181 JSON schemas come
from the 2025-01-23 Part 3 JSON schemas (`OCPP-2.1_part3_JSON_schemas.zip`) of
the
[edition archive](https://openchargealliance.org/download/f6531d9fc45e3603186edb68e78b11c281b260f71af967330aaa611bda4888da).
Each file carries the
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) notice.

## Redistribution

The cited OCA specifications and errata carry
[CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/) notices. The
schemas are redistributed verbatim with this attribution. Generated TypeScript
types do not copy the schema `description` text.
