// Golden wire exchanges of OCPP 1.2 and 1.5 (ADR 0008): each text and its frame
// are written by hand, and no golden is derived from legacy-payloads.ts. The
// frame rules shared with 1.6 are in wire-golden and wire-refusals.
import { describe, expect, it } from "vite-plus/test";
import { decodeFrame, encodeFrame } from "../src/index.js";
import { actionCatalog } from "../src/model/index.js";
import type { Result } from "../src/model/index.js";
import { authorizeAction, createValidator } from "../src/validation/index.js";
import type { AuthorizationInput, ValidationFailure } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import type { LegacyVersion } from "./legacy-payloads.js";

type Kind = "request" | "response";
type Payload = Readonly<Record<string, unknown>>;
type Golden<Frame> = readonly [wire: string, frame: Frame];
interface Exchange {
  readonly sender: "station" | "csms";
  readonly call: Golden<readonly [type: 2, id: string, action: string, payload: Payload]>;
  readonly result: Golden<readonly [type: 3, id: string, payload: Payload]>;
}
interface LegacyValidator {
  safeParse(
    action: string,
    kind: Kind,
    payload: unknown,
  ): Result<unknown, ValidationFailure<LegacyVersion>>;
}

const versions = ["1.2", "1.5"] as const;
const block = { specificationDivergences: "block" } as const;
const validators: Readonly<Record<LegacyVersion, LegacyValidator>> = {
  "1.2": createValidator({ version: "1.2", schemas: v12, ...block }),
  "1.5": createValidator({ version: "1.5", schemas: v15, ...block }),
};
const schemaSets: Readonly<
  Record<LegacyVersion, Readonly<Record<Kind, Readonly<Record<string, unknown>>>>>
> = { "1.2": v12, "1.5": v15 };

// prettier-ignore
const exchanges: Readonly<Record<LegacyVersion, readonly Exchange[]>> = {
  "1.2": [
    {
      sender: "station",
      call: [
        '[2,"c12-boot","BootNotification",{"chargePointVendor":"Nordlicht","chargePointModel":"NL-7 Duo","chargePointSerialNumber":"NL7-000482","chargeBoxSerialNumber":"BX-7781","firmwareVersion":"4.2.0-rc1","iccid":"8988303000001234567","imsi":"901405550000123","meterType":"EM-340","meterSerialNumber":"M-55120"}]',
        [2, "c12-boot", "BootNotification", {
          chargePointVendor: "Nordlicht", chargePointModel: "NL-7 Duo", chargePointSerialNumber: "NL7-000482",
          chargeBoxSerialNumber: "BX-7781", firmwareVersion: "4.2.0-rc1", iccid: "8988303000001234567",
          imsi: "901405550000123", meterType: "EM-340", meterSerialNumber: "M-55120",
        }],
      ],
      result: [
        '[3,"c12-boot",{"status":"Accepted","currentTime":"2026-03-14T08:15:30.250Z","heartbeatInterval":900}]',
        [3, "c12-boot", { status: "Accepted", currentTime: "2026-03-14T08:15:30.250Z", heartbeatInterval: 900 }],
      ],
    },
    {
      sender: "station",
      call: ['[2,"c12-auth","Authorize",{"idTag":"TAG-7F3A"}]', [2, "c12-auth", "Authorize", { idTag: "TAG-7F3A" }]],
      result: [
        '[3,"c12-auth",{"idTagInfo":{"status":"Expired","expiryDate":"2026-01-31T23:59:59Z","parentIdTag":"FLEET-12"}}]',
        [3, "c12-auth", { idTagInfo: { status: "Expired", expiryDate: "2026-01-31T23:59:59Z", parentIdTag: "FLEET-12" } }],
      ],
    },
    {
      sender: "station",
      call: ['[2,"c12-beat","Heartbeat",{}]', [2, "c12-beat", "Heartbeat", {}]],
      result: ['[3,"c12-beat",{"currentTime":"2026-03-14T08:30:30Z"}]', [3, "c12-beat", { currentTime: "2026-03-14T08:30:30Z" }]],
    },
    {
      sender: "station",
      call: [
        '[2,"c12-start","StartTransaction",{"connectorId":2,"idTag":"TAG-7F3A","timestamp":"2026-03-14T09:00:00+01:00","meterStart":10450}]',
        [2, "c12-start", "StartTransaction", { connectorId: 2, idTag: "TAG-7F3A", timestamp: "2026-03-14T09:00:00+01:00", meterStart: 10450 }],
      ],
      result: [
        '[3,"c12-start",{"transactionId":731,"idTagInfo":{"status":"Accepted","expiryDate":"2027-01-01T00:00:00Z","parentIdTag":"FLEET-12"}}]',
        [3, "c12-start", { transactionId: 731, idTagInfo: { status: "Accepted", expiryDate: "2027-01-01T00:00:00Z", parentIdTag: "FLEET-12" } }],
      ],
    },
    {
      sender: "station",
      call: [
        '[2,"c12-stop","StopTransaction",{"transactionId":731,"idTag":"TAG-7F3A","timestamp":"2026-03-14T10:05:12Z","meterStop":18730}]',
        [2, "c12-stop", "StopTransaction", { transactionId: 731, idTag: "TAG-7F3A", timestamp: "2026-03-14T10:05:12Z", meterStop: 18730 }],
      ],
      result: [
        '[3,"c12-stop",{"idTagInfo":{"status":"ConcurrentTx","expiryDate":"2027-01-01T00:00:00Z","parentIdTag":"FLEET-12"}}]',
        [3, "c12-stop", { idTagInfo: { status: "ConcurrentTx", expiryDate: "2027-01-01T00:00:00Z", parentIdTag: "FLEET-12" } }],
      ],
    },
    {
      sender: "station",
      call: [
        '[2,"c12-meter","MeterValues",{"connectorId":0,"values":[{"timestamp":"2026-03-14T09:15:00Z","value":12200},{"timestamp":"2026-03-14T09:30:00Z","value":-15}]}]',
        [2, "c12-meter", "MeterValues", {
          connectorId: 0,
          values: [{ timestamp: "2026-03-14T09:15:00Z", value: 12200 }, { timestamp: "2026-03-14T09:30:00Z", value: -15 }],
        }],
      ],
      result: ['[3,"c12-meter",{}]', [3, "c12-meter", {}]],
    },
    {
      sender: "station",
      call: [
        '[2,"c12-status","StatusNotification",{"connectorId":1,"status":"Faulted","errorCode":"ReaderFailure"}]',
        [2, "c12-status", "StatusNotification", { connectorId: 1, status: "Faulted", errorCode: "ReaderFailure" }],
      ],
      result: ['[3,"c12-status",{}]', [3, "c12-status", {}]],
    },
    {
      // connectorId, which the 1.2 WSDL omits, breaks a rule at "block": see wire-legacy-refusals.
      sender: "csms",
      call: ['[2,"c12-remote","RemoteStartTransaction",{"idTag":"APP-00017"}]', [2, "c12-remote", "RemoteStartTransaction", { idTag: "APP-00017" }]],
      result: ['[3,"c12-remote",{"status":"Rejected"}]', [3, "c12-remote", { status: "Rejected" }]],
    },
    {
      sender: "csms",
      call: [
        '[2,"c12-diag","GetDiagnostics",{"location":"ftp://upload.example.net/nl7/","startTime":"2026-03-13T00:00:00Z","stopTime":"2026-03-14T00:00:00Z","retries":3,"retryInterval":60}]',
        [2, "c12-diag", "GetDiagnostics", {
          location: "ftp://upload.example.net/nl7/", startTime: "2026-03-13T00:00:00Z", stopTime: "2026-03-14T00:00:00Z",
          retries: 3, retryInterval: 60,
        }],
      ],
      result: ['[3,"c12-diag",{"fileName":"nl7-000482.log"}]', [3, "c12-diag", { fileName: "nl7-000482.log" }]],
    },
  ],
  "1.5": [
    {
      sender: "station",
      call: [
        '[2,"c15-boot","BootNotification",{"chargePointVendor":"Aubrac Energie","chargePointModel":"AE22-Wall","chargePointSerialNumber":"AE22-2026-0091","chargeBoxSerialNumber":"CB-4410","firmwareVersion":"2.9.14","iccid":"8933010000009876543","imsi":"208015550000456","meterType":"DIN-3P","meterSerialNumber":"DIN-883021"}]',
        [2, "c15-boot", "BootNotification", {
          chargePointVendor: "Aubrac Energie", chargePointModel: "AE22-Wall", chargePointSerialNumber: "AE22-2026-0091",
          chargeBoxSerialNumber: "CB-4410", firmwareVersion: "2.9.14", iccid: "8933010000009876543",
          imsi: "208015550000456", meterType: "DIN-3P", meterSerialNumber: "DIN-883021",
        }],
      ],
      result: [
        '[3,"c15-boot",{"status":"Rejected","currentTime":"2026-05-02T17:40:00Z","heartbeatInterval":0}]',
        [3, "c15-boot", { status: "Rejected", currentTime: "2026-05-02T17:40:00Z", heartbeatInterval: 0 }],
      ],
    },
    {
      sender: "station",
      call: ['[2,"c15-auth","Authorize",{"idTag":"BADGE-42"}]', [2, "c15-auth", "Authorize", { idTag: "BADGE-42" }]],
      result: [
        '[3,"c15-auth",{"idTagInfo":{"status":"Blocked","expiryDate":"2026-12-31T12:00:00Z","parentIdTag":"GROUP-9"}}]',
        [3, "c15-auth", { idTagInfo: { status: "Blocked", expiryDate: "2026-12-31T12:00:00Z", parentIdTag: "GROUP-9" } }],
      ],
    },
    {
      sender: "station",
      call: ['[2,"c15-beat","Heartbeat",{}]', [2, "c15-beat", "Heartbeat", {}]],
      result: ['[3,"c15-beat",{"currentTime":"2026-05-02T17:45:00.001Z"}]', [3, "c15-beat", { currentTime: "2026-05-02T17:45:00.001Z" }]],
    },
    {
      sender: "station",
      call: [
        '[2,"c15-start","StartTransaction",{"connectorId":1,"idTag":"BADGE-42","timestamp":"2026-05-02T18:00:00Z","meterStart":0,"reservationId":66}]',
        [2, "c15-start", "StartTransaction", { connectorId: 1, idTag: "BADGE-42", timestamp: "2026-05-02T18:00:00Z", meterStart: 0, reservationId: 66 }],
      ],
      result: [
        '[3,"c15-start",{"transactionId":9001,"idTagInfo":{"status":"Accepted","expiryDate":"2026-12-31T12:00:00Z","parentIdTag":"GROUP-9"}}]',
        [3, "c15-start", { transactionId: 9001, idTagInfo: { status: "Accepted", expiryDate: "2026-12-31T12:00:00Z", parentIdTag: "GROUP-9" } }],
      ],
    },
    {
      sender: "station",
      call: [
        '[2,"c15-stop","StopTransaction",{"transactionId":9001,"idTag":"BADGE-42","timestamp":"2026-05-02T19:30:00Z","meterStop":14250,"transactionData":[{"values":[{"timestamp":"2026-05-02T18:00:00Z","value":[{"value":"0","context":"Transaction.Begin","format":"Raw","measurand":"Energy.Active.Import.Register","location":"Outlet","unit":"Wh"}]},{"timestamp":"2026-05-02T19:30:00Z","value":[{"value":"14250","context":"Transaction.End","format":"Raw","measurand":"Energy.Active.Import.Register","location":"Outlet","unit":"Wh"},{"value":"41.5","context":"Transaction.End","format":"Raw","measurand":"Temperature","location":"Body","unit":"Celsius"}]}]}]}]',
        [2, "c15-stop", "StopTransaction", {
          transactionId: 9001, idTag: "BADGE-42", timestamp: "2026-05-02T19:30:00Z", meterStop: 14250,
          transactionData: [{
            values: [
              {
                timestamp: "2026-05-02T18:00:00Z",
                value: [{ value: "0", context: "Transaction.Begin", format: "Raw", measurand: "Energy.Active.Import.Register", location: "Outlet", unit: "Wh" }],
              },
              {
                timestamp: "2026-05-02T19:30:00Z",
                value: [
                  { value: "14250", context: "Transaction.End", format: "Raw", measurand: "Energy.Active.Import.Register", location: "Outlet", unit: "Wh" },
                  { value: "41.5", context: "Transaction.End", format: "Raw", measurand: "Temperature", location: "Body", unit: "Celsius" },
                ],
              },
            ],
          }],
        }],
      ],
      result: [
        '[3,"c15-stop",{"idTagInfo":{"status":"Invalid","expiryDate":"2026-12-31T12:00:00Z","parentIdTag":"GROUP-9"}}]',
        [3, "c15-stop", { idTagInfo: { status: "Invalid", expiryDate: "2026-12-31T12:00:00Z", parentIdTag: "GROUP-9" } }],
      ],
    },
    {
      sender: "station",
      call: [
        '[2,"c15-meter","MeterValues",{"connectorId":1,"transactionId":9001,"values":[{"timestamp":"2026-05-02T18:15:00Z","value":[{"value":"3.6","context":"Sample.Clock","format":"Raw","measurand":"Energy.Active.Import.Interval","location":"Inlet","unit":"kWh"},{"value":"c2lnbmVk","context":"Interruption.End","format":"SignedData","measurand":"Current.Import","location":"Outlet","unit":"Amp"}]}]}]',
        [2, "c15-meter", "MeterValues", {
          connectorId: 1, transactionId: 9001,
          values: [{
            timestamp: "2026-05-02T18:15:00Z",
            value: [
              { value: "3.6", context: "Sample.Clock", format: "Raw", measurand: "Energy.Active.Import.Interval", location: "Inlet", unit: "kWh" },
              { value: "c2lnbmVk", context: "Interruption.End", format: "SignedData", measurand: "Current.Import", location: "Outlet", unit: "Amp" },
            ],
          }],
        }],
      ],
      result: ['[3,"c15-meter",{}]', [3, "c15-meter", {}]],
    },
    {
      sender: "station",
      call: [
        '[2,"c15-status","StatusNotification",{"connectorId":0,"status":"Reserved","errorCode":"OtherError","info":"Door open","timestamp":"2026-05-02T18:20:00Z","vendorId":"net.example.aubrac","vendorErrorCode":"E-117"}]',
        [2, "c15-status", "StatusNotification", {
          connectorId: 0, status: "Reserved", errorCode: "OtherError", info: "Door open",
          timestamp: "2026-05-02T18:20:00Z", vendorId: "net.example.aubrac", vendorErrorCode: "E-117",
        }],
      ],
      result: ['[3,"c15-status",{}]', [3, "c15-status", {}]],
    },
    {
      sender: "csms",
      call: [
        '[2,"c15-remote","RemoteStartTransaction",{"idTag":"BADGE-42","connectorId":1}]',
        [2, "c15-remote", "RemoteStartTransaction", { idTag: "BADGE-42", connectorId: 1 }],
      ],
      result: ['[3,"c15-remote",{"status":"Accepted"}]', [3, "c15-remote", { status: "Accepted" }]],
    },
    {
      sender: "csms",
      call: [
        '[2,"c15-diag","GetDiagnostics",{"location":"https://diag.example.org/in?cp=91","startTime":"2026-05-01T00:00:00Z","stopTime":"2026-05-02T00:00:00Z","retries":0,"retryInterval":120}]',
        [2, "c15-diag", "GetDiagnostics", {
          location: "https://diag.example.org/in?cp=91", startTime: "2026-05-01T00:00:00Z", stopTime: "2026-05-02T00:00:00Z",
          retries: 0, retryInterval: 120,
        }],
      ],
      result: ['[3,"c15-diag",{"fileName":"diag-0091.zip"}]', [3, "c15-diag", { fileName: "diag-0091.zip" }]],
    },
    {
      sender: "station",
      call: [
        '[2,"c15-data-up","DataTransfer",{"vendorId":"net.example.aubrac","messageId":"TiltAlarm","data":"{\\"angle\\":12}"}]',
        [2, "c15-data-up", "DataTransfer", { vendorId: "net.example.aubrac", messageId: "TiltAlarm", data: '{"angle":12}' }],
      ],
      result: ['[3,"c15-data-up",{"status":"Accepted","data":"noted"}]', [3, "c15-data-up", { status: "Accepted", data: "noted" }]],
    },
    {
      sender: "csms",
      call: [
        '[2,"c15-data-down","DataTransfer",{"vendorId":"net.example.aubrac","messageId":"ShowText","data":"Bienvenue à quai n° 4"}]',
        [2, "c15-data-down", "DataTransfer", { vendorId: "net.example.aubrac", messageId: "ShowText", data: "Bienvenue à quai n° 4" }],
      ],
      result: [
        '[3,"c15-data-down",{"status":"UnknownMessageId","data":"ShowText"}]',
        [3, "c15-data-down", { status: "UnknownMessageId", data: "ShowText" }],
      ],
    },
    {
      sender: "csms",
      call: [
        '[2,"c15-config","GetConfiguration",{"key":["HeartBeatInterval","QuaiCount"]}]',
        [2, "c15-config", "GetConfiguration", { key: ["HeartBeatInterval", "QuaiCount"] }],
      ],
      result: [
        '[3,"c15-config",{"configurationKey":[{"key":"HeartBeatInterval","readonly":false,"value":"900"}],"unknownKey":["QuaiCount"]}]',
        [3, "c15-config", { configurationKey: [{ key: "HeartBeatInterval", readonly: false, value: "900" }], unknownKey: ["QuaiCount"] }],
      ],
    },
    {
      sender: "csms",
      call: [
        '[2,"c15-reserve","ReserveNow",{"connectorId":0,"expiryDate":"2026-05-02T17:59:00Z","idTag":"BADGE-42","parentIdTag":"GROUP-9","reservationId":66}]',
        [2, "c15-reserve", "ReserveNow", { connectorId: 0, expiryDate: "2026-05-02T17:59:00Z", idTag: "BADGE-42", parentIdTag: "GROUP-9", reservationId: 66 }],
      ],
      result: ['[3,"c15-reserve",{"status":"Occupied"}]', [3, "c15-reserve", { status: "Occupied" }]],
    },
    {
      sender: "csms",
      call: ['[2,"c15-cancel","CancelReservation",{"reservationId":66}]', [2, "c15-cancel", "CancelReservation", { reservationId: 66 }]],
      result: ['[3,"c15-cancel",{"status":"Rejected"}]', [3, "c15-cancel", { status: "Rejected" }]],
    },
    {
      sender: "csms",
      call: ['[2,"c15-list","GetLocalListVersion",{}]', [2, "c15-list", "GetLocalListVersion", {}]],
      result: ['[3,"c15-list",{"listVersion":-1}]', [3, "c15-list", { listVersion: -1 }]],
    },
    {
      sender: "csms",
      call: [
        '[2,"c15-send","SendLocalList",{"updateType":"Differential","listVersion":5,"localAuthorisationList":[{"idTag":"BADGE-42","idTagInfo":{"status":"Accepted","expiryDate":"2026-12-31T12:00:00Z","parentIdTag":"GROUP-9"}},{"idTag":"BADGE-43"}],"hash":"9c1e77"}]',
        [2, "c15-send", "SendLocalList", {
          updateType: "Differential", listVersion: 5,
          localAuthorisationList: [
            { idTag: "BADGE-42", idTagInfo: { status: "Accepted", expiryDate: "2026-12-31T12:00:00Z", parentIdTag: "GROUP-9" } },
            { idTag: "BADGE-43" },
          ],
          hash: "9c1e77",
        }],
      ],
      result: ['[3,"c15-send",{"status":"VersionMismatch","hash":"41aa02"}]', [3, "c15-send", { status: "VersionMismatch", hash: "41aa02" }]],
    },
  ],
};

const rows = versions.flatMap((version) =>
  exchanges[version].map((exchange) => ({ version, action: exchange.call[1][2], ...exchange })),
);
/** Every text with the payload kind its frame carries. */
const texts = rows.flatMap(({ version, action, call, result }) => [
  { version, action, kind: "request" as const, wire: call[0], frame: call[1], payload: call[1][3] },
  {
    version,
    action,
    kind: "response" as const,
    wire: result[0],
    frame: result[1],
    payload: result[1][2],
  },
]);

const callsOf = (version: LegacyVersion): readonly string[] =>
  Object.entries(actionCatalog[version]).flatMap(([action, { CALL }]) =>
    CALL.length > 0 ? [action] : [],
  );

/** Pointers of the properties `schema` declares and the first value there lacks. */
const missing = (schema: unknown, value: unknown, path = ""): readonly string[] => {
  const { type, properties, items } = schema as Payload;
  if (type === "array") return missing(items, (value as readonly unknown[])[0], `${path}/0`);
  if (type !== "object") return value === undefined ? [path] : [];
  if (typeof value !== "object" || value === null) return [path];
  return Object.entries(properties as Payload).flatMap(([key, child]) =>
    Object.hasOwn(value, key)
      ? missing(child, (value as Payload)[key], `${path}/${key}`)
      : [`${path}/${key}`],
  );
};

describe("OCPP 1.2 and 1.5 golden exchanges", () => {
  it.each(texts)("$version $action $kind decodes to the hand-written frame", (text) => {
    const { version, wire, frame } = text;
    const decoded = decodeFrame(wire, { version });
    expect(decoded).toStrictEqual({ ok: true, raw: wire, frame });
    expect(decoded.raw).toBe(wire);
  });

  it.each(texts)("$version $action $kind encodes back to its text", (text) => {
    const { version, wire, frame } = text;
    expect(encodeFrame(frame as never, { version })).toStrictEqual({ ok: true, raw: wire });
  });

  it.each(rows)("$version $action is authorized from $sender", ({ version, action, sender }) => {
    const receiver = sender === "station" ? "csms" : "station";
    const input = { version, action, frame: "call", sender, receiver };
    expect(authorizeAction(input as AuthorizationInput)).toStrictEqual({
      ok: true,
      value: undefined,
    });
  });

  it.each(texts)("$version $action $kind is valid, without warnings, at block", (text) => {
    const { version, action, kind, payload } = text;
    const parsed = validators[version].safeParse(action, kind, payload);
    expect(parsed).toStrictEqual({ ok: true, value: payload });
    expect(Object.hasOwn(parsed, "warnings")).toBe(false);
  });

  it.each(texts)("$version $action $kind carries every declared property", (text) => {
    const { version, action, kind, payload } = text;
    const absent = missing(schemaSets[version][kind][action], payload);
    // The 1.2 connectorId, which the schema declares, breaks a rule at "block".
    const excepted = version === "1.2" && action === "RemoteStartTransaction" && kind === "request";
    expect(absent).toEqual(excepted ? ["/connectorId"] : []);
  });
});

// Actions answered by an empty object, on both versions.
const emptyResponses = [
  "DiagnosticsStatusNotification",
  "FirmwareStatusNotification",
  "MeterValues",
  "StatusNotification",
  "UpdateFirmware",
];

describe.each(versions)("OCPP %s empty responses", (version) => {
  it("are those of the schemas without properties", () => {
    const declared = callsOf(version).filter(
      (action) =>
        Object.keys((schemaSets[version].response[action] as Payload)["properties"] as object)
          .length === 0,
    );
    expect(declared.sort()).toEqual(emptyResponses);
  });

  it.each(emptyResponses)("%s decodes, validates and encodes {}", (action) => {
    const raw = '[3,"empty-1",{}]';
    const decoded = decodeFrame(raw, { version });
    expect(decoded).toStrictEqual({ ok: true, raw, frame: [3, "empty-1", {}] });
    if (!decoded.ok) throw new Error("expected a frame");
    expect(encodeFrame(decoded.frame as never, { version })).toStrictEqual({ ok: true, raw });
    expect(validators[version].safeParse(action, "response", decoded.frame[2])).toStrictEqual({
      ok: true,
      value: {},
    });
    expect(validators[version].safeParse(action, "response", { status: "Accepted" }).ok).toBe(
      false,
    );
  });
});

// What the other version refuses in a golden text, as `keyword instancePath`.
// Every text of a shared action that is not listed is valid on both versions.
const refusedByTheOther: Readonly<Record<string, readonly string[]>> = {
  "1.2 MeterValues request": ["type /values/0/value", "type /values/1/value"],
  "1.5 MeterValues request": ["additionalProperties ", "type /values/0/value"],
  "1.5 StartTransaction request": ["additionalProperties "],
  "1.5 StopTransaction request": ["additionalProperties "],
  "1.5 StatusNotification request": ["additionalProperties ", "enum /errorCode", "enum /status"],
  // At block only: the derived 1.2 schema admits connectorId.
  "1.5 RemoteStartTransaction request": ["additionalProperties "],
};
const shared = texts.filter(({ action }) => action in actionCatalog["1.2"]);

describe("a golden text read by the other version", () => {
  it.each(shared)("$version $action $kind", ({ version, action, kind, wire }) => {
    const other = version === "1.2" ? "1.5" : "1.2";
    const decoded = decodeFrame(wire, { version: other });
    if (!decoded.ok) throw new Error("expected a frame");
    const result = validators[other].safeParse(action, kind, decoded.frame.at(-1));
    const found = result.ok
      ? []
      : result.error.diagnostics.map(({ instancePath, keyword }) => `${keyword} ${instancePath}`);
    const expected = refusedByTheOther[`${version} ${action} ${kind}`] ?? [];
    expect([...new Set(found)].sort()).toEqual(expected);
  });

  it("lists only existing texts", () => {
    const names = shared.map(({ version, action, kind }) => `${version} ${action} ${kind}`);
    expect(names).toEqual(expect.arrayContaining(Object.keys(refusedByTheOther)));
  });
});
