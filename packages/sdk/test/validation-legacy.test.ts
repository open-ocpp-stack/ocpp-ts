// OCPP 1.2 and 1.5 payloads against the derived schemas of their version
// (ADR 0008): every CALL action, both ways.
import { describe, expect, it } from "vite-plus/test";

import { actionCatalog } from "../src/model/index.js";
import { ValidationError, createValidator } from "../src/validation/index.js";
import type { ValidatorOptions } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";
import { legacyPayloads, payloadsOf } from "./legacy-payloads.js";
import type { LegacyPayload, LegacyVersion } from "./legacy-payloads.js";
import { changed, schemaSets, validators } from "./legacy-validators.js";

const versions = ["1.2", "1.5"] as const;
const callCounts = { "1.2": 18, "1.5": 24 };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every object of a payload, keyed by its path with the array indexes dropped. */
const objectsOf = (
  value: unknown,
  path = "",
): (readonly [string, Readonly<Record<string, unknown>>])[] => {
  if (Array.isArray(value)) return value.flatMap((item) => objectsOf(item, path + "/*"));
  if (!isObject(value)) return [];
  return [
    [path, value],
    ...Object.entries(value).flatMap(([key, child]) => objectsOf(child, `${path}/${key}`)),
  ];
};

interface Members {
  readonly declared: readonly string[];
  readonly required: readonly string[];
}

/** Declared and required properties that the payloads of one list tell apart. */
const membersOf = (payloads: readonly LegacyPayload[]): Record<string, Members> => {
  const groups: Record<string, Readonly<Record<string, unknown>>[]> = {};
  for (const { payload } of payloads) {
    for (const [path, object] of objectsOf(payload)) (groups[path] ??= []).push(object);
  }
  return Object.fromEntries(
    Object.entries(groups).map(([path, objects]) => {
      const declared = [...new Set(objects.flatMap((object) => Object.keys(object)))].sort();
      const required = declared.filter((key) => objects.every((object) => key in object));
      return [path, { declared, required }];
    }),
  );
};

/** The same two lists, read from a derived schema. */
const schemaMembers = (schema: unknown, path = ""): Record<string, Members> => {
  if (!isObject(schema)) return {};
  if (schema["type"] === "array") return schemaMembers(schema["items"], path + "/*");
  if (schema["type"] !== "object") return {};
  const properties = (schema["properties"] ?? {}) as Record<string, unknown>;
  const required = (schema["required"] ?? []) as string[];
  return Object.assign(
    { [path]: { declared: Object.keys(properties).sort(), required: [...required].sort() } },
    ...Object.entries(properties).map(([key, child]) => schemaMembers(child, `${path}/${key}`)),
  ) as Record<string, Members>;
};

describe.each(versions)("OCPP %s payload fixtures", (version) => {
  const callActions = Object.entries(actionCatalog[version])
    .filter(([, routes]) => routes.CALL.length > 0)
    .map(([action]) => action)
    .sort();
  const payloads = payloadsOf(version);

  it("cover every CALL action of the catalog, and nothing else", () => {
    expect(callActions).toHaveLength(callCounts[version]);
    expect(Object.keys(legacyPayloads[version]).sort()).toEqual(callActions);
  });

  for (const kind of ["request", "response"] as const) {
    it(`have a ${kind} for every CALL action`, () => {
      const covered = payloads.filter((entry) => entry.kind === kind && entry.index === 0);
      expect(covered.map(({ action }) => action).sort()).toEqual(callActions);
    });

    it(`carry every ${kind} property, and leave out each optional one`, () => {
      const schemas: Readonly<Record<string, unknown>> = schemaSets[version][kind];
      for (const action of callActions) {
        const list = payloads.filter((entry) => entry.action === action && entry.kind === kind);
        expect(membersOf(list), action).toEqual(schemaMembers(schemas[action]));
        const first = list.slice(0, 1).flatMap(({ payload }) => objectsOf(payload));
        for (const [path, { declared }] of Object.entries(schemaMembers(schemas[action]))) {
          const object = first.find(([candidate]) => candidate === path)?.[1];
          expect(Object.keys(object ?? {}).sort(), action + path).toEqual(declared);
        }
      }
    });
  }
});

/** The fixture that breaks a specification divergence rule: valid, with a warning by default. */
const connectorIdWarning = {
  rule: "1.2-remote-start-transaction-connector-id",
  instancePath: "",
  keyword: "additionalProperties",
  category: "structure",
  source: { document: "OCPP 1.2/OCPP 1.2 specification.pdf.pdf", section: "6.22" },
};

describe.each(versions)("OCPP %s valid payloads", (version) => {
  const validator = validators[version];

  it.each(payloadsOf(version))("$action $kind $index is accepted unchanged", (entry) => {
    const { action, payload } = entry;
    const kind = entry.kind as "request";
    const before = JSON.stringify(payload);
    const warned =
      version === "1.2" &&
      action === "RemoteStartTransaction" &&
      entry.kind === "request" &&
      entry.index === 0;
    const warnings = warned ? { warnings: [connectorIdWarning] } : {};
    const validated = validator.validate(action, kind, payload);
    expect(validated).toEqual({ ok: true, value: undefined, ...warnings });
    const parsed = validator.safeParse(action, kind, payload);
    expect(parsed).toEqual({ ok: true, value: payload, ...warnings });
    expect(parsed.ok && parsed.value).toBe(payload);
    expect(validator.parse(action, kind, payload)).toBe(payload);
    expect(JSON.stringify(payload)).toBe(before);
  });
});

// Expected faults. The codes are the OCPP-J 1.6 spellings, written out rather
// than read from categoryCodes, so that another version's row goes red here.
const faults = {
  additionalProperties: { category: "structure", code: "FormationViolation" },
  required: { category: "occurrence", code: "OccurenceConstraintViolation" },
  type: { category: "type", code: "TypeConstraintViolation" },
  format: { category: "type", code: "TypeConstraintViolation" },
  enum: { category: "value", code: "PropertyConstraintViolation" },
  maxLength: { category: "value", code: "PropertyConstraintViolation" },
  action: { category: "unknown-action", code: "NotImplemented" },
} as const;
const fault = (
  keyword: keyof typeof faults,
  instancePath: string,
  missingProperty?: string,
  constraint: { readonly expected?: string; readonly limit?: number } = {},
) => ({
  instancePath,
  keyword,
  ...(missingProperty !== undefined && { missingProperty }),
  ...constraint,
  // A payload that is no object at all is not the PDU structure.
  ...faults[keyword === "type" && instancePath === "" ? "additionalProperties" : keyword],
});

/** The `type` the derived schema declares at `pointer`, read by walking it here (#475). */
const typeAt = (
  version: LegacyVersion,
  { action, kind }: { readonly action: string; readonly kind: "request" | "response" },
  pointer: string,
): string => {
  let schema = (schemaSets[version][kind] as Readonly<Record<string, unknown>>)[action];
  for (const token of pointer.split("/").slice(1)) {
    const node = schema as Readonly<Record<string, unknown>>;
    schema =
      node["type"] === "array"
        ? node["items"]
        : (node["properties"] as Readonly<Record<string, unknown>>)[token];
  }
  return (schema as { readonly type: string }).type;
};
/** The diagnostic of a value of another type at `pointer`. */
const typeFault = (
  version: LegacyVersion,
  entry: { readonly action: string; readonly kind: "request" | "response" },
  pointer: string,
) => fault("type", pointer, undefined, { expected: typeAt(version, entry, pointer) });

const validate = (
  version: LegacyVersion,
  { action, kind }: Pick<LegacyPayload, "action" | "kind">,
  payload: unknown,
) => validators[version].validate(action, kind as "request", payload);
/** Diagnostics of a refused payload; `undefined` when it is accepted. */
const diagnosticsOf = (...args: Parameters<typeof validate>) => {
  const result = validate(...args);
  return result.ok ? undefined : result.error.diagnostics;
};

interface PayloadNode {
  readonly pointer: string;
  /** Last property name of the pointer: an array item takes its array's. */
  readonly name: string;
  readonly value: unknown;
}
const nodesOf = (value: unknown, pointer = "", name = ""): PayloadNode[] => {
  const children = typeof value === "object" && value !== null ? Object.entries(value) : [];
  return [
    { pointer, name, value },
    ...children.flatMap(([key, child]) =>
      nodesOf(child, `${pointer}/${key}`, Array.isArray(value) ? name : key),
    ),
  ];
};

const without = (key: string) => (node: unknown) =>
  Object.fromEntries(Object.entries(node as object).filter(([name]) => name !== key));

// What each string property is, by name and not by schema: a constraint that
// the derived schemas lost, or gained, does not match its name any more.
const dateTimes = [
  "currentTime",
  "expiryDate",
  "retrieveDate",
  "startTime",
  "stopTime",
  "timestamp",
];
const enums = [
  "context",
  "errorCode",
  "format",
  "measurand",
  "status",
  "type",
  "unit",
  "updateType",
];
const maxLengths15: Readonly<Record<string, number>> = {
  idTag: 20,
  parentIdTag: 20,
  chargePointVendor: 20,
  chargePointModel: 20,
  chargePointSerialNumber: 25,
  chargeBoxSerialNumber: 25,
  firmwareVersion: 50,
  iccid: 20,
  imsi: 20,
  meterType: 25,
  meterSerialNumber: 25,
};
const stringKind = (action: string, name: string): "date-time" | "uri" | "enum" | "text" => {
  if (dateTimes.includes(name)) return "date-time";
  // The location of a sampled value is a place, not an address.
  if (name === "location")
    return action.startsWith("MeterValues") || action === "StopTransaction" ? "enum" : "uri";
  return enums.includes(name) ? "enum" : "text";
};
const wrongTypes = (value: unknown): readonly unknown[] => {
  if (Array.isArray(value)) return [null, {}, "x", 1];
  if (typeof value === "object") return [null, [], "x", 1];
  if (typeof value === "number") return [null, "1", 1.5, true, {}];
  if (typeof value === "boolean") return [null, "true", 1, {}];
  return [null, 42, true, {}, []];
};

const complete = versions.flatMap((version) =>
  payloadsOf(version).filter(({ index }) => index === 0),
);
const variantsOf = ({ version, action, kind }: LegacyPayload) =>
  payloadsOf(version).filter((entry) => entry.action === action && entry.kind === kind);

describe("OCPP 1.2 and 1.5 refusals", () => {
  it.each(complete)("$version $action $kind refuses an unknown property", (entry) => {
    for (const { pointer, value } of nodesOf(entry.payload).filter((node) =>
      isObject(node.value),
    )) {
      const payload = changed(entry.payload, pointer, () => ({ ...(value as object), extra: 1 }));
      expect(diagnosticsOf(entry.version, entry, payload), pointer).toEqual([
        fault("additionalProperties", pointer),
      ]);
    }
  });

  it.each(complete)("$version $action $kind requires its properties, and no other", (entry) => {
    const members = membersOf(variantsOf(entry));
    for (const { pointer, value } of nodesOf(entry.payload).filter((node) =>
      isObject(node.value),
    )) {
      const required = members[pointer.replaceAll(/\/\d+/g, "/*")]?.required;
      for (const key of Object.keys(value as object)) {
        const payload = changed(entry.payload, pointer, without(key));
        expect(diagnosticsOf(entry.version, entry, payload), `${pointer}/${key}`).toEqual(
          required?.includes(key) ? [fault("required", pointer, key)] : undefined,
        );
      }
    }
  });

  it.each(complete)("$version $action $kind refuses a value of another type", (entry) => {
    for (const { pointer, name, value } of nodesOf(entry.payload)) {
      for (const wrong of wrongTypes(value)) {
        const payload = changed(entry.payload, pointer, () => wrong);
        const isEnum = typeof value === "string" && stringKind(entry.action, name) === "enum";
        expect(
          diagnosticsOf(entry.version, entry, payload),
          `${pointer} ${JSON.stringify(wrong)}`,
        ).toEqual([
          typeFault(entry.version, entry, pointer),
          ...(isEnum ? [fault("enum", pointer)] : []),
        ]);
      }
    }
  });

  it.each(complete)("$version $action $kind checks each string by its name", (entry) => {
    const diagnostics = (pointer: string, value: string) =>
      diagnosticsOf(
        entry.version,
        entry,
        changed(entry.payload, pointer, () => value),
      );
    for (const { pointer, name, value } of nodesOf(entry.payload)) {
      if (typeof value !== "string") continue;
      const kind = stringKind(entry.action, name);
      const max = entry.version === "1.5" ? maxLengths15[name] : undefined;
      if (kind === "date-time") {
        for (const bad of [
          "yesterday",
          "2026-11-22",
          "2026-11-22T10:00:00",
          "2026-13-01T00:00:00Z",
          "2026-11-22T24:00:00Z",
        ])
          expect(diagnostics(pointer, bad), pointer).toEqual([
            fault("format", pointer, undefined, { expected: kind }),
          ]);
      } else if (kind === "uri") {
        for (const bad of ["", "not a uri", "/upload", "logs.example.com"])
          expect(diagnostics(pointer, bad), pointer).toEqual([
            fault("format", pointer, undefined, { expected: kind }),
          ]);
      } else if (kind === "enum") {
        for (const bad of ["", "NoSuchValue", value.toLowerCase() + " "])
          expect(diagnostics(pointer, bad), pointer).toEqual([fault("enum", pointer)]);
      } else if (max === undefined) {
        expect(diagnostics(pointer, "x".repeat(10_000)), pointer).toBeUndefined();
      } else {
        expect(diagnostics(pointer, "x".repeat(max)), pointer).toBeUndefined();
        expect(diagnostics(pointer, "x".repeat(max + 1)), pointer).toEqual([
          fault("maxLength", pointer, undefined, { limit: max }),
        ]);
      }
    }
  });

  // ADR 0008: `integer` does not keep the range of the XSD `int`.
  it.each(versions)("%s does not refuse an integer outside the range of the XSD int", (version) => {
    const integers = complete
      .filter((entry) => entry.version === version)
      .flatMap((entry) =>
        nodesOf(entry.payload).flatMap(({ pointer, value }) =>
          typeof value === "number" ? [{ entry, pointer }] : [],
        ),
      );
    expect(integers.length).toBeGreaterThan(0);
    for (const { entry, pointer } of integers) {
      for (const value of [-2147483649, 2147483648]) {
        const payload = changed(entry.payload, pointer, () => value);
        expect(diagnosticsOf(version, entry, payload), pointer).toBeUndefined();
      }
    }
  });

  it.each(complete)("$version $action $kind is not its other payload", (entry) => {
    const other = entry.kind === "request" ? "response" : "request";
    const keywords = diagnosticsOf(entry.version, { ...entry, kind: other }, entry.payload);
    expect(keywords?.length).toBeGreaterThan(0);
    for (const { keyword } of keywords ?? []) {
      expect(["additionalProperties", "required"]).toContain(keyword);
    }
  });

  it("report the version, action and kind, and throw them from parse", () => {
    for (const version of versions) {
      const failure = {
        version,
        action: "Authorize",
        kind: "request",
        code: "OccurenceConstraintViolation",
        diagnostics: [fault("required", "", "idTag")],
      };
      const validator = validators[version];
      expect(validator.safeParse("Authorize", "request", {})).toEqual({
        ok: false,
        error: failure,
      });
      expect(() => validator.parse("Authorize", "request", {})).toThrow(
        expect.objectContaining({ name: "ValidationError", failure }),
      );
      expect(() => validator.parse("Authorize", "request", {})).toThrow(ValidationError);
    }
  });
});

describe("OCPP 1.2 and 1.5 names and shapes of other versions", () => {
  const boot = { action: "BootNotification", kind: "response" } as const;
  const bootNotification = { status: "Accepted", currentTime: "2026-11-22T10:00:00Z" };
  const meterValues = { action: "MeterValues", kind: "request" } as const;
  const timestamp = "2026-11-22T10:00:00Z";

  it("refuse the 1.6 interval in place of heartbeatInterval", () => {
    const renamed = { ...bootNotification, interval: 300 };
    const unknown = fault("additionalProperties", "");
    expect(diagnosticsOf("1.2", boot, renamed)).toEqual([unknown]);
    const both = diagnosticsOf("1.5", boot, renamed);
    expect(both).toHaveLength(2);
    expect(both).toEqual(
      expect.arrayContaining([fault("required", "", "heartbeatInterval"), unknown]),
    );
    for (const version of versions) {
      expect(diagnosticsOf(version, boot, { ...renamed, heartbeatInterval: 300 })).toEqual([
        unknown,
      ]);
      expect(
        validate(version, boot, { ...bootNotification, heartbeatInterval: 300 }).ok,
        version,
      ).toBe(true);
    }
  });

  it("refuse the values[].values[] spelling in 1.5 MeterValues", () => {
    const at = (reading: object) => ({ connectorId: 1, values: [{ timestamp, ...reading }] });
    const diagnostics = diagnosticsOf("1.5", meterValues, at({ values: [{ value: "1" }] }));
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        fault("required", "/values/0", "value"),
        fault("additionalProperties", "/values/0"),
      ]),
    );
    expect(validate("1.5", meterValues, at({ value: [{ value: "1" }] })).ok).toBe(true);
  });

  it("keep the 1.2 and 1.5 meter readings apart", () => {
    const at = (value: unknown) => ({ connectorId: 1, values: [{ timestamp, value }] });
    const refused = (version: LegacyVersion) => [
      typeFault(version, meterValues, "/values/0/value"),
    ];
    expect(diagnosticsOf("1.2", meterValues, at([{ value: "1" }]))).toEqual(refused("1.2"));
    expect(diagnosticsOf("1.5", meterValues, at(1))).toEqual(refused("1.5"));
  });

  it.each([
    ["1.2", "BootNotification", "response", "/status", "Pending"],
    ["1.5", "BootNotification", "response", "/status", "Pending"],
    ["1.2", "StatusNotification", "request", "/status", "Reserved"],
    ["1.5", "StatusNotification", "request", "/status", "Charging"],
    ["1.2", "StatusNotification", "request", "/errorCode", "OtherError"],
    ["1.5", "StatusNotification", "request", "/errorCode", "EVCommunicationError"],
    ["1.5", "MeterValues", "request", "/values/0/value/0/measurand", "SoC"],
    ["1.5", "MeterValues", "request", "/values/0/value/0/unit", "Percent"],
    ["1.2", "UnlockConnector", "response", "/status", "Unlocked"],
    ["1.5", "UnlockConnector", "response", "/status", "Unlocked"],
  ] as const)("refuse, on %s %s %s %s, the later %s", (version, action, kind, pointer, value) => {
    const [entry] = payloadsOf(version).filter(
      (candidate) => candidate.action === action && candidate.kind === kind,
    );
    const payload = changed(entry?.payload ?? {}, pointer, () => value);
    expect(diagnosticsOf(version, { action, kind }, payload)).toEqual([fault("enum", pointer)]);
  });

  it.each([
    ["StartTransaction", "reservationId"],
    ["MeterValues", "transactionId"],
    ["StatusNotification", "info"],
    ["StopTransaction", "transactionData"],
  ])("refuse, on 1.2 %s, the 1.5 %s", (action, key) => {
    const find = (version: LegacyVersion) =>
      payloadsOf(version).find((entry) => entry.action === action && entry.kind === "request");
    const added = Object.entries(find("1.5")?.payload ?? {}).find(([name]) => name === key)?.[1];
    expect(added).toBeDefined();
    const payload = { ...find("1.2")?.payload, [key]: added };
    expect(diagnosticsOf("1.2", { action, kind: "request" }, payload)).toEqual([
      fault("additionalProperties", ""),
    ]);
  });

  // ADR 0008: the one exception to the 1.2 WSDL, which omits connectorId.
  it("accept 1.2 RemoteStartTransaction with and without connectorId", () => {
    const start = { action: "RemoteStartTransaction", kind: "request" } as const;
    expect(validate("1.2", start, { idTag: "A", connectorId: 1 }).ok).toBe(true);
    expect(validate("1.2", start, { idTag: "A" }).ok).toBe(true);
    expect(diagnosticsOf("1.2", start, { idTag: "A", connectorId: "1" })).toEqual([
      fault("type", "/connectorId", undefined, { expected: "integer" }),
    ]);
  });

  const foreign = {
    "1.2": [
      "CancelReservation",
      "DataTransfer",
      "GetConfiguration",
      "GetLocalListVersion",
      "ReserveNow",
      "SendLocalList",
      "TriggerMessage",
      "SecurityEventNotification",
    ],
    "1.5": [
      "ClearChargingProfile",
      "GetCompositeSchedule",
      "SetChargingProfile",
      "TriggerMessage",
      "SecurityEventNotification",
      "RequestStartTransaction",
    ],
  };
  it.each(
    versions.flatMap((version) => foreign[version].map((action) => [version, action] as const)),
  )("refuse, on %s, the action %s", (version, action) => {
    for (const kind of ["request", "response"] as const) {
      expect(validate(version, { action, kind }, {})).toEqual({
        ok: false,
        error: {
          version,
          action,
          kind,
          code: "NotImplemented",
          diagnostics: [fault("action", "")],
        },
      });
    }
  });

  it.each(versions)("throw a TypeError for the kind send on %s", (version) => {
    const send = "send" as "request";
    for (const method of ["validate", "safeParse", "parse"] as const) {
      expect(() => validators[version][method]("Heartbeat", send, {}), method).toThrow(TypeError);
    }
  });

  it("throw a TypeError for the schema set of another version", () => {
    const sets = [v12, v15, v16, v201, v21];
    for (const { version } of sets) {
      for (const schemas of sets) {
        const create = () => createValidator({ version, schemas } as ValidatorOptions<"1.2">);
        if (schemas.version === version) expect(create).not.toThrow();
        else expect(create, `${version} ${schemas.version}`).toThrow(TypeError);
      }
    }
  });
});
