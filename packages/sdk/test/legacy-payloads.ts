// Valid payloads of every OCPP 1.2 and 1.5 CALL action, written from the
// derived schemas (packages/sdk/derived-schemas). They belong to this project:
// the pinned archives contain no JSON schema for these versions (ADR 0008).
import type { ActionRole, CallAction, RequestOf, ResponseOf } from "../src/model/index.js";

export type LegacyVersion = "1.2" | "1.5";

/**
 * The first payload carries every property its schema declares, nested ones
 * included. The following ones leave out, between them, each optional
 * property: a property present in all of them is a required one.
 */
type Payloads<T> = readonly [T, ...(readonly T[])];
type Fixtures<V extends LegacyVersion> = {
  readonly [A in CallAction<V, ActionRole>]: {
    readonly request: Payloads<RequestOf<V, A>>;
    readonly response: Payloads<ResponseOf<V, A>>;
  };
};

const T0 = "2026-11-22T10:00:00Z";
const T1 = "2026-11-22T12:30:00.250+01:00";

const idTagInfos = [
  { status: "Accepted", expiryDate: T1, parentIdTag: "PARENT-01" },
  { status: "ConcurrentTx" },
] as const;

// The actions whose payload has the same properties in both versions.
const common = {
  Authorize: {
    request: [{ idTag: "04A2B3C4" }],
    response: [{ idTagInfo: idTagInfos[0] }, { idTagInfo: idTagInfos[1] }],
  },
  ChangeAvailability: {
    request: [{ connectorId: 0, type: "Inoperative" }],
    response: [{ status: "Scheduled" }],
  },
  ChangeConfiguration: {
    request: [{ key: "HeartBeatInterval", value: "600" }],
    response: [{ status: "NotSupported" }],
  },
  ClearCache: { request: [{}], response: [{ status: "Accepted" }] },
  DiagnosticsStatusNotification: { request: [{ status: "UploadFailed" }], response: [{}] },
  FirmwareStatusNotification: { request: [{ status: "InstallationFailed" }], response: [{}] },
  GetDiagnostics: {
    request: [
      {
        location: "ftp://user@logs.example.com/upload",
        startTime: T0,
        stopTime: T1,
        retries: 3,
        retryInterval: 60,
      },
      { location: "https://logs.example.com/" },
    ],
    response: [{ fileName: "diagnostics-2026-11-22.zip" }, {}],
  },
  Heartbeat: { request: [{}], response: [{ currentTime: T0 }] },
  RemoteStopTransaction: {
    request: [{ transactionId: 4711 }],
    response: [{ status: "Rejected" }],
  },
  RemoteStartTransaction: {
    request: [{ idTag: "04A2B3C4", connectorId: 2 }, { idTag: "04A2B3C4" }],
    response: [{ status: "Accepted" }],
  },
  Reset: { request: [{ type: "Soft" }], response: [{ status: "Accepted" }] },
  UnlockConnector: { request: [{ connectorId: 1 }], response: [{ status: "Rejected" }] },
  UpdateFirmware: {
    request: [
      {
        retrieveDate: T1,
        location: "https://firmware.example.com/v2.bin",
        retries: 2,
        retryInterval: 30,
      },
      { retrieveDate: T0, location: "ftp://firmware.example.com/v2.bin" },
    ],
    response: [{}],
  },
} as const;

const bootNotificationRequests = [
  {
    chargePointVendor: "Vendor",
    chargePointModel: "Model-22",
    chargePointSerialNumber: "CP-0001",
    chargeBoxSerialNumber: "CB-0001",
    firmwareVersion: "1.4.2",
    iccid: "8933000000000000000",
    imsi: "208010000000000",
    meterType: "Meter-3P",
    meterSerialNumber: "MT-0001",
  },
  { chargePointVendor: "Vendor", chargePointModel: "Model-22" },
] as const;

const startTransactionResponses = [
  { transactionId: 4711, idTagInfo: idTagInfos[0] },
  { transactionId: 0, idTagInfo: idTagInfos[1] },
] as const;

const stopTransactionResponses = [
  { idTagInfo: idTagInfos[0] },
  { idTagInfo: idTagInfos[1] },
  {},
] as const;

const fixtures12: Fixtures<"1.2"> = {
  ...common,
  BootNotification: {
    request: bootNotificationRequests,
    response: [
      { status: "Accepted", currentTime: T0, heartbeatInterval: 300 },
      { status: "Rejected" },
    ],
  },
  MeterValues: {
    request: [
      { connectorId: 1, values: [{ timestamp: T0, value: 1250 }] },
      { connectorId: 0, values: [] },
      { connectorId: 0 },
    ],
    response: [{}],
  },
  StartTransaction: {
    request: [{ connectorId: 1, idTag: "04A2B3C4", timestamp: T0, meterStart: 1000 }],
    response: startTransactionResponses,
  },
  StatusNotification: {
    request: [{ connectorId: 1, status: "Occupied", errorCode: "Mode3Error" }],
    response: [{}],
  },
  StopTransaction: {
    request: [
      { transactionId: 4711, idTag: "04A2B3C4", timestamp: T1, meterStop: 9000 },
      { transactionId: 4711, timestamp: T1, meterStop: 9000 },
    ],
    response: stopTransactionResponses,
  },
};

const meterValues15 = [
  {
    timestamp: T0,
    value: [
      {
        value: "1250.5",
        context: "Sample.Periodic",
        format: "Raw",
        measurand: "Energy.Active.Import.Register",
        location: "Outlet",
        unit: "kWh",
      },
      { value: "231" },
    ],
  },
] as const;

const fixtures15: Fixtures<"1.5"> = {
  ...common,
  BootNotification: {
    request: bootNotificationRequests,
    response: [{ status: "Accepted", currentTime: T0, heartbeatInterval: 300 }],
  },
  CancelReservation: { request: [{ reservationId: 12 }], response: [{ status: "Rejected" }] },
  DataTransfer: {
    request: [
      { vendorId: "com.example", messageId: "Tariff", data: '{"price":1}' },
      { vendorId: "com.example" },
    ],
    response: [{ status: "Accepted", data: "ok" }, { status: "UnknownVendorId" }],
  },
  GetConfiguration: {
    request: [{ key: ["HeartBeatInterval", "ResetRetries"] }, {}],
    response: [
      {
        configurationKey: [
          { key: "HeartBeatInterval", readonly: false, value: "600" },
          { key: "ResetRetries", readonly: true },
        ],
        unknownKey: ["NoSuchKey"],
      },
      {},
    ],
  },
  GetLocalListVersion: { request: [{}], response: [{ listVersion: 7 }] },
  MeterValues: {
    request: [
      { connectorId: 1, transactionId: 4711, values: meterValues15 },
      { connectorId: 1, values: [] },
      { connectorId: 0 },
    ],
    response: [{}],
  },
  ReserveNow: {
    request: [
      {
        connectorId: 1,
        expiryDate: T1,
        idTag: "04A2B3C4",
        parentIdTag: "PARENT-01",
        reservationId: 12,
      },
      { connectorId: 0, expiryDate: T0, idTag: "04A2B3C4", reservationId: 13 },
    ],
    response: [{ status: "Faulted" }],
  },
  SendLocalList: {
    request: [
      {
        updateType: "Full",
        listVersion: 8,
        localAuthorisationList: [
          { idTag: "04A2B3C4", idTagInfo: idTagInfos[0] },
          { idTag: "04A2B3C5", idTagInfo: idTagInfos[1] },
          { idTag: "04A2B3C6" },
        ],
        hash: "9f86d081",
      },
      { updateType: "Differential", listVersion: 9 },
    ],
    response: [{ status: "Accepted", hash: "9f86d081" }, { status: "VersionMismatch" }],
  },
  StartTransaction: {
    request: [
      { connectorId: 1, idTag: "04A2B3C4", timestamp: T0, meterStart: 1000, reservationId: 12 },
      { connectorId: 1, idTag: "04A2B3C4", timestamp: T0, meterStart: 1000 },
    ],
    response: startTransactionResponses,
  },
  StatusNotification: {
    request: [
      {
        connectorId: 1,
        status: "Reserved",
        errorCode: "OtherError",
        info: "Door open",
        timestamp: T1,
        vendorId: "com.example",
        vendorErrorCode: "E42",
      },
      { connectorId: 0, status: "Available", errorCode: "NoError" },
    ],
    response: [{}],
  },
  StopTransaction: {
    request: [
      {
        transactionId: 4711,
        idTag: "04A2B3C4",
        timestamp: T1,
        meterStop: 9000,
        transactionData: [{ values: meterValues15 }, {}],
      },
      { transactionId: 4711, timestamp: T1, meterStop: 9000 },
    ],
    response: stopTransactionResponses,
  },
};

export const legacyPayloads = { "1.2": fixtures12, "1.5": fixtures15 } as const;

export interface LegacyPayload {
  readonly version: LegacyVersion;
  readonly action: string;
  readonly kind: "request" | "response";
  /** Index in its list: 0 is the payload that carries every property. */
  readonly index: number;
  readonly payload: object;
}

/** Every payload of one version, in table order. */
export const payloadsOf = (version: LegacyVersion): readonly LegacyPayload[] =>
  Object.entries<Fixtures<LegacyVersion>[keyof Fixtures<LegacyVersion>]>(
    legacyPayloads[version],
  ).flatMap(([action, fixture]) =>
    (["request", "response"] as const).flatMap((kind) =>
      fixture[kind].map((payload, index) => ({ version, action, kind, index, payload })),
    ),
  );
