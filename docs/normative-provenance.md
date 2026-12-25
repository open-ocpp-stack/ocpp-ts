# Normative provenance

[sources.json](../packages/sdk/provenance/sources.json) pins the official OCA
archives, selected inner files and their SHA-256 values. The OCA download index
lists the releases. These digests are the project's fingerprints of the OCA
downloads retrieved on 2026-11-23, except the 2.0.1 and 2.1 bundles and their
errata archives, re-pinned on 2026-12-13.

The OCA republished the 2.0.1 and 2.1 bundles and their separate errata
archives on 2026-12-09
([#342](https://github.com/open-ocpp-stack/ocpp-ts/issues/342)). In both
bundles the specification, OCPP-J specification and Part 3 JSON schemas are
byte-identical to the earlier ones. Every archive carries the 2026-11 errata in
place of 2026-09, which the OCA no longer distributes.

The SDK was first studied against 2026-09, then
[reviewed against 2026-11](#review-of-the-2026-11-errata): every E201 and E21
citation of the code, the tests and the documentation refers to 2026-11.

An errata entry of the manifest holds one or two revisions, and they are not the
same claim:

- `revision` is the downloaded source the audit verifies by SHA-256. It says
  what the OCA publishes, nothing about the SDK.
- `reviewedRevision` is present only while the SDK has not been reviewed against
  `revision` yet, and names the older one it was studied against. No entry has
  one today.

| OCPP edition    | JSON schema snapshot      | Errata in the manifest                    | SOAP inventory                              |
| --------------- | ------------------------- | ----------------------------------------- | ------------------------------------------- |
| 1.2             | —                         | —                                         | CentralSystem and ChargePoint service WSDLs |
| 1.5             | —                         | —                                         | CentralSystem and ChargePoint service WSDLs |
| 1.6 Edition 2   | 2025-04 archive snapshot  | General and JSON 2025-04, SOAP 2019-12-04 | CentralSystem and ChargePoint service WSDLs |
| 2.0.1 Edition 4 | 2020-03-31 Part 3 archive | 2026-11                                   | —                                           |
| 2.1 Edition 2   | 2025-01-23 Part 3 archive | 2026-11                                   | —                                           |

The 1.2 and 1.5 releases pin a specification and two WSDLs. The pinned archives
of these versions hold no JSON schema, OCPP-J specification or errata. Their
SOAP binding is chapter 8 of each specification, "Binding to Transport
Protocol", so neither release declares a `soapSpecification`. Two members of the
1.5 archive are not pinned: `OCPP 1.5 Technical Description.pdf`, a seven-page
functional overview that is not a SOAP specification, and
`OCPP 1.5 stub 0.2.4.zip`, which is not normative.

The documents describe their own status unevenly:

- The 1.2 specification reads "Draft for working group", "DRAFT" and "6-1-2012"
  on its title page, while its version history stops at 1.2 of 21.02.2011. OCA
  publishes it as the OCPP 1.2 specification.
- The 1.5 specification is marked "FINAL" and "8-6-2012". The headers of the two
  1.5 WSDLs read "Version 1.5 draft for approval (1.5 RC4)", in files named
  FINAL.

The manifest pins what OCA publishes and does not settle these differences. The
JSON schemas of these versions are [derived from the WSDLs](#derived-json-schemas).

The 1.6 release also pins the OCPP 1.6 Security Whitepaper Edition 4
(2026-02-05) as a [supplement](#manifest-shape), `security-whitepaper` in the
manifest: its own archive, whitepaper PDF and inner `JSON_schemas.zip`. Its 22
JSON schemas add 11 actions to the 1.6 JSON binding, for 39 in total. The
whitepaper covers OCPP 1.6-J only and publishes no WSDL, so the 1.6 SOAP
inventory keeps its 28 actions. The Edition 4 schemas are byte-identical to the Edition 3 ones.

The two 2.x edition readmes retain the earlier Part 3 schema snapshots. The
2.x errata describe corrections to requirements and test cases without changes
to the message schemas. The 1.6 JSON 2025-04 errata accompanied updated
JSON schema files in the 1.6 archive.

## Review of the 2026-11 errata

Done on 2026-12-25 for
[#344](https://github.com/open-ocpp-stack/ocpp-ts/issues/344), on the pinned
PDFs. The OCA marks the entries that a revision adds with its date in their
title: 4 entries of the 2.0.1 errata and 24 of the 2.1 errata read "(2026-11)".
None changes the SDK:

- **OCPP-J (Part 4).** No new entry, on either edition. §4 holds the entries of
  2026-02, on unknown message types, `MessageTypeNotSupported` and the removal
  of §4.4, and on 2.1 a corrected NotifyPeriodicEventStream example. The errata
  say nothing on duplicated CALLs or the reuse of message ids.
- **Schemas (Part 3).** No entry, on either edition.
- **Part 2.** The new entries are about certificate renewal and contract
  validation (A03, C07), charging schedules (K15, and on 2.1 K01, K16 to K18 and
  Q06), and on 2.1 tariffs (I07, I09), DER control (R01 to R05 and its data
  types) and the `valuesList` of measurand variables. They bind the application
  of the station or of the CSMS. The SDK carries these messages, checks them
  against the unchanged schemas, and implements none of these use cases. No
  requirement that the repository cites is among them.
- **Part 6.** Test cases only: descriptions, a configuration variable and the
  curves of TC_R_108_CS.

| Citation                         | In 2026-11                             |
| -------------------------------- | -------------------------------------- |
| E201 §4.1, §4.2, §4.3            | same section, dated 2026-02            |
| E21 §4.1, §4.3                   | same section, dated 2026-02            |
| E201 §2.3, E21 §2.3 (A00.FR.308) | same section, dated 2026-02            |
| E21 §6.2.35 (TC_I_107_CS)        | now §6.2.37, dated 2026-02, same quote |

- **Limit.** The 2026-09 PDFs can no longer be downloaded, so the two revisions
  were not compared word by word. An older entry changed or removed without a new
  date would go unseen, except in the cited sections, which were read again.
- **Stricter than the schema.** E21 §2.47, of 2026-06, says that
  `pctMaxDischargePower` of `LimitMaxDischargeType` "should be treated as a
  required field". The 2.1 schema keeps it optional, and so does the validator:
  [#398](https://github.com/open-ocpp-stack/ocpp-ts/issues/398) tracks this gap.
- **No conformance claim.** The review shows that these errata require no change to
  the SDK and that its citations hold. It does not establish conformance to
  them, which is for the M6 conformance matrix
  ([#38](https://github.com/open-ocpp-stack/ocpp-ts/issues/38)) to state.

## Manifest shape

`validateSources` in `scripts/provenance.mjs` validates the manifest. The
capability matrix (`--check` and `--write`) and the model generator both run it
before they read anything else from the manifest, so a release or supplement
key that no tool reads is refused instead of ignored.

- A release has exactly the keys `version`, `edition`, `archive`,
  `specification`, `jsonSpecification`, `errata` and `jsonSchema`, and may add
  `soapSpecification`, `soapServices` and `supplements`. The keys of its own
  nested objects, such as `jsonSchema`, are not checked. `errata` has at least
  one entry. An entry has `sha256` and `revision`, may add `path`, `archive`,
  `archivePath` and `reviewedRevision`, and no other key. It names a bundle
  `path`, its own `archive` and `archivePath` (always together), or both; an
  entry with neither is refused. Every path and revision is a non-empty string,
  `archive` has exactly `file`, `url` and `sha256`, and a `reviewedRevision`
  differs from `revision`.
- A release whose version is in `legacyVersions`, that is 1.2 or 1.5, has the
  legacy shape instead: the pinned archives of these versions hold no JSON
  schema or OCPP-J specification, and the manifest names no edition for them. It
  has exactly the keys `version`, `archive`,
  `specification`, `errata` and `soapServices`, and may add
  `soapSpecification`. `archive` has exactly `file`, `url` and `sha256`.
  `errata` may be empty, and each entry has exactly `path`, `sha256` and
  `revision`, so a legacy errata cannot come from a separate archive.
  `specification` and `soapSpecification` have exactly `path` and `sha256`, and
  `soapServices` has exactly `csms` and `station`, each with `path` and
  `sha256`. Any other version needs the keys above, so it cannot leave out
  `edition`.
- The declared releases are exactly those of `reviewedReleases` in
  `scripts/provenance.mjs`, in the same order: version, and edition when the
  release has one. An unreviewed release, a duplicate, a missing one, another
  edition and another order each fail with their own message.
- `supplements` is an array of supplementary OCA archives. An absent field
  means none. Each entry and the objects nested in it have exactly these keys:

  | Key             | Value                                                         |
  | --------------- | ------------------------------------------------------------- |
  | `id`            | kebab-case identifier, unique in the release                  |
  | `title`         | non-empty string, used in the notice heading                  |
  | `edition`       | integer                                                       |
  | `bindings`      | `["json"]`, since a supplement only supplies JSON schemas     |
  | `archive`       | `file`, `url` and `sha256` of the download                    |
  | `specification` | `path` and `sha256` of the document in the archive            |
  | `jsonSchema`    | `path` and `sha256` of the inner archive, and its `directory` |

- The declared supplements are exactly those of `reviewedSupplements` in
  `scripts/provenance.mjs`: version, id and edition. A supplement that is not
  in that list, one that is missing from the manifest and another edition each
  fail with their own message.
- Every archive has an OCA download URL and a SHA-256, and no archive file name
  is declared twice, whether by a release, an errata or a supplement.

The notice check runs with the capability matrix. `NOTICE.md` needs a heading
line `## OCPP <version> Edition <edition>` for every release, or
`## OCPP <version>` when the release has no edition, and
`## OCPP <version> <title> Edition <edition>` for every supplement.

The archive audit also runs alone in CI, so it makes its own checks on every
release before it fetches anything: no unknown release or supplement key, no
required key missing from a legacy release, `csms` and `station` as its only
SOAP services, the exact keys of its archive, errata entries and documents,
`["json"]` as the bindings of a supplement, and no supplement named
`specification`. Its constants must match those of `scripts/provenance.mjs`, so
change both together:

| `audit-oca-sources.py`         | `provenance.mjs`                                 |
| ------------------------------ | ------------------------------------------------ |
| `RELEASE_KEYS`                 | `requiredReleaseKeys` plus `optionalReleaseKeys` |
| `LEGACY_VERSIONS`              | `legacyVersions`                                 |
| `REQUIRED_LEGACY_RELEASE_KEYS` | `requiredLegacyReleaseKeys`                      |
| `OPTIONAL_LEGACY_RELEASE_KEYS` | `optionalLegacyReleaseKeys`                      |
| `LEGACY_ARCHIVE_KEYS`          | `archiveKeys`                                    |
| `LEGACY_DOCUMENT_KEYS`         | `documentKeys`                                   |
| `LEGACY_ERRATA_KEYS`           | `legacyErrataKeys`                               |
| `SUPPLEMENT_KEYS`              | `supplementKeys`                                 |
| `SOAP_RECEIVERS`               | `soapReceivers`                                  |
| `DERIVED_JSON_ORIGIN`          | `derivedJsonOrigin`                              |

A test of `scripts/provenance.test.mjs` compares the Python and JavaScript
values, without running the audit.

## Reading the matrix

[capabilities.json](../packages/sdk/provenance/capabilities.json) groups outgoing
actions by version, binding, sender role and message type.
[inventory.json](../normative/inventory.json) records the action identifiers
observed in the pinned JSON schema filenames and 1.2, 1.5 and 1.6 WSDL port
operations.
[directions.json](../normative/directions.json) assigns sender and receiver roles
using the relevant initiator sections, WSDL services, message descriptions and
functional use cases. The generator requires a reviewed direction for every
inventoried action and a matching inventory entry for every rule.

- 1.2 and 1.5 take their directions from the WSDL portTypes only: the operations
  of `CentralSystemService` go from the station to the CSMS, and those of
  `ChargePointService` from the CSMS to the station. 1.5 lists `DataTransfer` in
  both services, 1.2 in neither. The JSON binding of these versions is derived
  by this project ([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)),
  not taken from an OCA file. It has the actions and the routes of their SOAP binding,
  and the generator refuses any difference between the two.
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
tracked separately. In particular, the 1.2 and 1.5 SOAP bindings in the matrix
are protocol facts only, and the JSON bindings of these versions are derived
from them. For these JSON bindings, the SDK offers model types, the codec,
payload validation and [sessions](legacy-ocpp-json.md#sessions) over the memory
link and over WebSocket, as the `ocpp1.2` and `ocpp1.5` subprotocols of J16
§3.1.2, which names the tokens and no binding. Their
[replay against SteVe](interop/legacy-json.md) ([#90](https://github.com/open-ocpp-stack/ocpp-ts/issues/90))
records the differences it found; it is no conformance claim.

### Origins

Every binding of the inventory and of the matrix carries an `origins` object:
the actions of the binding, `CALL` and `SEND` alike, by the source that
publishes them. `specification` holds the actions of the release's own schemas
or WSDLs, and each supplement of the binding holds its actions under its `id`.
The pinned OCA archives hold no JSON schema for 1.2 and 1.5:
`derived-ocpp-j-1.6` holds the actions of the JSON binding this project derives.

| Binding    | `specification` | `security-whitepaper` | `derived-ocpp-j-1.6` |
| ---------- | --------------- | --------------------- | -------------------- |
| 1.2 JSON   | —               | —                     | 18                   |
| 1.2 SOAP   | 18              | —                     | —                    |
| 1.5 JSON   | —               | —                     | 24                   |
| 1.5 SOAP   | 24              | —                     | —                    |
| 1.6 JSON   | 28              | 11                    | —                    |
| 1.6 SOAP   | 28              | —                     | —                    |
| 2.0.1 JSON | 64              | —                     | —                    |
| 2.1 JSON   | 91              | —                     | —                    |

The audit writes `origins` from the archives. It refuses an action that two
sources of a release publish, as the same message type or as another one. The
generator of the matrix then checks that:

- the origins are exactly `derived-ocpp-j-1.6` for the JSON binding of 1.2 or
  1.5, and for any other binding exactly `specification` and the ids of the
  release's supplements whose `bindings` include the binding;
- no origin is empty;
- they partition the actions of the binding: every action is listed once, and
  none is unknown to the inventory;
- no direction rule mixes actions of two origins, so one document publishes
  every action of the rule that cites it.

The catalog describes what the protocol allows, not what a station implements.
A 1.6 station need not support the security whitepaper, although the 1.6 JSON
binding lists its actions: `origins` tells the 28 core actions from the 11
whitepaper ones.

## Reproduce or update

1. From a clean checkout, run `python3 scripts/audit-oca-sources.py`. The audit
   fetches the pinned ZIPs, verifies full and inner SHA-256 values and compares
   the extracted action inventories. It also verifies that the separate 2.x
   errata PDFs exactly match the copies in the edition archives, where an
   errata entry names its bundle `path` (every 2.x entry today), and verifies
   the supplementary archives of a release, such as the 1.6 security
   whitepaper, with the same outer and inner digest checks.
   An archive whose digest changed is refused after a description on stderr:
   each member the manifest pins, unchanged, changed or missing, then every
   member with its size, date and SHA-256. Review it before any re-pin.
2. For an offline archive audit, save the downloaded ZIPs outside the
   checkout using the manifest's `file` names. Pass that directory as
   `--archive-dir`.
3. To update a release, verify the publisher, archive members, notices and
   edition readme. Update the manifest with the new URLs and SHA-256 values,
   then regenerate the inventory with the audit's `--write` option and the
   vendored schemas with `--extract-schemas packages/sdk/schemas`. Review
   action changes against the new specification and errata, and update the
   direction rules and notice. A 1.2 or 1.5 release has no readme and no schema
   to extract: compare its WSDL operations with the specification, take the
   direction rules from the WSDL portTypes, and state the copyright notices of
   its files in their own section of the notice, since they are not those of OCA.
4. Run `mise exec -- node scripts/provenance.mjs --write`, format the generated
   JSON with `mise exec -- bun run vp fmt packages/sdk/provenance normative`,
   and run `mise exec -- bun run check`. The build repeats the local manifest,
   notice and matrix checks.

### Add a supplement

1. Verify the publisher, archive members and notices as for a release, and
   save the ZIP with the others for an offline audit.
2. Add the entry to `supplements` of its release in `sources.json`, and its
   version, id and edition to `reviewedSupplements` in
   `scripts/provenance.mjs`.
3. Add the `## OCPP <version> <title> Edition <edition>` heading and its
   attribution to `NOTICE.md`, and raise the release's `SCHEMA_COUNTS` in
   `scripts/audit-oca-sources.py` by the schemas the supplement adds.
4. Extract the schemas and regenerate the inventory in the same run, since
   the audit otherwise refuses a schema manifest without the new files:

   ```sh
   python3 scripts/audit-oca-sources.py --archive-dir <dir> \
     --extract-schemas packages/sdk/schemas --write
   ```

5. Give the new actions direction rules of their own in `directions.json`,
   citing the supplement. A rule shared with the specification is refused.
6. Regenerate the matrix, then the model, and format the generated JSON. The
   generated version modules name each supplement, its edition and its archive
   digest in their headers.

   ```sh
   mise exec -- node scripts/provenance.mjs --write
   mise exec -- node scripts/generate-model.mjs --write
   mise exec -- bun run vp fmt packages/sdk/provenance normative
   ```

7. Run `mise exec -- bun run check`, review the generated diffs and add the
   expected origins to the tests.

## Vendored JSON schemas

[packages/sdk/schemas](../packages/sdk/schemas/NOTICE.md) holds the official
JSON schemas of the 1.6, 2.0.1 and 2.1 releases, byte for byte as published,
under `v16/`, `v201/` and `v21/`. The pinned 1.2 and 1.5 archives hold none: their
schemas are [derived](#derived-json-schemas), not vendored. The
directory's `manifest.json` records the repository path, SHA-256,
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

## Derived JSON schemas

[packages/sdk/derived-schemas](../packages/sdk/derived-schemas/NOTICE.md) holds
the JSON schemas this project derives from the pinned 1.2 and 1.5 WSDLs: 36
under `v12/` and 48 under `v15/`. They are not OCA files and not vendored
copies. [ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)
gives the conversion rules, the one named exception and the redistribution
review, and [OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md) compares the
schemas with the 1.6 ones. The package ships them with their manifest and notice.

Never edit them by hand, format or lint them. `.gitattributes` and
`vite.config.ts` treat them like the vendored ones. The directory's
`manifest.json` records the repository path, SHA-256, size, version, source
archive with its SHA-256, WSDL members with their SHA-256 and generator of every
file, and the id of the exception applied to it. `provenance.mjs --check` verifies
the directory offline against that manifest, `sources.json` and the inventory.

Save the pinned ZIPs outside the checkout and pass their directory as
`--archive-dir`. Without the option, the scripts fetch the archives from OCA.
Every digest is verified before a WSDL is read.

| Command                                                                | Effect                                               |
| ---------------------------------------------------------------------- | ---------------------------------------------------- |
| `python3 scripts/derive-legacy-schemas.py --archive-dir <dir> --write` | Regenerate the schemas and the manifest              |
| `python3 scripts/derive-legacy-schemas.py --archive-dir <dir> --check` | Compare them with the WSDLs, without writing         |
| `python3 scripts/calibrate_legacy_schemas.py --archive-dir <dir>`      | Compare the converter with the official 1.6 schemas  |
| `python3 -B -m unittest discover -s scripts -p 'test_*.py'`            | Test the audit and the converter without any archive |

`--write` never deletes: it reports an unlisted file and fails, so remove it by
hand. The calibration fails on a difference outside its closed list and on an
entry of the list that no longer occurs; give a reason with any new entry. After
a change, run `mise exec -- bun run check` and review the diff of the schemas.
The `derived-schemas` job of the deep workflow runs the last three commands,
without `--archive-dir`.

[legacy-divergences.json](../normative/legacy-divergences.json) lists the points
where the 1.2 and 1.5 specifications and WSDLs disagree, as rules that the
validator checks apart from the schemas
([validation](validation.md#specification-divergences)). The list is reviewed by
hand against the structural columns of the pinned specifications.
`provenance.mjs --check` verifies its form and order, that each rule cites the
specification that `sources.json` pins, names a CALL action of the version and
puts one constraint on one field of the derived schema, that this constraint
fits the type of the field and is not one the derived schema already implies,
and that the exception of the derived schemas has its rule, in a fixed form. It
does not read the specifications: whether a limit or a section
number is right, and whether the list is complete, rests on the review. After a
change, run `mise exec -- node scripts/generate-model.mjs --write`, which writes
the rules into the 1.2 and 1.5 schema sets, then `mise exec -- bun run check`, and
update the cases in `packages/sdk/test/divergence-cases.ts`, which are written
independently of the list.

[feature-profiles.json](../normative/feature-profiles.json) groups the actions of
the 1.6 specification by feature profile: the identifiers of Edition 2 section
9.1.29, in its order, with the names and the grouping of section 3.3 as corrected
by erratum 3.2 of the 2025-04 errata sheet. Edition 2 alone gives another
grouping, because the headings of the last three columns of its table are mixed
up. Erratum 3.3 makes the section normative, as Edition 2 already says. The file
is reviewed by hand and is not in the package. `generate-model.mjs` writes its
grouping into the `model` entry point, after the checks below, and the tables of
[OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md#feature-profiles) use it.
`provenance.mjs --check` verifies its form and order, its sources against
`sources.json`, and that the profiles partition the actions of origin
`specification` of the 1.6 JSON binding. It does not read the specification:
whether an action is in the right profile rests on the review.

[NOTICE.md](../packages/sdk/provenance/NOTICE.md) describes the notices and
artifact review policy. From M1, the package ships types generated from the
official JSON schemas without their `description` text, with the per-version
schema attribution in that notice. It also ships the schemas themselves,
copied verbatim, with their manifest and attribution notice, for runtime
validation. It ships the derived 1.2 and 1.5 schemas and the types generated
from them too, with the manifest and notice of those schemas, and the rules of
`legacy-divergences.json` in the generated validation modules of these versions.
The redistribution review of the schemas and of the rules is in
[ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#redistribution-review).
Keep source archives, specification and errata documents, and WSDLs outside the
repository and the package.
