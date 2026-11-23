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
    const sent = encodeFrame([3, messageId, { ...response }], { version });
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
error codes and the divergence rules.

Section references use the abbreviations of the [OCPP-J codec](ocpp-j-codec.md).
"1.2 §n" and "1.5 §n" are sections of the OCPP 1.2 and 1.5 specifications.

## Compatibility matrix

### Actions and directions

The last column tells the actions of the 1.6 specification from those of the
Security Whitepaper. Directions are those of the CALL. An action is `absent` from
a version that does not define it.

<!-- legacy-matrix:actions -->

| Action                             | 1.2            | 1.5            | 1.6            | Source of the 1.6 action |
| ---------------------------------- | -------------- | -------------- | -------------- | ------------------------ |
| `Authorize`                        | station → csms | station → csms | station → csms | specification            |
| `BootNotification`                 | station → csms | station → csms | station → csms | specification            |
| `CancelReservation`                | absent         | csms → station | csms → station | specification            |
| `CertificateSigned`                | absent         | absent         | csms → station | security-whitepaper      |
| `ChangeAvailability`               | csms → station | csms → station | csms → station | specification            |
| `ChangeConfiguration`              | csms → station | csms → station | csms → station | specification            |
| `ClearCache`                       | csms → station | csms → station | csms → station | specification            |
| `ClearChargingProfile`             | absent         | absent         | csms → station | specification            |
| `DataTransfer`                     | absent         | both           | both           | specification            |
| `DeleteCertificate`                | absent         | absent         | csms → station | security-whitepaper      |
| `DiagnosticsStatusNotification`    | station → csms | station → csms | station → csms | specification            |
| `ExtendedTriggerMessage`           | absent         | absent         | csms → station | security-whitepaper      |
| `FirmwareStatusNotification`       | station → csms | station → csms | station → csms | specification            |
| `GetCompositeSchedule`             | absent         | absent         | csms → station | specification            |
| `GetConfiguration`                 | absent         | csms → station | csms → station | specification            |
| `GetDiagnostics`                   | csms → station | csms → station | csms → station | specification            |
| `GetInstalledCertificateIds`       | absent         | absent         | csms → station | security-whitepaper      |
| `GetLocalListVersion`              | absent         | csms → station | csms → station | specification            |
| `GetLog`                           | absent         | absent         | csms → station | security-whitepaper      |
| `Heartbeat`                        | station → csms | station → csms | station → csms | specification            |
| `InstallCertificate`               | absent         | absent         | csms → station | security-whitepaper      |
| `LogStatusNotification`            | absent         | absent         | station → csms | security-whitepaper      |
| `MeterValues`                      | station → csms | station → csms | station → csms | specification            |
| `RemoteStartTransaction`           | csms → station | csms → station | csms → station | specification            |
| `RemoteStopTransaction`            | csms → station | csms → station | csms → station | specification            |
| `ReserveNow`                       | absent         | csms → station | csms → station | specification            |
| `Reset`                            | csms → station | csms → station | csms → station | specification            |
| `SecurityEventNotification`        | absent         | absent         | station → csms | security-whitepaper      |
| `SendLocalList`                    | absent         | csms → station | csms → station | specification            |
| `SetChargingProfile`               | absent         | absent         | csms → station | specification            |
| `SignCertificate`                  | absent         | absent         | station → csms | security-whitepaper      |
| `SignedFirmwareStatusNotification` | absent         | absent         | station → csms | security-whitepaper      |
| `SignedUpdateFirmware`             | absent         | absent         | csms → station | security-whitepaper      |
| `StartTransaction`                 | station → csms | station → csms | station → csms | specification            |
| `StatusNotification`               | station → csms | station → csms | station → csms | specification            |
| `StopTransaction`                  | station → csms | station → csms | station → csms | specification            |
| `TriggerMessage`                   | absent         | absent         | csms → station | specification            |
| `UnlockConnector`                  | csms → station | csms → station | csms → station | specification            |
| `UpdateFirmware`                   | csms → station | csms → station | csms → station | specification            |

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

<!-- legacy-matrix:verdicts -->

| Action                          | 1.2 in 1.6, request | 1.2 in 1.6, response | 1.5 in 1.6, request | 1.5 in 1.6, response | 1.2 in 1.5, request | 1.2 in 1.5, response |
| ------------------------------- | ------------------- | -------------------- | ------------------- | -------------------- | ------------------- | -------------------- |
| `Authorize`                     | subset              | subset               | same                | same                 | subset              | subset               |
| `BootNotification`              | subset              | no                   | same                | no                   | subset              | no                   |
| `CancelReservation`             | —                   | —                    | same                | same                 | —                   | —                    |
| `ChangeAvailability`            | subset              | same                 | subset              | same                 | same                | same                 |
| `ChangeConfiguration`           | same                | subset               | same                | subset               | same                | same                 |
| `ClearCache`                    | same                | same                 | same                | same                 | same                | same                 |
| `DataTransfer`                  | —                   | —                    | same                | same                 | —                   | —                    |
| `DiagnosticsStatusNotification` | subset              | same                 | subset              | same                 | same                | same                 |
| `FirmwareStatusNotification`    | subset              | same                 | subset              | same                 | same                | same                 |
| `GetConfiguration`              | —                   | —                    | same                | same                 | —                   | —                    |
| `GetDiagnostics`                | same                | same                 | same                | same                 | same                | same                 |
| `GetLocalListVersion`           | —                   | —                    | same                | same                 | —                   | —                    |
| `Heartbeat`                     | same                | same                 | same                | same                 | same                | same                 |
| `MeterValues`                   | no                  | same                 | no                  | same                 | no                  | same                 |
| `RemoteStartTransaction`        | subset              | same                 | subset              | same                 | subset              | same                 |
| `RemoteStopTransaction`         | same                | same                 | same                | same                 | same                | same                 |
| `ReserveNow`                    | —                   | —                    | subset              | same                 | —                   | —                    |
| `Reset`                         | same                | same                 | same                | same                 | same                | same                 |
| `SendLocalList`                 | —                   | —                    | no                  | no                   | —                   | —                    |
| `StartTransaction`              | subset              | subset               | subset              | same                 | subset              | subset               |
| `StatusNotification`            | no                  | same                 | no                  | same                 | subset              | same                 |
| `StopTransaction`               | no                  | subset               | no                  | same                 | no                  | subset               |
| `UnlockConnector`               | subset              | no                   | subset              | no                   | same                | same                 |
| `UpdateFirmware`                | same                | same                 | same                | same                 | same                | same                 |

<!-- /legacy-matrix:verdicts -->

The number of actions per verdict:

<!-- legacy-matrix:verdict-counts -->

| Verdict | 1.2 in 1.6, request | 1.2 in 1.6, response | 1.5 in 1.6, request | 1.5 in 1.6, response | 1.2 in 1.5, request | 1.2 in 1.5, response |
| ------- | ------------------- | -------------------- | ------------------- | -------------------- | ------------------- | -------------------- |
| same    | 7                   | 12                   | 13                  | 20                   | 11                  | 14                   |
| subset  | 8                   | 4                    | 7                   | 1                    | 5                   | 3                    |
| no      | 3                   | 2                    | 4                   | 3                    | 2                   | 1                    |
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

| Action                          | Message  | Field                             | 1.2                                | 1.5                                                                                                 | 1.6                                                                                                                                                          |
| ------------------------------- | -------- | --------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Authorize`                     | request  | `/idTag`                          | required string, max 15 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `Authorize`                     | response | `/idTagInfo/parentIdTag`          | optional string, max 15 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `BootNotification`              | request  | `/chargePointVendor`              | required string, max 20 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `BootNotification`              | request  | `/chargePointModel`               | required string, max 20 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `BootNotification`              | request  | `/chargePointSerialNumber`        | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `BootNotification`              | request  | `/chargeBoxSerialNumber`          | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `BootNotification`              | request  | `/firmwareVersion`                | optional string, max 20 (rule)     | optional string, max 50                                                                             | optional string, max 50                                                                                                                                      |
| `BootNotification`              | request  | `/iccid`                          | optional string, max 20 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `BootNotification`              | request  | `/imsi`                           | optional string, max 20 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `BootNotification`              | request  | `/meterType`                      | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `BootNotification`              | request  | `/meterSerialNumber`              | optional string, max 25 (rule)     | optional string, max 25                                                                             | optional string, max 25                                                                                                                                      |
| `BootNotification`              | response | `/status`                         | required enum                      | required enum                                                                                       | required enum + Pending                                                                                                                                      |
| `BootNotification`              | response | `/currentTime`                    | optional date-time                 | required date-time                                                                                  | required date-time                                                                                                                                           |
| `BootNotification`              | response | `/heartbeatInterval`              | optional integer                   | required integer                                                                                    | absent                                                                                                                                                       |
| `BootNotification`              | response | `/interval`                       | absent                             | absent                                                                                              | required integer                                                                                                                                             |
| `ChangeAvailability`            | request  | `/connectorId`                    | required integer, min 0 (rule)     | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `ChangeConfiguration`           | request  | `/key`                            | required string, max 50 (rule)     | required string, max 50 (rule)                                                                      | required string, max 50                                                                                                                                      |
| `ChangeConfiguration`           | request  | `/value`                          | required string, max 500 (rule)    | required string, max 500 (rule)                                                                     | required string, max 500                                                                                                                                     |
| `ChangeConfiguration`           | response | `/status`                         | required enum                      | required enum                                                                                       | required enum + RebootRequired                                                                                                                               |
| `DataTransfer`                  | request  | `/vendorId`                       | —                                  | required string, max 255 (rule)                                                                     | required string, max 255                                                                                                                                     |
| `DataTransfer`                  | request  | `/messageId`                      | —                                  | optional string, max 50 (rule)                                                                      | optional string, max 50                                                                                                                                      |
| `DiagnosticsStatusNotification` | request  | `/status`                         | required enum                      | required enum                                                                                       | required enum + Idle, Uploading                                                                                                                              |
| `FirmwareStatusNotification`    | request  | `/status`                         | required enum                      | required enum                                                                                       | required enum + Downloading, Idle, Installing                                                                                                                |
| `GetConfiguration`              | request  | `/key/*`                          | —                                  | string, max 50 (rule)                                                                               | string, max 50                                                                                                                                               |
| `GetConfiguration`              | response | `/configurationKey/*/key`         | —                                  | required string, max 50 (rule)                                                                      | required string, max 50                                                                                                                                      |
| `GetConfiguration`              | response | `/configurationKey/*/value`       | —                                  | optional string, max 500 (rule)                                                                     | optional string, max 500                                                                                                                                     |
| `GetConfiguration`              | response | `/unknownKey/*`                   | —                                  | string, max 50 (rule)                                                                               | string, max 50                                                                                                                                               |
| `GetDiagnostics`                | response | `/fileName`                       | optional string, max 255 (rule)    | optional string, max 255 (rule)                                                                     | optional string, max 255                                                                                                                                     |
| `MeterValues`                   | request  | `/connectorId`                    | required integer, min 0 (rule)     | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `MeterValues`                   | request  | `/values`                         | optional array                     | optional array                                                                                      | absent                                                                                                                                                       |
| `MeterValues`                   | request  | `/values/*/value`                 | required integer                   | required array                                                                                      | —                                                                                                                                                            |
| `MeterValues`                   | request  | `/transactionId`                  | absent                             | optional integer                                                                                    | optional integer                                                                                                                                             |
| `MeterValues`                   | request  | `/meterValue`                     | absent                             | absent                                                                                              | required array                                                                                                                                               |
| `RemoteStartTransaction`        | request  | `/idTag`                          | required string, max 15 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `RemoteStartTransaction`        | request  | `/connectorId`                    | optional integer, refused (rule)   | optional integer, min 1 (rule)                                                                      | optional integer                                                                                                                                             |
| `RemoteStartTransaction`        | request  | `/chargingProfile`                | absent                             | absent                                                                                              | optional object                                                                                                                                              |
| `ReserveNow`                    | request  | `/connectorId`                    | —                                  | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `SendLocalList`                 | request  | `/localAuthorisationList`         | —                                  | optional array                                                                                      | absent                                                                                                                                                       |
| `SendLocalList`                 | request  | `/hash`                           | —                                  | optional string, max 64 (rule)                                                                      | absent                                                                                                                                                       |
| `SendLocalList`                 | request  | `/localAuthorizationList`         | —                                  | absent                                                                                              | optional array                                                                                                                                               |
| `SendLocalList`                 | response | `/status`                         | —                                  | required enum + HashError                                                                           | required enum                                                                                                                                                |
| `SendLocalList`                 | response | `/hash`                           | —                                  | optional string, max 64 (rule)                                                                      | absent                                                                                                                                                       |
| `StartTransaction`              | request  | `/connectorId`                    | required integer, min 1 (rule)     | required integer, min 1 (rule)                                                                      | required integer                                                                                                                                             |
| `StartTransaction`              | request  | `/idTag`                          | required string, max 15 (rule)     | required string, max 20                                                                             | required string, max 20                                                                                                                                      |
| `StartTransaction`              | request  | `/reservationId`                  | absent                             | optional integer                                                                                    | optional integer                                                                                                                                             |
| `StartTransaction`              | response | `/idTagInfo/parentIdTag`          | optional string, max 15 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `StatusNotification`            | request  | `/connectorId`                    | required integer, min 0 (rule)     | required integer, min 0 (rule)                                                                      | required integer                                                                                                                                             |
| `StatusNotification`            | request  | `/status`                         | required enum + Occupied           | required enum + Occupied, Reserved                                                                  | required enum + Preparing, Charging, SuspendedEVSE, SuspendedEV, Finishing, Reserved                                                                         |
| `StatusNotification`            | request  | `/errorCode`                      | required enum + Mode3Error         | required enum + Mode3Error, GroundFailure, OverCurrentFailure, UnderVoltage, WeakSignal, OtherError | required enum + EVCommunicationError, GroundFailure, InternalError, LocalListConflict, OtherError, OverCurrentFailure, UnderVoltage, OverVoltage, WeakSignal |
| `StatusNotification`            | request  | `/info`                           | absent                             | optional string, max 50 (rule)                                                                      | optional string, max 50                                                                                                                                      |
| `StatusNotification`            | request  | `/timestamp`                      | absent                             | optional date-time                                                                                  | optional date-time                                                                                                                                           |
| `StatusNotification`            | request  | `/vendorId`                       | absent                             | optional string, max 255 (rule)                                                                     | optional string, max 255                                                                                                                                     |
| `StatusNotification`            | request  | `/vendorErrorCode`                | absent                             | optional string, max 50 (rule)                                                                      | optional string, max 50                                                                                                                                      |
| `StopTransaction`               | request  | `/idTag`                          | optional string                    | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `StopTransaction`               | request  | `/transactionData`                | absent                             | optional array                                                                                      | optional array                                                                                                                                               |
| `StopTransaction`               | request  | `/transactionData/*/values`       | —                                  | optional array                                                                                      | absent                                                                                                                                                       |
| `StopTransaction`               | request  | `/transactionData/*/timestamp`    | —                                  | absent                                                                                              | required date-time                                                                                                                                           |
| `StopTransaction`               | request  | `/transactionData/*/sampledValue` | —                                  | absent                                                                                              | required array                                                                                                                                               |
| `StopTransaction`               | request  | `/reason`                         | absent                             | absent                                                                                              | optional enum                                                                                                                                                |
| `StopTransaction`               | response | `/idTagInfo/parentIdTag`          | optional string, max 15 (rule)     | optional string, max 20                                                                             | optional string, max 20                                                                                                                                      |
| `UnlockConnector`               | request  | `/connectorId`                    | required integer, min 1 (rule)     | required integer, min 1 (rule)                                                                      | required integer                                                                                                                                             |
| `UnlockConnector`               | response | `/status`                         | required enum + Accepted, Rejected | required enum + Accepted, Rejected                                                                  | required enum + Unlocked, UnlockFailed, NotSupported                                                                                                         |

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
| lower bound | 5   | 7   |
| presence    | 1   | 0   |
| all         | 24  | 21  |

<!-- /legacy-matrix:rules -->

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

- **The WSDL governs.** 45 named rules cover points where a specification and
  its WSDLs disagree, with one level for all: `"ignore"`, `"warn"` (the default)
  or `"block"` ([validation](validation.md#specification-divergences)). They are
  lengths, lower bounds of `connectorId` and the presence of one property. No
  other constraint of the specifications has a rule: see
  [Left out, and why](#left-out-and-why).
- **1.5 MeterValue key.** The samples of a 1.5 meter value are under `value`, the
  XSD name (1.5 §7.27): `values[].value[].value`. The informative
  [GIR page](https://www.gir.fr/ocppjs/ocpp_1.5.shtml) writes `values`. Accepting
  that spelling is tracked in #24.
- **`heartbeatInterval`.** The 1.2 and 1.5 `BootNotification` response keeps this
  name (1.2 §6.3, 1.5 §6.4). It is not renamed to the 1.6 `interval`.
- **1.2 RemoteStartTransaction `connectorId`.** The specification lists it (1.2
  §6.22) and the WSDL omits it. The schema and the type have it, as the one
  exception of ADR 0008, and the rule
  `1.2-remote-start-transaction-connector-id` reports it at `"warn"` and refuses
  it at `"block"`. Its lower bound has no rule.
- **Frames and codes.** Envelope, message types, error codes and responses to
  refused frames are those of OCPP-J 1.6, anchored on J16 §3.1.2.
- **Message id.** A non-empty string of at most 36 characters (J16 §4.1.4). The
  informative [GIR specification](https://www.gir.fr/ocppjs/ocpp_srpc_spec.shtml)
  limits it to `[0-9A-Za-z]`, up to 36. The codec does not restrict the
  characters.
- **No CustomData and no DataTransfer on 1.2.** CustomData exists for 2.0.1 and
  2.1 only. 1.5 has `DataTransfer`, 1.2 does not.
- **No session.** `ProtocolProfile` has neither version: no session negotiates
  `ocpp1.2` or `ocpp1.5`.
- **Calibration.** The converter, applied to the 1.6 WSDLs, reproduces the
  official 1.6 core schemas except for a
  [closed list](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#evidence-for-the-mapping).
  The 1.6 WSDLs have no simple content, so the 1.5 MeterValue mapping is not
  calibrated.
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
- The replay against SteVe is tracked in #90.
- The matrix compares schemas. It does not show that the derivation is right for
  1.2 or 1.5.
- The redistribution of the derived schemas and of the divergence rules is not
  cleared under the upstream notices
  ([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#redistribution-review)).
