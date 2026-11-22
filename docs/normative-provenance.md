# Normative provenance

[sources.json](../packages/sdk/provenance/sources.json) pins the official OCA
archives, selected inner files and their SHA-256 values. The OCA download index
lists the releases. These digests are the project's fingerprints of the OCA
downloads retrieved on 2026-11-21.

| OCPP edition    | JSON schema snapshot      | Errata in the manifest                    | SOAP inventory                              |
| --------------- | ------------------------- | ----------------------------------------- | ------------------------------------------- |
| 1.6 Edition 2   | 2025-04 archive snapshot  | General and JSON 2025-04, SOAP 2019-12-04 | CentralSystem and ChargePoint service WSDLs |
| 2.0.1 Edition 4 | 2020-03-31 Part 3 archive | 2026-09 bundle with separate ZIP pin      | —                                           |
| 2.1 Edition 2   | 2025-01-23 Part 3 archive | 2026-09 bundle with separate ZIP pin      | —                                           |

The 1.6 release also pins the OCPP 1.6 Security Whitepaper Edition 4
(2026-02-05) as a supplement (`securityWhitepaper` in the manifest): its own
archive, whitepaper PDF and inner `JSON_schemas.zip`. Its 22 JSON schemas add
11 actions to the 1.6 JSON binding, for 39 in total. The whitepaper covers
OCPP 1.6-J only and publishes no WSDL, so the 1.6 SOAP inventory keeps its 28
actions. The Edition 4 schemas are byte-identical to the Edition 3 ones.

The two 2.x edition readmes retain the earlier Part 3 schema snapshots. The
2026-09 2.x errata describe corrections to requirements and test cases without
changes to the message schemas. The 1.6 JSON 2025-04 errata accompanied updated
JSON schema files in the 1.6 archive.

## Reading the matrix

[capabilities.json](../packages/sdk/provenance/capabilities.json) groups outgoing
standard actions by version, binding, sender role and message type.
[inventory.json](../normative/inventory.json) records the action identifiers
observed in the pinned JSON schema filenames and 1.6 WSDL port operations.
[directions.json](../normative/directions.json) assigns sender and receiver roles
using the relevant initiator sections, WSDL services, message descriptions and
functional use cases. The generator requires a reviewed direction for every
inventoried action and a matching inventory entry for every rule.

- 1.6 uses the initiators from Edition 2 sections 4 and 5 for JSON and exposes
  requests and responses using the receiving service's WSDL for SOAP. The
  whitepaper actions take their senders from the message definitions in
  chapter 5 of the whitepaper.
- `CALLRESULT` rows reverse the corresponding `CALL` direction. For JSON,
  `CALLERROR` uses the same response direction, and 2.1 `CALLRESULTERROR` uses
  the original call direction. The wire error and response frames refer to
  the original action by correlation ID. SOAP uses `CALL` and `CALLRESULT` as
  labels for WSDL inputs and outputs.
- 2.1 `NotifyPeriodicEventStream` goes from the station to the CSMS as `SEND`
  without a response. Part 2 use case N15 and message definition 1.54 describe
  that exchange.
- The 2.x firmware publishing actions follow L03 and L04. L03.FR.01 assigns
  `PublishFirmwareStatusNotification` to the Local Controller. The Part 2
  message description also calls that sender a Charging Station. The rule
  uses the explicit actor from the firmware publishing requirements.

The matrix describes protocol operations. SDK implementation coverage, optional
features, vendor extensions, routing topologies and conformance evidence are
tracked separately.

## Reproduce or update

1. From a clean checkout, run `python3 scripts/audit-oca-sources.py`. The audit
   fetches the pinned ZIPs, verifies full and inner SHA-256 values and compares
   the extracted action inventories. It also verifies that the separate 2.x
   errata PDFs exactly match the copies in the edition archives, and verifies
   the supplementary archives of a release, such as the 1.6 security
   whitepaper, with the same outer and inner digest checks.
2. For an offline archive audit, save the downloaded ZIPs outside the
   checkout using the manifest's `file` names. Pass that directory as
   `--archive-dir`.
3. To update a release, verify the publisher, archive members, notices and
   edition readme. Update the manifest with the new URLs and SHA-256 values,
   then regenerate the inventory with the audit's `--write` option and the
   vendored schemas with `--extract-schemas packages/sdk/schemas`. Review
   action changes against the new specification and errata, and update the
   direction rules and notice.
4. Run `mise exec -- node scripts/provenance.mjs --write`, format the generated
   JSON with `mise exec -- bun run vp fmt packages/sdk/provenance normative`,
   and run `mise exec -- bun run check`. The build repeats the local manifest,
   notice and matrix checks.

## Vendored JSON schemas

[packages/sdk/schemas](../packages/sdk/schemas/NOTICE.md) holds the official
JSON schemas of the three releases, byte for byte as published, under `v16/`,
`v201/` and `v21/`. Its `manifest.json` records the repository path, SHA-256,
size, version, source archive with its SHA-256, inner archive with its SHA-256
(the 2.x Part 3 archives and the whitepaper's `JSON_schemas.zip`), and archive
member of every file. The 1.6 directory holds the 56 core schemas and the 22
whitepaper schemas; the manifest's `archive` field tells them apart. `provenance.mjs --check`
verifies the files against the manifest offline: no unlisted file, no missing
file, no changed digest. The archive audit also compares the manifest with the
files in the pinned archives. `.gitattributes` disables line-ending conversion
for the directory, and `vite.config.ts` keeps the schemas out of formatting and
linting.

To update them, extract the schemas from the verified archives into the
directory, then review the diff and run the checks:

```sh
python3 scripts/audit-oca-sources.py --archive-dir <dir> --extract-schemas packages/sdk/schemas
```

The extraction verifies every archive and inner archive digest before it
writes a file, checks the expected schema count per release (supplements
included), and refuses two archives that publish the same schema file. Remove
schemas a release no longer publishes by hand; the offline check reports them.

[NOTICE.md](../packages/sdk/provenance/NOTICE.md) describes the notices and
artifact review policy. From M1, the package ships types generated from the
official JSON schemas without their `description` text, with the per-version
schema attribution in that notice. It also ships the schemas themselves,
copied verbatim, with their manifest and attribution notice, for runtime
validation.
Keep source archives, specification and errata documents, and WSDLs outside the
repository and the package.
