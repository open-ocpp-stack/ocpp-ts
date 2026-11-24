// The enumerations of OCPP 1.2 and 1.5, written out from the data types (§7) of
// the two specifications and not from the derived schemas (ADR 0008): a member
// that the schemas lost, gained or respelled turns these tests red.
import { describe, expect, it } from "vite-plus/test";

import { payloadsOf } from "./legacy-payloads.js";
import type { LegacyPayload, LegacyVersion } from "./legacy-payloads.js";
import { changed, schemaSets, validators } from "./legacy-validators.js";

type Kind = LegacyPayload["kind"];
interface Enumeration {
  readonly name: string;
  readonly section: string;
  readonly members: readonly string[];
  /** Action, kind and instance pointer, with the index 0 in arrays. */
  readonly fields: readonly `${string} ${Kind} /${string}`[];
}

const enumerations: Readonly<Record<LegacyVersion, readonly Enumeration[]>> = {
  "1.2": [
    {
      name: "AuthorizationStatus",
      section: "7.1",
      members: ["Accepted", "Blocked", "Expired", "Invalid", "ConcurrentTx"],
      fields: [
        "Authorize response /idTagInfo/status",
        "StartTransaction response /idTagInfo/status",
        "StopTransaction response /idTagInfo/status",
      ],
    },
    {
      name: "AvailabilityStatus",
      section: "7.2",
      members: ["Accepted", "Rejected", "Scheduled"],
      fields: ["ChangeAvailability response /status"],
    },
    {
      name: "AvailabilityType",
      section: "7.3",
      members: ["Inoperative", "Operative"],
      fields: ["ChangeAvailability request /type"],
    },
    {
      name: "ChargePointErrorCode",
      section: "7.4",
      members: [
        "ConnectorLockFailure",
        "HighTemperature",
        "Mode3Error",
        "NoError",
        "PowerMeterFailure",
        "PowerSwitchFailure",
        "ReaderFailure",
        "ResetFailure",
      ],
      fields: ["StatusNotification request /errorCode"],
    },
    {
      name: "ChargePointStatus",
      section: "7.5",
      members: ["Available", "Occupied", "Unavailable", "Faulted"],
      fields: ["StatusNotification request /status"],
    },
    {
      name: "ClearCacheStatus",
      section: "7.6",
      members: ["Accepted", "Rejected"],
      fields: ["ClearCache response /status"],
    },
    {
      name: "ConfigurationStatus",
      section: "7.7",
      members: ["Accepted", "Rejected", "NotSupported"],
      fields: ["ChangeConfiguration response /status"],
    },
    {
      name: "DiagnosticsStatus",
      section: "7.8",
      members: ["Uploaded", "UploadFailed"],
      fields: ["DiagnosticsStatusNotification request /status"],
    },
    {
      name: "FirmwareStatus",
      section: "7.9",
      members: ["Downloaded", "DownloadFailed", "InstallationFailed", "Installed"],
      fields: ["FirmwareStatusNotification request /status"],
    },
    {
      name: "RegistrationStatus",
      section: "7.12",
      members: ["Accepted", "Rejected"],
      fields: ["BootNotification response /status"],
    },
    {
      name: "RemoteStartStopStatus",
      section: "7.13",
      members: ["Accepted", "Rejected"],
      fields: ["RemoteStartTransaction response /status", "RemoteStopTransaction response /status"],
    },
    {
      name: "ResetStatus",
      section: "7.14",
      members: ["Accepted", "Rejected"],
      fields: ["Reset response /status"],
    },
    {
      name: "ResetType",
      section: "7.15",
      members: ["Hard", "Soft"],
      fields: ["Reset request /type"],
    },
    {
      name: "UnlockStatus",
      section: "7.16",
      members: ["Accepted", "Rejected"],
      fields: ["UnlockConnector response /status"],
    },
  ],
  "1.5": [
    {
      name: "AuthorizationStatus",
      section: "7.2",
      members: ["Accepted", "Blocked", "Expired", "Invalid", "ConcurrentTx"],
      fields: [
        "Authorize response /idTagInfo/status",
        "SendLocalList request /localAuthorisationList/0/idTagInfo/status",
        "StartTransaction response /idTagInfo/status",
        "StopTransaction response /idTagInfo/status",
      ],
    },
    {
      name: "AvailabilityStatus",
      section: "7.3",
      members: ["Accepted", "Rejected", "Scheduled"],
      fields: ["ChangeAvailability response /status"],
    },
    {
      name: "AvailabilityType",
      section: "7.4",
      members: ["Inoperative", "Operative"],
      fields: ["ChangeAvailability request /type"],
    },
    {
      name: "CancelReservationStatus",
      section: "7.5",
      members: ["Accepted", "Rejected"],
      fields: ["CancelReservation response /status"],
    },
    {
      name: "ChargePointErrorCode",
      section: "7.7",
      members: [
        "ConnectorLockFailure",
        "GroundFailure",
        "HighTemperature",
        "Mode3Error",
        "NoError",
        "OtherError",
        "OverCurrentFailure",
        "PowerMeterFailure",
        "PowerSwitchFailure",
        "ReaderFailure",
        "ResetFailure",
        "UnderVoltage",
        "WeakSignal",
      ],
      fields: ["StatusNotification request /errorCode"],
    },
    {
      name: "ChargePointStatus",
      section: "7.10",
      members: ["Available", "Occupied", "Reserved", "Unavailable", "Faulted"],
      fields: ["StatusNotification request /status"],
    },
    {
      name: "ClearCacheStatus",
      section: "7.12",
      members: ["Accepted", "Rejected"],
      fields: ["ClearCache response /status"],
    },
    {
      name: "ConfigurationStatus",
      section: "7.13",
      members: ["Accepted", "Rejected", "NotSupported"],
      fields: ["ChangeConfiguration response /status"],
    },
    {
      name: "DataTransferStatus",
      section: "7.14",
      members: ["Accepted", "Rejected", "UnknownMessageId", "UnknownVendorId"],
      fields: ["DataTransfer response /status"],
    },
    {
      name: "DiagnosticsStatus",
      section: "7.15",
      members: ["Uploaded", "UploadFailed"],
      fields: ["DiagnosticsStatusNotification request /status"],
    },
    {
      name: "FirmwareStatus",
      section: "7.16",
      members: ["Downloaded", "DownloadFailed", "InstallationFailed", "Installed"],
      fields: ["FirmwareStatusNotification request /status"],
    },
    {
      name: "Location",
      section: "7.23",
      members: ["Inlet", "Outlet", "Body"],
      fields: [
        "MeterValues request /values/0/value/0/location",
        "StopTransaction request /transactionData/0/values/0/value/0/location",
      ],
    },
    {
      name: "Measurand",
      section: "7.24",
      members: [
        "Energy.Active.Export.Register",
        "Energy.Active.Import.Register",
        "Energy.Reactive.Export.Register",
        "Energy.Reactive.Import.Register",
        "Energy.Active.Export.Interval",
        "Energy.Active.Import.Interval",
        "Energy.Reactive.Export.Interval",
        "Energy.Reactive.Import.Interval",
        "Power.Active.Export",
        "Power.Active.Import",
        "Power.Reactive.Export",
        "Power.Reactive.Import",
        "Current.Export",
        "Current.Import",
        "Voltage",
        "Temperature",
      ],
      fields: [
        "MeterValues request /values/0/value/0/measurand",
        "StopTransaction request /transactionData/0/values/0/value/0/measurand",
      ],
    },
    {
      name: "ReadingContext",
      section: "7.28",
      members: [
        "Interruption.Begin",
        "Interruption.End",
        "Sample.Clock",
        "Sample.Periodic",
        "Transaction.Begin",
        "Transaction.End",
      ],
      fields: [
        "MeterValues request /values/0/value/0/context",
        "StopTransaction request /transactionData/0/values/0/value/0/context",
      ],
    },
    {
      name: "RegistrationStatus",
      section: "7.30",
      members: ["Accepted", "Rejected"],
      fields: ["BootNotification response /status"],
    },
    {
      name: "RemoteStartStopStatus",
      section: "7.31",
      members: ["Accepted", "Rejected"],
      fields: ["RemoteStartTransaction response /status", "RemoteStopTransaction response /status"],
    },
    {
      name: "ReservationStatus",
      section: "7.32",
      members: ["Accepted", "Faulted", "Occupied", "Rejected", "Unavailable"],
      fields: ["ReserveNow response /status"],
    },
    {
      name: "ResetStatus",
      section: "7.33",
      members: ["Accepted", "Rejected"],
      fields: ["Reset response /status"],
    },
    {
      name: "ResetType",
      section: "7.34",
      members: ["Hard", "Soft"],
      fields: ["Reset request /type"],
    },
    {
      name: "UnitOfMeasure",
      section: "7.37",
      members: ["Wh", "kWh", "varh", "kvarh", "W", "kW", "var", "kvar", "Amp", "Volt", "Celsius"],
      fields: [
        "MeterValues request /values/0/value/0/unit",
        "StopTransaction request /transactionData/0/values/0/value/0/unit",
      ],
    },
    {
      name: "UnlockStatus",
      section: "7.38",
      members: ["Accepted", "Rejected"],
      fields: ["UnlockConnector response /status"],
    },
    {
      name: "UpdateStatus",
      section: "7.39",
      members: ["Accepted", "Failed", "HashError", "NotSupported", "VersionMismatch"],
      fields: ["SendLocalList response /status"],
    },
    {
      name: "UpdateType",
      section: "7.40",
      members: ["Differential", "Full"],
      fields: ["SendLocalList request /updateType"],
    },
    {
      name: "ValueFormat",
      section: "7.41",
      members: ["Raw", "SignedData"],
      fields: [
        "MeterValues request /values/0/value/0/format",
        "StopTransaction request /transactionData/0/values/0/value/0/format",
      ],
    },
  ],
};
/** Distinct members, counted per enumeration, and the enumerations that hold them. */
const totals = {
  "1.2": { enumerations: 14, members: 43 },
  "1.5": { enumerations: 24, members: 105 },
};

type FieldMembers = readonly [field: string, members: readonly string[]];
const sorted = (fields: readonly FieldMembers[]): readonly FieldMembers[] =>
  fields
    .map(([field, members]) => [field, [...members].sort()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));

/** Every `enum` of a schema, by the instance pointer it applies to. */
const enumsOf = (schema: unknown, pointer: string): FieldMembers[] => {
  if (typeof schema !== "object" || schema === null) return [];
  const node = schema as Readonly<Record<string, unknown>>;
  return [
    ...("enum" in node ? [[pointer, node["enum"] as string[]] as const] : []),
    ...Object.entries(node["properties"] ?? {}).flatMap(([key, child]) =>
      enumsOf(child, `${pointer}/${key}`),
    ),
    ...enumsOf(node["items"], `${pointer}/0`),
  ];
};
const schemaEnums = (version: LegacyVersion): readonly FieldMembers[] =>
  (["request", "response"] as const).flatMap((kind) =>
    Object.entries(schemaSets[version][kind]).flatMap(([action, schema]) =>
      enumsOf(schema, `${action} ${kind} `),
    ),
  );

/** `member` with the case of its last letter changed. */
const respelled = (member: string): string => {
  const last = member.slice(-1);
  const upper = last.toUpperCase();
  return member.slice(0, -1) + (last === upper ? last.toLowerCase() : upper);
};

describe.each(["1.2", "1.5"] as const)("OCPP %s enumerations", (version) => {
  const pinned = enumerations[version].flatMap(({ name, section, members, fields }) =>
    fields.map((field) => ({ name, section, members, field })),
  );

  it("are all written out, with every member", () => {
    const members = enumerations[version].flatMap(({ name, members }) =>
      members.map((member) => `${name} ${member}`),
    );
    expect(new Set(enumerations[version].map(({ name }) => name)).size).toBe(
      totals[version].enumerations,
    );
    expect(members).toHaveLength(totals[version].members);
    expect(new Set(members).size).toBe(members.length);
  });

  it("are on the same fields as in the derived schemas, with the same members", () => {
    expect(sorted(schemaEnums(version))).toEqual(
      sorted(pinned.map(({ field, members }) => [field, members])),
    );
  });

  for (const { name, section, members, field } of pinned) {
    it(`${field} is checked against ${name} (§${section})`, () => {
      const [action, kind, pointer] = field.split(" ") as [string, Kind, string];
      const entry = payloadsOf(version).find(
        (candidate) =>
          candidate.index === 0 && candidate.action === action && candidate.kind === kind,
      );
      const validate = (value: string) =>
        validators[version].validate(
          action,
          kind as "request",
          changed(entry?.payload ?? {}, pointer, () => value),
        );
      for (const member of members) {
        expect(validate(member), member).toEqual({ ok: true, value: undefined });
        const other = respelled(member);
        expect(other).not.toBe(member);
        expect(members).not.toContain(other);
        expect(validate(other), other).toMatchObject({
          ok: false,
          error: { diagnostics: [{ instancePath: pointer, keyword: "enum" }] },
        });
      }
    });
  }
});
