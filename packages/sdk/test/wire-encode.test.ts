import { describe, expect, it } from "vite-plus/test";
import { decodeFrame, encodeFrame } from "../src/index.js";
import type { EncodeReason, Version } from "../src/index.js";
import { legacy as legacyVersions, modern, versions } from "./wire-versions.js";

/** Bypasses the type gating, as a JavaScript caller or a cast would. */
function encodeUnchecked(frame: unknown, version: Version) {
  return encodeFrame(frame as never, { version });
}

type Case = readonly [label: string, frame: unknown, reason: EncodeReason];

const tooLongId = "x".repeat(37);
const longDescription = "x".repeat(256);

// Refused on every version: J16 §4.1.4 and §4.2.1-4.2.3, P4 §4.1.4 and §4.2.1-4.2.3.
const everywhere: readonly Case[] = [
  ["not an array", { type: 2 }, "unknown-message-type"],
  ["null frame", null, "unknown-message-type"],
  ["type 7 (J16 §4.1.3, P4 Table 3)", [7, "1", {}], "unknown-message-type"],
  ["string type", ["2", "1", "Heartbeat", {}], "unknown-message-type"],
  ["CALL with 3 elements", [2, "1", "Heartbeat"], "invalid-arity"],
  ["CALLRESULT with 4 elements", [3, "1", {}, {}], "invalid-arity"],
  ["CALLERROR with 4 elements", [4, "1", "GenericError", ""], "invalid-arity"],
  ["CALL empty id (§4.1.4)", [2, "", "Heartbeat", {}], "invalid-message-id"],
  ["CALL id of 37 characters (§4.1.4)", [2, tooLongId, "Heartbeat", {}], "invalid-message-id"],
  ["CALL numeric id (§4.1.4)", [2, 1, "Heartbeat", {}], "invalid-message-id"],
  ["CALLRESULT empty id (§4.1.4)", [3, "", {}], "invalid-message-id"],
  [
    "CALLERROR id of 37 characters (§4.1.4)",
    [4, tooLongId, "GenericError", "", {}],
    "invalid-message-id",
  ],
  ["CALL empty action", [2, "1", "", {}], "invalid-action"],
  ["CALL numeric action", [2, "1", 7, {}], "invalid-action"],
  ["CALL array payload", [2, "1", "Heartbeat", []], "invalid-payload"],
  ["CALL string payload", [2, "1", "Heartbeat", "{}"], "invalid-payload"],
  ["CALL payload JSON cannot hold", [2, "1", "Heartbeat", { n: 1n }], "invalid-payload"],
  ["CALLRESULT number payload", [3, "1", 1], "invalid-payload"],
  ["CALLERROR numeric code", [4, "1", 1, "", {}], "invalid-error"],
  ["CALLERROR vendor code outside the table", [4, "1", "VendorError", "", {}], "invalid-error"],
  ["CALLERROR numeric description", [4, "1", "GenericError", 1, {}], "invalid-error"],
  [
    "CALLERROR null details (MUST be an object)",
    [4, "1", "GenericError", "", null],
    "invalid-error",
  ],
  ["CALLERROR array details", [4, "1", "GenericError", "", []], "invalid-error"],
];

// J16 §4.1.3 (types 2-4 only), J16 §4.2.3 Table 7; signed messages are 2.x only (P4 §7.1).
const legacy: readonly Case[] = [
  ["CALLRESULTERROR (5) not in 1.x", [5, "1", "GenericError", "", {}], "unsupported-message-type"],
  ["SEND (6) not in 1.x", [6, "1", "NotifyEvent", {}], "unsupported-message-type"],
  ["signed CALL not in 1.x", [2, "1", {}, "Heartbeat-Signed", {}], "unsupported-message-type"],
  ["2.x code RpcFrameworkError", [4, "1", "RpcFrameworkError", "", {}], "invalid-error"],
  ["2.x spelling FormatViolation", [4, "1", "FormatViolation", "", {}], "invalid-error"],
];

// P4-201/P4-21 §4.3 Tables 8-9, Table 7 `string[255]`, §7.1 signed messages.
const modernCases: readonly Case[] = [
  ["1.6 code FormationViolation", [4, "1", "FormationViolation", "", {}], "invalid-error"],
  [
    "1.6 spelling OccurenceConstraintViolation",
    [4, "1", "OccurenceConstraintViolation", "", {}],
    "invalid-error",
  ],
  [
    "description of 256 characters (Table 7)",
    [4, "1", "GenericError", longDescription, {}],
    "invalid-error",
  ],
  ["signed action without suffix (§7.1)", [2, "1", {}, "Heartbeat", {}], "invalid-action"],
  ["signed action with an empty prefix (§7.1)", [2, "1", {}, "-Signed", {}], "invalid-action"],
  [
    "signed action with a lowercase suffix (§4.1.6)",
    [2, "1", {}, "Heartbeat-signed", {}],
    "invalid-action",
  ],
  ["signed null extension (§7.1)", [2, "1", null, "Heartbeat-Signed", {}], "invalid-payload"],
  ["signed array payload (§7.1)", [2, "1", {}, "Heartbeat-Signed", []], "invalid-payload"],
  ["signed CALL with an empty id", [2, "", {}, "Heartbeat-Signed", {}], "invalid-message-id"],
];

// OCPP 2.0.1 defines types 2-4 only (E201 §4.1); 2.1 adds 5 and 6 (P4-21 §4.2.4).
const v201: readonly Case[] = [
  [
    "CALLRESULTERROR (5) not in 2.0.1",
    [5, "1", "GenericError", "", {}],
    "unsupported-message-type",
  ],
  ["SEND (6) not in 2.0.1", [6, "1", "NotifyEvent", {}], "unsupported-message-type"],
];

const v21: readonly Case[] = [
  ["CALLRESULTERROR 1.6 code", [5, "1", "FormationViolation", "", {}], "invalid-error"],
  [
    "CALLRESULTERROR description of 256 characters",
    [5, "1", "GenericError", longDescription, {}],
    "invalid-error",
  ],
  ["CALLRESULTERROR null details", [5, "1", "GenericError", "", null], "invalid-error"],
  ["CALLRESULTERROR with 4 elements", [5, "1", "GenericError", ""], "invalid-arity"],
  ["CALLRESULTERROR empty id", [5, "", "GenericError", "", {}], "invalid-message-id"],
  ["SEND empty action", [6, "1", "", {}], "invalid-action"],
  ["SEND array payload", [6, "1", "NotifyPeriodicEventStream", []], "invalid-payload"],
  [
    "SEND id of 37 characters",
    [6, tooLongId, "NotifyPeriodicEventStream", {}],
    "invalid-message-id",
  ],
];

const refusals = [
  ...versions.flatMap((version) => everywhere.map((row) => [version, ...row] as const)),
  ...legacyVersions.flatMap((version) => legacy.map((row) => [version, ...row] as const)),
  ...modern.flatMap((version) => modernCases.map((row) => [version, ...row] as const)),
  ...v201.map((row) => ["2.0.1", ...row] as const),
  ...v21.map((row) => ["2.1", ...row] as const),
];

describe("encodeFrame refusals", () => {
  it.each(refusals)("%s %s", (version, _label, frame, reason) => {
    const result = encodeUnchecked(frame, version);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.reason).toBe(reason);
    expect(result.message).toEqual(expect.any(String));
    expect(result.message).not.toBe("");
    expect(Object.keys(result).sort()).toStrictEqual(["message", "ok", "reason"]);
  });
});

const common: readonly (readonly [label: string, frame: unknown])[] = [
  ["CALL", [2, "19223201", "BootNotification", { chargePointVendor: "V" }]],
  ["CALL with null payload (J16 Table 4, P4 §4.1.5)", [2, "19223201", "Heartbeat", null]],
  ["CALL with an id of 36 characters", [2, "x".repeat(36), "Heartbeat", {}]],
  ["CALLRESULT", [3, "19223201", { status: "Accepted" }]],
  ["CALLRESULT with null payload", [3, "19223201", null]],
  ["CALLERROR", [4, "162376037", "NotSupported", "SendLocalList.req not implemented", {}]],
  ["CALLERROR with GenericError", [4, "1", "GenericError", "", { field: "x" }]],
];

type Accepted = readonly [version: Version, label: string, frame: unknown];

// J16 §4.2.3: Table 7 keeps the misspelled codes (J16E §5.1/§5.2).
const legacyOnly: readonly (readonly [label: string, frame: unknown])[] = [
  ["CALLERROR FormationViolation (J16 Table 7)", [4, "1", "FormationViolation", "", {}]],
  [
    "CALLERROR OccurenceConstraintViolation (J16 Table 7)",
    [4, "1", "OccurenceConstraintViolation", "", {}],
  ],
  [
    "CALLERROR description over 255 (no limit in J16 Table 6)",
    [4, "1", "GenericError", longDescription, {}],
  ],
];

const modernOnly: readonly (readonly [label: string, frame: unknown])[] = [
  ["CALLERROR RpcFrameworkError (Table 8-9)", [4, "1", "RpcFrameworkError", "", {}]],
  ["CALLERROR description of 255 (Table 7)", [4, "1", "GenericError", "x".repeat(255), {}]],
  ["signed CALL (§7.1)", [2, "1", {}, "BootNotification-Signed", { payload: "eyJ9" }]],
];

const accepted: readonly Accepted[] = [
  ...versions.flatMap((version) => common.map((row): Accepted => [version, ...row])),
  ...legacyVersions.flatMap((version) => legacyOnly.map((row): Accepted => [version, ...row])),
  ...modern.flatMap((version) => modernOnly.map((row): Accepted => [version, ...row])),
  [
    "2.1",
    "CALLRESULTERROR (P4-21 §4.2.4)",
    [5, "19223201", "ProtocolError", "Bad tariff", { field: "x" }],
  ],
  ["2.1", "SEND (P4-21 §4.2.4)", [6, "19223201", "NotifyPeriodicEventStream", { id: 1 }]],
  ["2.1", "SEND with null payload", [6, "19223201", "NotifyPeriodicEventStream", null]],
];

describe("encodeFrame accepts every permitted frame kind", () => {
  it.each(accepted)("%s %s", (version, _label, frame) => {
    expect(encodeUnchecked(frame, version)).toStrictEqual({ ok: true, raw: JSON.stringify(frame) });
  });

  it.each(legacyVersions)("writes the OCPP-J array literally on %s (J16 §4.2.1)", (version) => {
    const result = encodeFrame([2, "1", "Heartbeat", {}], { version });
    expect(result).toStrictEqual({ ok: true, raw: '[2,"1","Heartbeat",{}]' });
  });
});

function cyclic(): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  payload.self = payload;
  return payload;
}

function throwingGetter(): Record<string, unknown> {
  return Object.defineProperty({}, "boom", {
    enumerable: true,
    get() {
      throw new Error("getter");
    },
  });
}

/** Frames whose checked value and serialised text would differ, or that cannot be read. */
const unserialisable: readonly (readonly [label: string, frame: unknown, reason: EncodeReason])[] =
  [
    ["payload serialised by toJSON as a string", [2, "1", "A", new Date(0)], "invalid-payload"],
    [
      "frame serialised by toJSON as an object",
      { toJSON: () => ({ a: 1 }) },
      "unknown-message-type",
    ],
    ["cyclic payload", [2, "1", "Heartbeat", cyclic()], "invalid-payload"],
    ["payload with a throwing getter", [2, "1", "Heartbeat", throwingGetter()], "invalid-payload"],
    [
      "frame Proxy that throws on read",
      new Proxy([3, "1", {}], {
        get() {
          throw new Error("trap");
        },
      }),
      "invalid-payload",
    ],
    ["undefined payload serialised as null", [3, "1", undefined], "invalid-payload"],
  ];

describe("encodeFrame checks the serialised frame", () => {
  it.each(unserialisable)("%s", (_label, frame, reason) => {
    const result = encodeUnchecked(frame, "1.6");
    if (result.ok) throw new Error(`expected a refusal, got ${result.raw}`);
    expect(result.reason).toBe(reason);
  });

  it("refuses error details carrying a toJSON method, without a cast", () => {
    const result = encodeFrame([4, "1", "GenericError", "", { toJSON: () => null }], {
      version: "2.1",
    });
    expect(result).toMatchObject({ ok: false, reason: "invalid-payload" });
  });

  it("refuses a payload whose toJSON yields an object instead of encoding its text", () => {
    const payload = { toJSON: () => ({ status: "Accepted" }) };
    const result = encodeFrame([3, "1", payload], { version: "1.6" });
    expect(result).toStrictEqual({
      ok: false,
      reason: "invalid-payload",
      message: expect.stringContaining("/2/toJSON"),
    });
  });
});

class Reading {
  readonly value = 1;
}

/** One case per value JSON would drop or rewrite (#67), nested in objects and arrays. */
const altered: readonly (readonly [label: string, value: unknown])[] = [
  ["undefined", undefined],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ["a function", () => 1],
  ["a symbol", Symbol("s")],
  ["a bigint", 1n],
  ["a Date", new Date(0)],
  ["a Map", new Map()],
  ["a class instance", new Reading()],
  ["a boxed string", Object("s")],
  ["an object with toJSON", { toJSON: () => ({}) }],
];

const placements: readonly (readonly [
  label: string,
  version: Version,
  build: (value: unknown) => unknown,
  pointer: string,
])[] = [
  ["CALL payload property", "1.6", (v) => [2, "1", "DataTransfer", { a: v }], "/3/a"],
  [
    "CALL payload nested in an array",
    "2.0.1",
    (v) => [2, "1", "DataTransfer", { a: [{ b: [0, v] }] }],
    "/3/a/0/b/1",
  ],
  ["CALLRESULT payload key with ~ and /", "2.1", (v) => [3, "1", { "a/b~c": v }], "/2/a~1b~0c"],
  ["CALLERROR details", "1.6", (v) => [4, "1", "GenericError", "", { d: [v] }], "/4/d/0"],
  [
    "CALLRESULTERROR details",
    "2.1",
    (v) => [5, "1", "GenericError", "", { d: { e: v } }],
    "/4/d/e",
  ],
  ["SEND payload", "2.1", (v) => [6, "1", "NotifyPeriodicEventStream", { a: v }], "/3/a"],
  [
    "signed CALL extension",
    "2.0.1",
    (v) => [2, "1", { x: v }, "Heartbeat-Signed", { payload: "e" }],
    "/2/x",
  ],
  [
    "signed CALL payload",
    "2.1",
    (v) => [2, "1", {}, "Heartbeat-Signed", { payload: [v] }],
    "/4/payload/0",
  ],
];

const alteredMatrix = altered.flatMap(([valueLabel, value]) =>
  placements.map(([where, version, build, pointer]) => {
    const suffix = valueLabel === "an object with toJSON" ? "/toJSON" : "";
    return [`${valueLabel} in ${where}`, version, build(value), pointer + suffix] as const;
  }),
);

describe("encodeFrame refuses values JSON would alter (#67)", () => {
  it.each(alteredMatrix)("%s", (_label, version, frame, pointer) => {
    const result = encodeUnchecked(frame, version);
    expect(result).toStrictEqual({
      ok: false,
      reason: "invalid-payload",
      message: expect.stringContaining(` ${pointer} `),
    });
  });

  it("refuses an array hole, which JSON writes as null", () => {
    // oxlint-disable-next-line no-sparse-arrays
    const result = encodeUnchecked([3, "1", { a: [1, , 3] }], "1.6");
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining(" /2/a/1 ") });
  });

  it("refuses a cycle and names where it closes", () => {
    const result = encodeUnchecked([3, "1", cyclic()], "1.6");
    expect(result).toMatchObject({
      ok: false,
      reason: "invalid-payload",
      message: expect.stringContaining(" /2/self "),
    });
  });

  it("accepts a sub-object shared by two properties, which is not a cycle", () => {
    const shared = { n: 1 };
    const result = encodeUnchecked([3, "1", { a: shared, b: [shared] }], "1.6");
    expect(result).toStrictEqual({ ok: true, raw: '[3,"1",{"a":{"n":1},"b":[{"n":1}]}]' });
  });

  it("walks a deep payload without recursing", () => {
    let payload: Record<string, unknown> = { leaf: undefined };
    for (let i = 0; i < 100_000; i++) payload = { n: payload };
    const result = encodeUnchecked([3, "1", payload], "1.6");
    expect(result).toMatchObject({ ok: false, reason: "invalid-payload" });
  });
});

const deep = {
  a: [{ b: [1, "x", true, null, { c: -1.5e-3 }] }, []],
  e: { f: { g: { h: "é\u0000 " } } },
};

const roundTrips: readonly Accepted[] = [
  ...accepted,
  ...versions.flatMap((version): Accepted[] => [
    [version, "CALL with a deep payload", [2, "1", "DataTransfer", deep]],
    [version, "CALLRESULT with a deep payload", [3, "1", deep]],
    [version, "CALLERROR with deep details", [4, "1", "GenericError", "", deep]],
  ]),
  ["2.1", "SEND with a deep payload", [6, "1", "NotifyPeriodicEventStream", deep]],
  ["2.1", "signed CALL with deep parts", [2, "1", deep, "DataTransfer-Signed", deep]],
];

describe("encodeFrame output decodes back to an equal frame", () => {
  it.each(roundTrips)("%s %s", (version, _label, frame) => {
    const encoded = encodeUnchecked(frame, version);
    if (!encoded.ok) throw new Error(`expected an encoding, got ${encoded.message}`);
    const decoded = decodeFrame(encoded.raw, { version });
    if (!decoded.ok) throw new Error(`expected a decoding, got ${decoded.diagnostic.message}`);
    expect(decoded.frame).toStrictEqual(frame);
  });
});

describe("encodeFrame programmer errors", () => {
  it("throws TypeError for an unknown version, as decodeFrame does", () => {
    expect(() => encodeFrame([3, "1", {}], { version: "3.0" } as never)).toThrow(TypeError);
  });
});
