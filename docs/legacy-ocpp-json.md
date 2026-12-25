# OCPP 1.2 and 1.5 over JSON

## What this is

The pinned Open Charge Alliance (OCA) archives of OCPP 1.2 and 1.5 hold no JSON
schema: these versions are specified over SOAP. The OCPP-J 1.6 specification
lists their subprotocol names (J16 §3.1.2, Table 1) and says that JSON over
WebSocket can carry older versions, without a payload schema. This project
derives that JSON binding itself: the payloads from the pinned WSDLs, the frames
from OCPP-J 1.6. [ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)
records the decision. It is not an OCA binding: see
[What the project does not claim](#what-the-project-does-not-claim).

| Entry point                            | What it has for these versions                                    |
| -------------------------------------- | ----------------------------------------------------------------- |
| `./model/v12`, `./model/v15`           | the payload types                                                 |
| `./validation/v12`, `./validation/v15` | the schemas and the divergence rules, for `createValidator`       |
| `./wire`                               | `decodeFrame` and `encodeFrame`, with `version: "1.2"` or `"1.5"` |

```ts
import type { AuthorizeResponse } from "@open-ocpp-stack/ocpp-ts/model/v15";
import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v15";
import { decodeFrame, encodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";

const version = "1.5";
const validator = createValidator({ version, schemas });

const received = decodeFrame('[2,"19223201","Authorize",{"idTag":"TAG-1"}]', { version });
if (received.ok && received.frame[0] === 2) {
  const [, messageId, , payload] = received.frame;
  const request = validator.safeParse("Authorize", "request", payload);
  if (request.ok) {
    // TAG-1
    console.log(request.value.idTag);

    const response: AuthorizeResponse = { idTagInfo: { status: "Accepted" } };
    const sent = encodeFrame([3, messageId, response], { version });
    // [3,"19223201",{"idTagInfo":{"status":"Accepted"}}]
    console.log(sent.ok ? sent.raw : sent.message);
  }
}
```

The test `packages/sdk/test/doc-samples.test.ts` runs this sample and checks its
output against its comments. The test `packages/sdk/test/legacy-matrix.test.ts`
computes every table of the next section that a `legacy-matrix` comment of this
page's source marks, except its "Why" column, and compares it with this page. It
computes them from the schemas, the direction rules, the capability matrix, the
feature profiles, the error codes and the divergence rules.

Section references use the abbreviations of the [OCPP-J codec](ocpp-j-codec.md).
"1.2 §n", "1.5 §n" and "1.6 §n" are sections of the OCPP 1.2, 1.5 and 1.6
Edition 2 specifications.

## Compatibility matrix

### Feature profiles

1.6 groups its messages in six feature profiles (1.6 §3.3), whose identifiers are
those of the `SupportedFeatureProfiles` configuration key (1.6 §9.1.29). The
headings of the last three columns of the 1.6 §3.3 table are mixed up in Edition
2: the grouping is the one that erratum 3.2 of the 1.6 errata sheet, revision
2025-04, restores. The number of actions of each profile that each version has:

<!-- legacy-matrix:feature-profiles -->

| Identifier                | Name                       | 1.2 | 1.5 | 1.6 |
| ------------------------- | -------------------------- | --- | --- | --- |
| `Core`                    | Core                       | 14  | 16  | 16  |
| `FirmwareManagement`      | Firmware Management        | 4   | 4   | 4   |
| `LocalAuthListManagement` | Local Auth List Management | 0   | 2   | 2   |
| `Reservation`             | Reservation                | 0   | 2   | 2   |
| `SmartCharging`           | Smart Charging             | 0   | 0   | 3   |
| `RemoteTrigger`           | Remote Trigger             | 0   | 0   | 1   |

<!-- /legacy-matrix:feature-profiles -->

- 1.2 and 1.5 define no feature profile and no such key: their specifications do
  not mention them. Here, a 1.2 or 1.5 action takes the profile of the 1.6 action
  of the same name. That is a classification of this project, not a rule of 1.2
  or 1.5.
- The profiles Core, Firmware Management, Local Auth List Management and
  Reservation cover all the functions that come from 1.5 (1.6 §3.3).
- The whitepaper defines security profiles, not feature profiles: the actions it
  adds to 1.6 have none, shown as `—`.
- `SupportedFeatureProfiles` is a 1.6 configuration key. No session reads it.

The `model` entry point has the 1.6 grouping: `featureProfiles16` lists the actions of
each `FeatureProfile16`, and `featureProfileOf16(action)` gives the profile of an action,
or `undefined` for the whitepaper actions, the vendor actions and any other name. Both
are about 1.6 only: `featureProfileOf16` takes 1.6 action names and does not know the
version of the caller, so an action of another version that has the same name, such as
`Authorize` in 1.5 or 2.1, gets the 1.6 profile. Check the version before calling it.

`parseSupportedFeatureProfiles(value)` gives the `profiles` that the value of the key
names, the `unknown` items and the `duplicates`:

- The value is a comma separated list ("CSL", 1.6 §9.1.29 and §2.3). Identifiers
  match in any case: the value is a `CiString500Type` (1.6 §7.29), which "is case
  insensitive" (1.6 §7.19).
- Implementation policy, where the text is silent: white space around an item and
  empty items are ignored, so an empty value names no profile. `profiles` and
  `duplicates` have each profile once, in the case of 1.6 §9.1.29. `unknown` has
  every other item as the value writes it, repeated or not.
- The result only informs. It has the profiles that the value names and no other:
  "Implementation of the Core profile is required" (1.6 §3.3), but `Core` is not
  added to a value that does not name it. A session accepts and refuses the same
  actions whatever the value, and a listed profile does not prove that its actions
  are supported.

The tables of the actions, the verdicts and the fields that differ group their
rows by profile, in this order. The actions without a profile come last. The
grouping is in
[normative/feature-profiles.json](../normative/feature-profiles.json).

### Actions and directions

The last column tells the actions of the 1.6 specification from those of the
Security Whitepaper. Directions are those of the CALL. An action is `absent` from
a version that does not define it.

<!-- legacy-matrix:actions -->

| Profile                   | Action                             | 1.2            | 1.5            | 1.6            | Source of the 1.6 action |
| ------------------------- | ---------------------------------- | -------------- | -------------- | -------------- | ------------------------ |
| `Core`                    | `Authorize`                        | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `BootNotification`                 | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `ChangeAvailability`               | csms → station | csms → station | csms → station | specification            |
| `Core`                    | `ChangeConfiguration`              | csms → station | csms → station | csms → station | specification            |
| `Core`                    | `ClearCache`                       | csms → station | csms → station | csms → station | specification            |
| `Core`                    | `DataTransfer`                     | absent         | both           | both           | specification            |
| `Core`                    | `GetConfiguration`                 | absent         | csms → station | csms → station | specification            |
| `Core`                    | `Heartbeat`                        | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `MeterValues`                      | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `RemoteStartTransaction`           | csms → station | csms → station | csms → station | specification            |
| `Core`                    | `RemoteStopTransaction`            | csms → station | csms → station | csms → station | specification            |
| `Core`                    | `Reset`                            | csms → station | csms → station | csms → station | specification            |
| `Core`                    | `StartTransaction`                 | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `StatusNotification`               | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `StopTransaction`                  | station → csms | station → csms | station → csms | specification            |
| `Core`                    | `UnlockConnector`                  | csms → station | csms → station | csms → station | specification            |
| `FirmwareManagement`      | `DiagnosticsStatusNotification`    | station → csms | station → csms | station → csms | specification            |
| `FirmwareManagement`      | `FirmwareStatusNotification`       | station → csms | station → csms | station → csms | specification            |
| `FirmwareManagement`      | `GetDiagnostics`                   | csms → station | csms → station | csms → station | specification            |
| `FirmwareManagement`      | `UpdateFirmware`                   | csms → station | csms → station | csms → station | specification            |
| `LocalAuthListManagement` | `GetLocalListVersion`              | absent         | csms → station | csms → station | specification            |
| `LocalAuthListManagement` | `SendLocalList`                    | absent         | csms → station | csms → station | specification            |
| `Reservation`             | `CancelReservation`                | absent         | csms → station | csms → station | specification            |
| `Reservation`             | `ReserveNow`                       | absent         | csms → station | csms → station | specification            |
| `SmartCharging`           | `ClearChargingProfile`             | absent         | absent         | csms → station | specification            |
| `SmartCharging`           | `GetCompositeSchedule`             | absent         | absent         | csms → station | specification            |
| `SmartCharging`           | `SetChargingProfile`               | absent         | absent         | csms → station | specification            |
| `RemoteTrigger`           | `TriggerMessage`                   | absent         | absent         | csms → station | specification            |
| —                         | `CertificateSigned`                | absent         | absent         | csms → station | security-whitepaper      |
| —                         | `DeleteCertificate`                | absent         | absent         | csms → station | security-whitepaper      |
| —                         | `ExtendedTriggerMessage`           | absent         | absent         | csms → station | security-whitepaper      |
| —                         | `GetInstalledCertificateIds`       | absent         | absent         | csms → station | security-whitepaper      |
| —                         | `GetLog`                           | absent         | absent         | csms → station | security-whitepaper      |
| —                         | `InstallCertificate`               | absent         | absent         | csms → station | security-whitepaper      |
| —                         | `LogStatusNotification`            | absent         | absent         | station → csms | security-whitepaper      |
| —                         | `SecurityEventNotification`        | absent         | absent         | station → csms | security-whitepaper      |
| —                         | `SignCertificate`                  | absent         | absent         | station → csms | security-whitepaper      |
| —                         | `SignedFirmwareStatusNotification` | absent         | absent         | station → csms | security-whitepaper      |
| —                         | `SignedUpdateFirmware`             | absent         | absent         | csms → station | security-whitepaper      |

<!-- /legacy-matrix:actions -->

### Verdicts

"A in B" asks whether every payload that is valid for A is valid for B. For 1.2
and 1.5, valid means that the derived schema accepts the payload and that no
[divergence rule](validation.md#specification-divergences) refuses it, that is,
the level `"block"`. For 1.6, it means that the vendored OCA schema accepts it.

The test decides it from the two schemas, with the rules added to those of 1.2
and 1.5, recursively. A is in B when:

- every property of A exists in B with the same JSON type (an `integer` is also
  a `number`) and, when B has a `format`, with the same one;
- everything that B requires is required in A;
- when B has an enumeration, A has one whose members are all in B;
- each `maxLength`, `minimum`, `maximum`, `minItems` and `maxItems` of B is at
  least as strict in A, and a `multipleOf` of B is the same in A. An enumeration
  has the length of its longest member.

Every object of these schemas has `additionalProperties: false`, so an unknown
property is refused. A compared schema with another keyword fails the test.

| Verdict  | Meaning                                           |
| -------- | ------------------------------------------------- |
| `same`   | A is in B and B is in A                           |
| `subset` | A is in B, and some payload of B is invalid for A |
| `no`     | some payload of A is invalid for B                |
| `absent` | B does not have the action                        |
| `—`      | A does not have the action                        |

The test also builds payloads at the bounds of each schema (every enumeration
member, the longest strings, the lowest numbers, the optional properties present
and absent) and runs the validators on them: they must give the same verdict.
One refusal is the validator's, not the schema's: the 1.6 validator refuses the
`data` of an `UnknownVendorId` DataTransfer response (OCPP 1.6 core §4.3: it
SHALL not be present), the 1.5 validator does not, so the 1.5 response is `no`.

<!-- legacy-matrix:verdicts -->

| Profile                   | Action                          | 1.2 in 1.6, request | 1.2 in 1.6, response | 1.5 in 1.6, request | 1.5 in 1.6, response | 1.2 in 1.5, request | 1.2 in 1.5, response |
| ------------------------- | ------------------------------- | ------------------- | -------------------- | ------------------- | -------------------- | ------------------- | -------------------- |
| `Core`                    | `Authorize`                     | subset              | subset               | same                | same                 | subset              | subset               |
| `Core`                    | `BootNotification`              | subset              | no                   | same                | no                   | subset              | no                   |
| `Core`                    | `ChangeAvailability`            | subset              | same                 | subset              | same                 | same                | same                 |
| `Core`                    | `ChangeConfiguration`           | same                | subset               | same                | subset               | same                | same                 |
| `Core`                    | `ClearCache`                    | same                | same                 | same                | same                 | same                | same                 |
| `Core`                    | `DataTransfer`                  | —                   | —                    | same                | no                   | —                   | —                    |
| `Core`                    | `GetConfiguration`              | —                   | —                    | same                | same                 | —                   | —                    |
| `Core`                    | `Heartbeat`                     | same                | same                 | same                | same                 | same                | same                 |
| `Core`                    | `MeterValues`                   | no                  | same                 | no                  | same                 | no                  | same                 |
| `Core`                    | `RemoteStartTransaction`        | subset              | same                 | subset              | same                 | subset              | same                 |
| `Core`                    | `RemoteStopTransaction`         | same                | same                 | same                | same                 | same                | same                 |
| `Core`                    | `Reset`                         | same                | same                 | same                | same                 | same                | same                 |
| `Core`                    | `StartTransaction`              | subset              | subset               | subset              | same                 | subset              | subset               |
| `Core`                    | `StatusNotification`            | no                  | same                 | no                  | same                 | subset              | same                 |
| `Core`                    | `StopTransaction`               | no                  | subset               | no                  | same                 | no                  | subset               |
| `Core`                    | `UnlockConnector`               | subset              | no                   | subset              | no                   | same                | same                 |
| `FirmwareManagement`      | `DiagnosticsStatusNotification` | subset              | same                 | subset              | same                 | same                | same                 |
| `FirmwareManagement`      | `FirmwareStatusNotification`    | subset              | same                 | subset              | same                 | same                | same                 |
| `FirmwareManagement`      | `GetDiagnostics`                | same                | same                 | same                | same                 | same                | same                 |
| `FirmwareManagement`      | `UpdateFirmware`                | same                | same                 | same                | same                 | same                | same                 |
| `LocalAuthListManagement` | `GetLocalListVersion`           | —                   | —                    | same                | same                 | —                   | —                    |
| `LocalAuthListManagement` | `SendLocalList`                 | —                   | —                    | no                  | no                   | —                   | —                    |
| `Reservation`             | `CancelReservation`             | —                   | —                    | same                | same                 | —                   | —                    |
| `Reservation`             | `ReserveNow`                    | —                   | —                    | subset              | same                 | —                   | —                    |

<!-- /legacy-matrix:verdicts -->

The number of actions per verdict:

<!-- legacy-matrix:verdict-counts -->

| Verdict | 1.2 in 1.6, request | 1.2 in 1.6, response | 1.5 in 1.6, request | 1.5 in 1.6, response | 1.2 in 1.5, request | 1.2 in 1.5, response |
| ------- | ------------------- | -------------------- | ------------------- | -------------------- | ------------------- | -------------------- |
| same    | 7                   | 12                   | 13                  | 19                   | 11                  | 14                   |
| subset  | 8                   | 4                    | 7                   | 1                    | 5                   | 3                    |
| no      | 3                   | 2                    | 4                   | 4                    | 2                   | 1                    |
| absent  | 0                   | 0                    | 0                   | 0                    | 0                   | 0                    |

<!-- /legacy-matrix:verdict-counts -->

### What is a subset of 1.6, and what is not

No action is absent from 1.6: every 1.2 action exists in 1.5 and 1.6, with the
same directions, and every 1.5 action exists in 1.6. Their payloads differ:
neither version is a subset of 1.6 as a whole, and 1.2 is not a subset of 1.5.

These messages are not included in 1.6. All the others are, as `same` or
`subset`:

<!-- legacy-matrix:not-in-1.6 -->

| Message                      | Versions | Why                                                                                          |
| ---------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `BootNotification` response  | 1.2, 1.5 | `heartbeatInterval` is `interval` in 1.6, and required there                                 |
| `DataTransfer` response      | 1.5      | 1.6 refuses `data` with the status `UnknownVendorId`                                         |
| `MeterValues` request        | 1.2, 1.5 | `values` is `meterValue` in 1.6, with another structure                                      |
| `StatusNotification` request | 1.2, 1.5 | the status `Occupied` and the error code `Mode3Error` do not exist in 1.6                    |
| `UnlockConnector` response   | 1.2, 1.5 | 1.6 has none of the 1.2 and 1.5 statuses                                                     |
| `StopTransaction` request    | 1.2      | `idTag` has no length                                                                        |
| `StopTransaction` request    | 1.5      | a `transactionData` element has `values`, where 1.6 has `timestamp` and `sampledValue`       |
| `SendLocalList` request      | 1.5      | `localAuthorisationList` is `localAuthorizationList` in 1.6, and `hash` does not exist there |
| `SendLocalList` response     | 1.5      | `hash` and the status `HashError` do not exist in 1.6                                        |

<!-- /legacy-matrix:not-in-1.6 -->

These 1.2 messages are not included in 1.5:

<!-- legacy-matrix:not-in-1.5 -->

| Message                     | Why                                                   |
| --------------------------- | ----------------------------------------------------- |
| `BootNotification` response | `currentTime` and `heartbeatInterval` became required |
| `MeterValues` request       | a sample became an array                              |
| `StopTransaction` request   | `idTag` has no length                                 |

<!-- /legacy-matrix:not-in-1.5 -->

A verdict is about JSON payloads, not about behaviour: two messages with the
same schema may still mean different things in two versions. It holds at
`"block"`. At `"warn"`, the default, and at `"ignore"`, a 1.2 or 1.5 validator
also accepts the payloads that only a rule refuses, and the bounds marked
`(rule)` below do not apply. Validate each version with its own schemas.

### Fields that differ

One row per field whose definition is not the same in the three versions; a
field with no row is the same wherever its parent exists. `/*` stands for an
array element. Cells read as follows:

- `absent`: the version has the message and the parent, not the field. An absent
  object or array is one row: its content is not listed.
- `—`: the version does not have the action, or not the parent.
- `(rule)`: the bound comes from a divergence rule, not from the schema, and
  applies at `"block"`. `refused (rule)` marks the property of the exception of
  ADR 0008.
- `enum`: an enumeration. The members after `+` are not in all the versions of
  the row; the shared ones are not listed.
- `date-time` and `uri` are strings with that format.

<!-- legacy-matrix:fields -->

| Profile                   | Action                          | Message  | Field                             | 1.2                                | 1.5                                                                                                 | 1.6                                                                                                                                                          |
| ------------------------- | ------------------------------- | -------- | --------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Core`                    | `Authorize`                     | request  | `/idTag`                          | required string, max 15 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `Core`                    | `Authorize`                     | response | `/idTagInfo/parentIdTag`          | optional string, max 15 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/chargePointVendor`              | required string, max 20 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/chargePointModel`               | required string, max 20 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/chargePointSerialNumber`        | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/chargeBoxSerialNumber`          | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/firmwareVersion`                | optional string, max 20 (rule)     | optional string, max 50                                                                             | optional string, max 50                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/iccid`                          | optional string, max 20 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/imsi`                           | optional string, max 20 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/meterType`                      | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `Core`                    | `BootNotification`              | request  | `/meterSerialNumber`              | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `Core`                    | `BootNotification`              | response | `/status`                         | required enum                      | required enum                                                                                       | required enum + Pending                                                                                                                                      |
| `Core`                    | `BootNotification`              | response | `/currentTime`                    | optional date-time                 | required date-time                                                                                  | required date-time                                                                                                                                           |
| `Core`                    | `BootNotification`              | response | `/heartbeatInterval`              | optional integer                   | required integer                                                                                    | absent                                                                                                                                                       |
| `Core`                    | `BootNotification`              | response | `/interval`                       | absent                             | absent                                                                                              | required integer                                                                                                                                             |
| `Core`                    | `ChangeAvailability`            | request  | `/connectorId`                    | required integer, min 0 (rule)     | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `Core`                    | `ChangeConfiguration`           | request  | `/key`                            | required string, max 50 (rule)     | required string, max 50 (rule)                                                                      | required string, max 50                                                                                                                                      |
| `Core`                    | `ChangeConfiguration`           | request  | `/value`                          | required string, max 500 (rule)    | required string, max 500 (rule)                                                                     | required string, max 500                                                                                                                                     |
| `Core`                    | `ChangeConfiguration`           | response | `/status`                         | required enum                      | required enum                                                                                       | required enum + RebootRequired                                                                                                                               |
| `Core`                    | `DataTransfer`                  | request  | `/vendorId`                       | —                                  | required string, max 255 (rule)                                                                     | required string, max 255                                                                                                                                     |
| `Core`                    | `DataTransfer`                  | request  | `/messageId`                      | —                                  | optional string, max 50 (rule)                                                                      | optional string, max 50                                                                                                                                      |
| `Core`                    | `GetConfiguration`              | request  | `/key/*`                          | —                                  | string, max 50 (rule)                                                                               | string, max 50                                                                                                                                               |
| `Core`                    | `GetConfiguration`              | response | `/configurationKey/*/key`         | —                                  | required string, max 50 (rule)                                                                      | required string, max 50                                                                                                                                      |
| `Core`                    | `GetConfiguration`              | response | `/configurationKey/*/value`       | —                                  | optional string, max 500 (rule)                                                                     | optional string, max 500                                                                                                                                     |
| `Core`                    | `GetConfiguration`              | response | `/unknownKey/*`                   | —                                  | string, max 50 (rule)                                                                               | string, max 50                                                                                                                                               |
| `Core`                    | `MeterValues`                   | request  | `/connectorId`                    | required integer, min 0 (rule)     | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `Core`                    | `MeterValues`                   | request  | `/values`                         | optional array                     | optional array                                                                                      | absent                                                                                                                                                       |
| `Core`                    | `MeterValues`                   | request  | `/values/*/value`                 | required integer                   | required array                                                                                      | —                                                                                                                                                            |
| `Core`                    | `MeterValues`                   | request  | `/transactionId`                  | absent                             | optional integer                                                                                    | optional integer                                                                                                                                             |
| `Core`                    | `MeterValues`                   | request  | `/meterValue`                     | absent                             | absent                                                                                              | required array                                                                                                                                               |
| `Core`                    | `RemoteStartTransaction`        | request  | `/idTag`                          | required string, max 15 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `Core`                    | `RemoteStartTransaction`        | request  | `/connectorId`                    | optional integer, refused (rule)   | optional integer, min 1 (rule)                                                                      | optional integer                                                                                                                                             |
| `Core`                    | `RemoteStartTransaction`        | request  | `/chargingProfile`                | absent                             | absent                                                                                              | optional object                                                                                                                                              |
| `Core`                    | `StartTransaction`              | request  | `/connectorId`                    | required integer, min 1 (rule)     | required integer, min 1 (rule)                                                                      | required integer                                                                                                                                             |
| `Core`                    | `StartTransaction`              | request  | `/idTag`                          | required string, max 15 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `Core`                    | `StartTransaction`              | request  | `/reservationId`                  | absent                             | optional integer                                                                                    | optional integer                                                                                                                                             |
| `Core`                    | `StartTransaction`              | response | `/idTagInfo/parentIdTag`          | optional string, max 15 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `Core`                    | `StatusNotification`            | request  | `/connectorId`                    | required integer, min 0 (rule)     | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `Core`                    | `StatusNotification`            | request  | `/status`                         | required enum + Occupied           | required enum + Occupied, Reserved                                                                  | required enum + Preparing, Charging, SuspendedEVSE, SuspendedEV, Finishing, Reserved                                                                         |
| `Core`                    | `StatusNotification`            | request  | `/errorCode`                      | required enum + Mode3Error         | required enum + Mode3Error, GroundFailure, OverCurrentFailure, UnderVoltage, WeakSignal, OtherError | required enum + EVCommunicationError, GroundFailure, InternalError, LocalListConflict, OtherError, OverCurrentFailure, UnderVoltage, OverVoltage, WeakSignal |
| `Core`                    | `StatusNotification`            | request  | `/info`                           | absent                             | optional string, max 50 (rule)                                                                      | optional string, max 50                                                                                                                                      |
| `Core`                    | `StatusNotification`            | request  | `/timestamp`                      | absent                             | optional date-time                                                                                  | optional date-time                                                                                                                                           |
| `Core`                    | `StatusNotification`            | request  | `/vendorId`                       | absent                             | optional string, max 255 (rule)                                                                     | optional string, max 255                                                                                                                                     |
| `Core`                    | `StatusNotification`            | request  | `/vendorErrorCode`                | absent                             | optional string, max 50 (rule)                                                                      | optional string, max 50                                                                                                                                      |
| `Core`                    | `StopTransaction`               | request  | `/idTag`                          | optional string                    | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `Core`                    | `StopTransaction`               | request  | `/transactionData`                | absent                             | optional array                                                                                      | optional array                                                                                                                                               |
| `Core`                    | `StopTransaction`               | request  | `/transactionData/*/values`       | —                                  | optional array                                                                                      | absent                                                                                                                                                       |
| `Core`                    | `StopTransaction`               | request  | `/transactionData/*/timestamp`    | —                                  | absent                                                                                              | required date-time                                                                                                                                           |
| `Core`                    | `StopTransaction`               | request  | `/transactionData/*/sampledValue` | —                                  | absent                                                                                              | required array                                                                                                                                               |
| `Core`                    | `StopTransaction`               | request  | `/reason`                         | absent                             | absent                                                                                              | optional enum                                                                                                                                                |
| `Core`                    | `StopTransaction`               | response | `/idTagInfo/parentIdTag`          | optional string, max 15 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `Core`                    | `UnlockConnector`               | request  | `/connectorId`                    | required integer, min 1 (rule)     | required integer, min 1 (rule)                                                                      | required integer                                                                                                                                             |
| `Core`                    | `UnlockConnector`               | response | `/status`                         | required enum + Accepted, Rejected | required enum + Accepted, Rejected                                                                  | required enum + Unlocked, UnlockFailed, NotSupported                                                                                                         |
| `FirmwareManagement`      | `DiagnosticsStatusNotification` | request  | `/status`                         | required enum                      | required enum                                                                                       | required enum + Idle, Uploading                                                                                                                              |
| `FirmwareManagement`      | `FirmwareStatusNotification`    | request  | `/status`                         | required enum                      | required enum                                                                                       | required enum + Downloading, Idle, Installing                                                                                                                |
| `FirmwareManagement`      | `GetDiagnostics`                | response | `/fileName`                       | optional string, max 255 (rule)    | optional string, max 255 (rule)                                                                     | optional string, max 255                                                                                                                                     |
| `LocalAuthListManagement` | `SendLocalList`                 | request  | `/localAuthorisationList`         | —                                  | optional array                                                                                      | absent                                                                                                                                                       |
| `LocalAuthListManagement` | `SendLocalList`                 | request  | `/hash`                           | —                                  | optional string, max 64 (rule)                                                                      | absent                                                                                                                                                       |
| `LocalAuthListManagement` | `SendLocalList`                 | request  | `/localAuthorizationList`         | —                                  | absent                                                                                              | optional array                                                                                                                                               |
| `LocalAuthListManagement` | `SendLocalList`                 | response | `/status`                         | —                                  | required enum + HashError                                                                           | required enum                                                                                                                                                |
| `LocalAuthListManagement` | `SendLocalList`                 | response | `/hash`                           | —                                  | optional string, max 64 (rule)                                                                      | absent                                                                                                                                                       |
| `Reservation`             | `ReserveNow`                    | request  | `/connectorId`                    | —                                  | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |

<!-- /legacy-matrix:fields -->

A 1.5 sample (`values/*/value/*`) and a 1.6 sample (`meterValue/*/sampledValue/*`)
are not at the same place. Compared with each other, they differ as follows, and
`value` and `format` are the same:

<!-- legacy-matrix:sampled-value -->

| Field        | 1.5                       | 1.6                                                                               |
| ------------ | ------------------------- | --------------------------------------------------------------------------------- |
| `/context`   | optional enum             | optional enum + Trigger, Other                                                    |
| `/measurand` | optional enum             | optional enum + Power.Offered, Power.Factor, Current.Offered, Frequency, SoC, RPM |
| `/location`  | optional enum             | optional enum + Cable, EV                                                         |
| `/unit`      | optional enum + Amp, Volt | optional enum + VA, kVA, A, V, K, Celcius, Fahrenheit, Percent                    |
| `/phase`     | absent                    | optional enum                                                                     |

<!-- /legacy-matrix:sampled-value -->

### Error codes

The codes that `rpcErrorCodes` has for each version, with the spellings of 1.6.
1.2 and 1.5 have the 1.6 codes by the choice of ADR 0008.

<!-- legacy-matrix:error-codes -->

| Code                           | 1.2 | 1.5 | 1.6 |
| ------------------------------ | --- | --- | --- |
| `NotImplemented`               | yes | yes | yes |
| `NotSupported`                 | yes | yes | yes |
| `InternalError`                | yes | yes | yes |
| `ProtocolError`                | yes | yes | yes |
| `SecurityError`                | yes | yes | yes |
| `FormationViolation`           | yes | yes | yes |
| `PropertyConstraintViolation`  | yes | yes | yes |
| `OccurenceConstraintViolation` | yes | yes | yes |
| `TypeConstraintViolation`      | yes | yes | yes |
| `GenericError`                 | yes | yes | yes |

<!-- /legacy-matrix:error-codes -->

### Divergence rules

The number of named rules, by the constraint they add. The rules themselves, with
the section each one cites, are in
[normative/legacy-divergences.json](../normative/legacy-divergences.json).

<!-- legacy-matrix:rules -->

| Constraint  | 1.2 | 1.5 |
| ----------- | --- | --- |
| length      | 18  | 14  |
| lower bound | 6   | 7   |
| presence    | 1   | 0   |
| all         | 25  | 21  |

<!-- /legacy-matrix:rules -->

## Sessions

`defineOffer` takes `{ version: "1.2", binding: "json" }` and
`{ version: "1.5", binding: "json" }`, and `ProtocolProfile` names both. The
negotiation selects them as any other version, in the order of the station. A
1.2 or 1.5 session is typed by `./model/v12` or `./model/v15` and checks its
payloads against the derived schemas. This is a compatibility binding derived
by this project, not an OCA binding.

A 1.2 or 1.5 session follows the 1.6 frame rules where
[ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#frames)
derives them from J16 §3.1.2 (Table 1): the envelope, the message types, the
message id of at most 36 characters (J16 §4.1.4), the error codes with their 1.6
spellings (`FormationViolation`, `OccurenceConstraintViolation`) and the
responses to refused frames. No pinned source specifies them for 1.2 or 1.5:
this is the project's derivation. It differs from a 1.6 session in these points:

- **The `ocpp1.2` and `ocpp1.5` subprotocols, security profile 0 only.** J16
  §3.1.2 (Table 1) names these tokens, and the WebSocket transport negotiates
  them as the others (#90). The security profiles are those of the 1.6
  Security Whitepaper, which has no 1.2 or 1.5 counterpart: `connectWebSocket`
  refuses a profile above 0 with `unsupported-profile`, and `listenWebSocket`
  throws a `TypeError`, when an offer is 1.2 or 1.5 (implementation policy).
  The replay against SteVe and what it found are in
  [OCPP 1.2J and 1.5J interoperability](interop/legacy-json.md).
- **No SOAP session.** Neither version has a SOAP profile.
- **Compatibility profiles on JSON.** A profile may list 1.2 and 1.5, and their
  JSON sessions run it in `strict`, `audit` or `apply` as the later versions do
  ([compatibility](rpc.md#compatibility)); an offer given a profile that does
  not list its version throws. SOAP offers take none (ADR 0020).
- **The payloads of the version.** The actions, directions and fields are those
  of the [matrix](#compatibility-matrix): no `DataTransfer` on 1.2,
  `heartbeatInterval` in the `BootNotification` response.
- **The [divergence rules](#divergence-rules).** 1.6 has none. A session
  validates at the level of its offer, `specificationDivergences`, `"warn"` by
  default: a payload that only a rule refuses is accepted, and the session
  reports no warning. At `"block"` it is refused as any invalid payload
  ([sessions and RPC](rpc.md#specification-divergences)).

As on 1.6, a SEND is refused as `unsupported-action`.

The tests `packages/sdk/test/legacy-sessions.test.ts` and
`packages/sdk/test/negotiated-sessions.types.ts` exchange 1.2 and 1.5 calls
between two endpoints and check their types. They prove nothing about a peer of
another implementation: see [What the project does not claim](#what-the-project-does-not-claim).

## SOAP and JSON

How the JSON binding relates to the WSDLs. The SOAP codecs, WS-Addressing and
the callbacks of the SOAP binding are not here: see #55, #30 and #31.

- The operations of `CentralSystemService` are the actions from the station to
  the CSMS, and those of `ChargePointService` the actions from the CSMS to the
  station. In JSON the operation name is the action of a CALL, and the service
  is its direction.
- 1.5 declares `DataTransfer` in both services, hence the direction `both`. Both
  must derive to the same schemas. 1.2 has no `DataTransfer`.
- Each operation is followed to its message part, element and type.
- A sequence becomes an object that refuses other properties. An element is
  required unless it has `minOccurs="0"`.
- An element with `maxOccurs="unbounded"` becomes an array.
- Simple content with attributes becomes an object: the text is the required
  string property `value`, and each attribute is a property. Only the 1.5
  MeterValue uses it.
- JSON keys are the XSD names, enumeration literals are kept, and `maxLength` is
  kept. The 1.2 WSDLs declare no length.
- `string`, `int`, `boolean`, `dateTime` and `anyURI` become `string`,
  `integer`, `boolean`, and `string` with the format `date-time` or `uri`.
- Any XSD construct outside the reviewed grammar is refused, not approximated.

The exact rules are in
[ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#conversion-rules).

## Named choices

No pinned source specifies a JSON binding for these versions, so each point below
is a choice of this project.

- **The WSDL governs.** 46 named rules cover points where a specification and
  its WSDLs disagree, with one level for all: `"ignore"`, `"warn"` (the default)
  or `"block"` ([validation](validation.md#specification-divergences)). They are
  lengths, lower bounds of `connectorId` and the presence of one property. No
  other constraint of the specifications has a rule: see
  [Left out, and why](#left-out-and-why).
- **1.5 MeterValue key.** The samples of a 1.5 meter value are under `value`, the
  XSD name (1.5 §7.27): `values[].value[].value`. The informative
  [GIR page](https://www.gir.fr/ocppjs/ocpp_1.5.shtml) writes `values`. Strict
  validation refuses it; a profile may rename it to `value`, in `MeterValues` and
  in `StopTransaction`, which moves the samples as they are
  ([corrections the protection blocks](rpc.md#corrections-the-protection-blocks)).
- **`heartbeatInterval`.** The 1.2 and 1.5 `BootNotification` response keeps this
  name (1.2 §6.3, 1.5 §6.4). It is not renamed to the 1.6 `interval`.
- **1.2 RemoteStartTransaction `connectorId`.** The specification lists it (1.2
  §6.22) and the WSDL omits it. The schema and the type have it, as the one
  exception of ADR 0008, and the rule
  `1.2-remote-start-transaction-connector-id` reports it at `"warn"` and refuses
  it at `"block"`. Its lower bound has the rule
  `1.2-remote-start-transaction-request-connector-id`.
- **Frames and codes.** Envelope, message types, error codes and responses to
  refused frames are those of OCPP-J 1.6, anchored on J16 §3.1.2.
- **Message id.** A non-empty string of at most 36 characters (J16 §4.1.4). A CALL with a
  longer one is answered `FormationViolation` with its id, as on 1.6. The
  informative [GIR specification](https://www.gir.fr/ocppjs/ocpp_srpc_spec.shtml)
  limits it to `[0-9A-Za-z]`, up to 36. The codec does not restrict the
  characters.
- **No CustomData and no DataTransfer on 1.2.** CustomData exists for 2.0.1 and
  2.1 only. 1.5 has `DataTransfer`, 1.2 does not.
- **Sessions on the memory link only.** See [Sessions](#sessions).
- **Calibration.** The converter, applied to the 1.6 WSDLs, reproduces the
  official 1.6 core schemas except for a
  [closed list](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#evidence-for-the-mapping).
  The 1.6 WSDLs have no simple content, so the 1.5 MeterValue mapping is not
  calibrated.
- **No XSD value spaces.** An `integer` has no 32-bit range, unlike an XSD `int`.
  A `dateTime` with no time zone or at hour 24 and a relative `anyURI` are valid
  XSD values that the formats refuse. The official 1.6 schemas have the same
  types and formats
  ([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#conversion-rules)).
- **No array bounds.** `minItems` and `maxItems` are never emitted. The 1.5
  MeterValue `value` is 1..\* (1.5 §7.27), and an empty array is accepted.
- **1.2 StopTransaction `idTag`.** The specification gives it no length (1.2
  §6.32), against 15 elsewhere (1.2 §6.2, §6.22, §6.28). No rule adds one.

### Left out, and why

| Point                                                                                             | Sections                        | Why                                                                 |
| ------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------- |
| `configurationKey` of the GetConfiguration response: optional by one column, mandatory by another | 1.5 §6.20                       | the specification contradicts itself; the schema leaves it optional |
| `connectorId` of the MeterValues request: the type cell and the description give two lower bounds | 1.2 §6.20, 1.5 §6.27            | the rule takes the type cell                                        |
| At least one element in `values`                                                                  | 1.5 §4.7 (against 0..\*)        | prose only                                                          |
| `currentTime` and `heartbeatInterval` when the station is accepted                                | 1.2 §4.2 (against 0..1 in §6.3) | prose only                                                          |
| `reservationId` when a reservation ends                                                           | 1.5 §4.8, §5.11                 | prose only                                                          |
| `data` of the DataTransfer response for an unknown vendor, and the spelling of that status        | 1.5 §4.3, §7.14                 | prose only; the schema has the spelling of §7.14                    |
| `fileName` when there is no file                                                                  | 1.2 §5.4, 1.5 §5.7              | prose only                                                          |
| The values 0 and -1 of `listVersion`                                                              | 1.5 §5.8                        | prose only                                                          |
| Case-insensitive strings                                                                          | 1.5 §3.8                        | not a constraint on a payload                                       |
| Defaults of the MeterValue attributes                                                             | 1.5 §7.24, §7.27                | not a constraint on a payload                                       |
| Names of the configuration keys                                                                   | 1.2 §6.8, 1.5 §6.9.1            | not a limit on `key`                                                |
| Cardinality of the MeterValue `timestamp` and `value`                                             | 1.2 §7.11                       | not stated; the schema requires both, from the WSDL                 |
| Cardinality of the IdTagInfo fields                                                               | 1.2 §7.10, 1.5 §7.19            | not in a column; the descriptions agree with the schema             |
| `NameString`, `SerialNumberString` and `VersionString`                                            | 1.5 §7.29, §7.35, §7.42         | no field uses them                                                  |

## What the project does not claim

- The binding is not an OCA binding, and its schemas are not OCA schemas.
- The project claims no OCA conformance and no interoperability for 1.2 and 1.5
  over JSON. A peer may follow the GIR page, the limits of the specification,
  another mapping or other frame rules.
- The 1.2 and 1.5 sessions run over the memory link and over WebSocket. The
  only external peer is SteVe 3.15.0, as a CSMS, and what its replay shows,
  differences included, is in
  [OCPP 1.2J and 1.5J interoperability](interop/legacy-json.md): one peer, no
  external station for the CSMS role.
- The matrix compares schemas. It does not show that the derivation is right for
  1.2 or 1.5.
- The redistribution of the derived schemas and of the divergence rules is not
  cleared under the upstream notices
  ([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#redistribution-review)).
