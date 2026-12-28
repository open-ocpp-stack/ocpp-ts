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
  ["CALLERROR empty id (§4.1.4)", [4, "", "GenericError", "", {}], "invalid-message-id"],
  ["CALLRESULT id of 37 characters (§4.1.4)", [3, tooLongId, {}], "invalid-message-id"],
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

// OCPP 2.0.1 defines types 2-4 only (E201 §4.1); 2.1 adds 5 and 6 (P4-21 §4.1.3, §4.2.3, §4.2.4).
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

// The answer owed to a CALL or a CALLRESULT whose id is too long carries it (#430).
describe("encodeFrame of the answer to an over-long id", () => {
  it.each(
    versions.flatMap((version) =>
      (version === "2.1" ? [2, 3] : [2]).map((type) => [version, type] as const),
    ),
  )("writes on %s what is owed to a type %i, which no one answers", (version, type) => {
    const raw = JSON.stringify(type === 2 ? [2, tooLongId, "Heartbeat", {}] : [3, tooLongId, {}]);
    const refused = decodeFrame(raw, { version });
    if (refused.ok || refused.diagnostic.response.kind === "ignore") {
      throw new Error("expected a refusal with an answer");
    }
    const { kind, messageId, code } = refused.diagnostic.response;
    expect(messageId).toBe(tooLongId);
    const answer = [kind === "call-error" ? 4 : 5, messageId, code, "", {}];
    const encoded = encodeFrame(answer as never, { version });
    if (!encoded.ok) throw new Error(encoded.message);
    expect(JSON.parse(encoded.raw)).toEqual(answer);
    expect(decodeFrame(encoded.raw, { version })).toMatchObject({
      ok: false,
      diagnostic: { reason: "invalid-message-id", response: { kind: "ignore" } },
    });
  });
});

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
    "CALLRESULTERROR (P4-21 §4.2.3)",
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

describe("encodeFrame refuses a frame it cannot read or JSON would rewrite", () => {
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

/** Adds a property for the duration of `run`, then restores the target. */
function withProperty<T>(
  target: object,
  key: string,
  descriptor: PropertyDescriptor,
  run: () => T,
): T {
  const before = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { ...descriptor, configurable: true });
  try {
    return run();
  } finally {
    if (before) Object.defineProperty(target, key, before);
    else Reflect.deleteProperty(target, key);
  }
}

/** Own and non-enumerable, as a class or a library would hide it from `Object.keys`. */
function hide<T extends object>(target: T, toJSON: unknown): T {
  return Object.defineProperty(target, "toJSON", { value: toJSON });
}

function refusedToJson(pointer: string) {
  return {
    ok: false,
    reason: "invalid-payload",
    message: `Value at ${pointer} is a toJSON method or accessor, which JSON calls`,
  };
}

/** Objects of a frame other than a CALLRESULT payload, each replaced by `v`. */
const frameObjects: readonly (readonly [
  where: string,
  version: Version,
  build: (v: unknown) => unknown,
  pointer: string,
])[] = [
  ["CALLERROR details", "1.6", (v) => [4, "1", "GenericError", "", v], "/4"],
  ["CALLRESULTERROR details", "2.1", (v) => [5, "1", "GenericError", "", v], "/4"],
  ["SEND payload", "2.1", (v) => [6, "1", "NotifyPeriodicEventStream", v], "/3"],
  ["signed CALL extension", "2.0.1", (v) => [2, "1", v, "Heartbeat-Signed", {}], "/2"],
  ["signed CALL payload", "2.1", (v) => [2, "1", {}, "Heartbeat-Signed", v], "/4"],
];

/** Whether a result is `raw`, or the refusal of a `toJSON` at some pointer. */
function isRawOrRefusedToJson(result: ReturnType<typeof encodeUnchecked>, raw: string): boolean {
  if (result.ok) return result.raw === raw;
  const { pointer } = /^Value at (?<pointer>\S+) /.exec(result.message)?.groups ?? {};
  const refusal = refusedToJson(pointer ?? "");
  return (
    /^(\/\w+)*\/toJSON$/.test(pointer ?? "") &&
    result.reason === refusal.reason &&
    result.message === refusal.message
  );
}

const prototypes = [
  ["Object.prototype", Object.prototype],
  ["Array.prototype", Array.prototype],
] as const;

class Readings extends Array<number> {
  toJSON(): unknown {
    return "rewritten";
  }
}

const rewrite = (): unknown => ({ z: 9 });

function deepFreeze(value: unknown): unknown {
  if (value !== null && typeof value === "object") Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

describe("encodeFrame refuses a toJSON method its keys do not show (#77)", () => {
  it.each<readonly [label: string, frame: unknown, pointer: string]>([
    ["own and non-enumerable", [3, "1", hide({ a: 1 }, rewrite)], "/2/toJSON"],
    [
      "own and non-enumerable on a null-prototype object",
      [3, "1", { a: hide(Object.create(null) as object, rewrite) }],
      "/2/a/toJSON",
    ],
    ["on a nested array", [3, "1", { a: [hide([1], rewrite)] }], "/2/a/0/toJSON"],
    [
      "enumerable on an array",
      [3, "1", { a: Object.assign([1], { toJSON: rewrite }) }],
      "/2/a/toJSON",
    ],
    ["on the root array", hide([3, "1", {}], () => [3, "2", {}]), "/toJSON"],
    ["inherited by an array subclass", [3, "1", { a: Readings.of(1) }], "/2/a/toJSON"],
  ])("%s", (_label, frame, pointer) => {
    expect(encodeUnchecked(frame, "1.6")).toStrictEqual(refusedToJson(pointer));
  });

  it.each(frameObjects)("own and non-enumerable on the %s", (_where, version, build, pointer) => {
    const frame = build(hide({ a: 1 }, rewrite));
    expect(encodeUnchecked(frame, version)).toStrictEqual(refusedToJson(`${pointer}/toJSON`));
  });

  it("keeps the message of an enumerable one on an object", () => {
    expect(encodeUnchecked([3, "1", { toJSON: rewrite }], "1.6")).toMatchObject({
      message: "Value at /2/toJSON is a function, which JSON drops or writes as null",
    });
  });

  it("inherited from a polluted Object.prototype", () => {
    const result = withProperty(Object.prototype, "toJSON", { value: rewrite }, () =>
      encodeUnchecked([3, "1", { a: 1 }], "1.6"),
    );
    expect(result).toStrictEqual(refusedToJson("/toJSON"));
  });

  it("names the first one in the frame's order", () => {
    const frame = [3, "1", { a: hide({}, rewrite), b: hide({}, rewrite) }];
    expect(encodeUnchecked(frame, "1.6")).toStrictEqual(refusedToJson("/2/a/toJSON"));
  });

  it("keeps the refusal of another value that comes after it", () => {
    const frame = hide([3, "1", { a: hide({}, rewrite), b: Number.NaN }], rewrite);
    expect(encodeUnchecked(frame, "1.6")).toMatchObject({
      ok: false,
      message: expect.stringContaining(" /2/b "),
    });
  });

  it("keeps the refusal of another value when reading toJSON would throw", () => {
    const payload = Object.defineProperty({ b: Number.NaN }, "toJSON", {
      get() {
        throw new Error("toJSON");
      },
    });
    expect(encodeUnchecked([3, "1", payload], "1.6")).toMatchObject({
      ok: false,
      message: expect.stringContaining(" /2/b "),
    });
  });

  it("refuses a frame whose toJSON cannot be read", () => {
    const payload = Object.defineProperty({}, "toJSON", {
      get() {
        throw new Error("toJSON");
      },
    });
    expect(encodeUnchecked([3, "1", payload], "1.6")).toMatchObject({
      ok: false,
      reason: "invalid-payload",
    });
  });

  it("keeps a toJSON that is not callable as data", () => {
    const frame = [3, "1", { toJSON: "x", a: { toJSON: { toJSON: 1 } } }];
    const result = encodeUnchecked(frame, "1.6");
    expect(result).toStrictEqual({
      ok: true,
      raw: '[3,"1",{"toJSON":"x","a":{"toJSON":{"toJSON":1}}}]',
    });
    expect(decodeFrame(result.ok ? result.raw : "", { version: "1.6" })).toMatchObject({
      ok: true,
      frame,
    });
  });

  it("omits a hidden toJSON that is not callable", () => {
    const frame = hide([3, "1", hide({ a: hide([1], "y") }, "x")], null);
    expect(encodeUnchecked(frame, "1.6")).toStrictEqual({ ok: true, raw: '[3,"1",{"a":[1]}]' });
  });

  it.each(prototypes)(
    "refuses one a getter installs on %s while the frame is read",
    (_label, prototype) => {
      const payload = Object.defineProperty({}, "a", {
        enumerable: true,
        get() {
          Object.defineProperty(prototype, "toJSON", { value: rewrite, configurable: true });
          return 1;
        },
      });
      try {
        expect(encodeUnchecked([3, "1", payload], "1.6")).toStrictEqual(refusedToJson("/toJSON"));
      } finally {
        Reflect.deleteProperty(prototype, "toJSON");
      }
    },
  );

  it("refuses one the text would inherit although the frame does not", () => {
    const frame: unknown = Object.setPrototypeOf([3, "1", { a: 1 }], null);
    const encode = () => encodeUnchecked(frame, "1.6");
    const expected = refusedToJson("/toJSON");
    expect(encode()).toStrictEqual({ ok: true, raw: '[3,"1",{"a":1}]' });
    const result = withProperty(Array.prototype, "toJSON", { value: rewrite }, encode);
    expect(result).toStrictEqual(expected);
  });

  it("refuses one only the objects of the text would inherit", () => {
    const payload: unknown = Object.setPrototypeOf({ a: 1 }, null);
    const result = withProperty(Array.prototype, "toJSON", { value: undefined }, () =>
      withProperty(Object.prototype, "toJSON", { value: rewrite }, () =>
        encodeUnchecked([3, "1", payload], "1.6"),
      ),
    );
    expect(result).toStrictEqual(refusedToJson("/toJSON"));
  });

  it.each(prototypes)(
    "sends no text of an accessor on %s callable from its nth read",
    (...args) => {
      const [, prototype] = args;
      const raw = '[3,"1",{"a":1}]';
      const results = Array.from({ length: 8 }, (_, index) => {
        let reads = 0;
        const get = () => (++reads > index ? () => "rewritten" : undefined);
        return withProperty(prototype, "toJSON", { get }, () =>
          encodeUnchecked(JSON.parse(raw), "1.6"),
        );
      });
      const wrong = results.flatMap((result, index) =>
        isRawOrRefusedToJson(result, raw) ? [] : [{ n: index + 1, result }],
      );
      expect(wrong).toStrictEqual([]);
    },
  );

  it.each<readonly [label: string, prototype: object, corrupt: (receiver: object) => void]>([
    ["Array.prototype", Array.prototype, (array) => Reflect.set(array, 1, "")],
    ["Object.prototype", Object.prototype, (object) => Reflect.set(object, "a", "")],
  ])("sends no text an accessor on %s changed", (_label, prototype, corrupt) => {
    const frame = deepFreeze([3, "1", { a: 1 }]);
    function get(this: object): undefined {
      // Fails on the frame, which is frozen: only the text's own values can change.
      corrupt(this);
      return undefined;
    }
    const result = withProperty(prototype, "toJSON", { get }, () => encodeUnchecked(frame, "1.6"));
    expect(result).toStrictEqual(refusedToJson("/toJSON"));
  });

  it.each(prototypes)("refuses an accessor on %s that returns nothing callable", (...args) => {
    const [, prototype] = args;
    const result = withProperty(prototype, "toJSON", { get: () => undefined }, () =>
      encodeUnchecked([3, "1", { a: 1 }], "1.6"),
    );
    expect(result).toStrictEqual(refusedToJson("/toJSON"));
  });

  it.each(
    prototypes.flatMap(([label, prototype]) => [
      [label, "a setter-only accessor", prototype, { set: () => undefined }] as const,
      [label, "a value that is not callable", prototype, { value: "x" }] as const,
    ]),
  )("encodes when the toJSON of %s is %s", (_label, _what, prototype, descriptor) => {
    const result = withProperty(prototype, "toJSON", descriptor, () =>
      encodeUnchecked([3, "1", { a: 1 }], "1.6"),
    );
    expect(result).toStrictEqual({ ok: true, raw: '[3,"1",{"a":1}]' });
  });

  it("reads no inherited property of the toJSON descriptor of a prototype", () => {
    const toJSON: PropertyDescriptor = { value: "x", writable: true };
    const get = Object.assign(Object.create(null) as PropertyDescriptor, {
      get() {
        Reflect.deleteProperty(Object.prototype, "get");
        Object.assign(Array.prototype, { toJSON: () => "rewritten" });
        return undefined;
      },
    });
    const result = withProperty(Array.prototype, "toJSON", toJSON, () =>
      withProperty(Object.prototype, "get", get, () => encodeUnchecked([3, "1", {}], "1.6")),
    );
    expect(result).toStrictEqual({ ok: true, raw: '[3,"1",{}]' });
  });
});

/** A getter that returns 1 on its first read and `undefined`, which JSON drops, afterwards. */
function unstable<T extends object>(target: T, key: PropertyKey, first: unknown = 1) {
  const reads = { count: 0 };
  Object.defineProperty(target, key, {
    enumerable: true,
    get() {
      reads.count += 1;
      return reads.count === 1 ? first : undefined;
    },
  });
  return { target, reads };
}

/** Wraps every object and array of a value, counting each property read by its pointer. */
function counting(value: unknown, reads: Map<string, number>, at = ""): unknown {
  if (value === null || typeof value !== "object") return value;
  return new Proxy(value, {
    get(target, key, receiver) {
      const pointer = `${at}/${String(key)}`;
      reads.set(pointer, (reads.get(pointer) ?? 0) + 1);
      return counting(Reflect.get(target, key, receiver), reads, pointer);
    },
  });
}

describe("encodeFrame reads each value of the frame once (#77)", () => {
  it("sends the payload property it checked", () => {
    const { target, reads } = unstable({}, "a");
    expect(encodeUnchecked([3, "1", target], "1.6")).toStrictEqual({
      ok: true,
      raw: '[3,"1",{"a":1}]',
    });
    expect(reads.count).toBe(1);
  });

  it("sends the toJSON data it checked", () => {
    const { target, reads } = unstable({}, "toJSON");
    expect(encodeUnchecked([3, "1", target], "1.6")).toStrictEqual({
      ok: true,
      raw: '[3,"1",{"toJSON":1}]',
    });
    expect(reads.count).toBe(1);
  });

  it("sends the array element it checked", () => {
    const { target, reads } = unstable([0, 0], 1);
    expect(encodeUnchecked([3, "1", { a: target }], "1.6")).toStrictEqual({
      ok: true,
      raw: '[3,"1",{"a":[0,1]}]',
    });
    expect(reads.count).toBe(1);
  });

  it.each<readonly [label: string, index: number, first: unknown]>([
    ["message type", 0, 3],
    ["message id", 1, "1"],
    ["payload", 2, {}],
  ])("sends the %s it checked", (_label, index, first) => {
    const { target, reads } = unstable([3, "1", {}], index, first);
    expect(encodeUnchecked(target, "1.6")).toStrictEqual({ ok: true, raw: '[3,"1",{}]' });
    expect(reads.count).toBe(1);
  });

  it("reads every key, index and length of a frame once", () => {
    const reads = new Map<string, number>();
    const frame = counting([2, "1", "DataTransfer", { a: [1, { b: null }] }], reads);
    expect(encodeUnchecked(frame, "1.6")).toStrictEqual({
      ok: true,
      raw: '[2,"1","DataTransfer",{"a":[1,{"b":null}]}]',
    });
    const once = [
      "/length /0 /1 /2 /3 /toJSON",
      "/3/a /3/toJSON /3/a/length /3/a/0 /3/a/1 /3/a/toJSON",
      "/3/a/1/b /3/a/1/toJSON",
    ].flatMap((pointers) => pointers.split(" "));
    expect(Object.fromEntries(reads)).toStrictEqual(
      Object.fromEntries(once.map((key) => [key, 1])),
    );
  });

  it("reads a shared object once", () => {
    const { target, reads } = unstable({}, "n");
    expect(encodeUnchecked([3, "1", { a: target, b: [target] }], "1.6")).toStrictEqual({
      ok: true,
      raw: '[3,"1",{"a":{"n":1},"b":[{"n":1}]}]',
    });
    expect(reads.count).toBe(1);
  });

  it("keeps an own __proto__ key", () => {
    const raw = '[3,"1",{"__proto__":{"a":1}}]';
    expect(encodeUnchecked(JSON.parse(raw), "1.6")).toStrictEqual({ ok: true, raw });
  });

  it.each<[string, PropertyDescriptor]>([
    ["a setter", { get: () => "inherited", set: () => expect.unreachable("called") }],
    ["a value that is not writable", { value: "inherited", writable: false }],
  ])("keeps a key that Object.prototype has as %s", (_label, descriptor) => {
    const raw = '[3,"1",{"a":{"b":{"polluted":[1]},"polluted":{"c":2}}}]';
    const frame: unknown = JSON.parse(raw);
    const result = withProperty(Object.prototype, "polluted", descriptor, () =>
      encodeUnchecked(frame, "1.6"),
    );
    expect(result).toStrictEqual({ ok: true, raw });
  });

  it("writes keys in the order JSON.stringify does", () => {
    const frame = [3, "1", { b: 1, 10: 2, a: 3, 9: 4 }];
    expect(encodeUnchecked(frame, "1.6")).toStrictEqual({ ok: true, raw: JSON.stringify(frame) });
  });

  it("copies a graph of 2^16 paths in one pass", () => {
    let payload: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 16; i++) payload = { l: payload, r: payload };
    const frame = [3, "1", payload];
    const result = encodeUnchecked(frame, "1.6");
    expect(result.ok && result.raw === JSON.stringify(frame)).toBe(true);
  });
});

/** The text of a frame, or `undefined` past this runtime's nesting limit. */
function stringified(frame: unknown): string | undefined {
  try {
    return JSON.stringify(frame);
  } catch {
    return undefined;
  }
}

function nested(levels: number, wrap: (inner: unknown) => unknown): unknown {
  let value: unknown = 1;
  for (let i = 0; i < levels; i++) value = wrap(value);
  return value;
}

const fillers = Array.from({ length: 24 }, (_, i) => [`k${i}`, i] as const);

describe("encodeFrame nests as deep as JSON.stringify does (#77)", () => {
  it.each<readonly [label: string, levels: number, wrap: (inner: unknown) => unknown]>([
    ...[1_000, 10_000, 100_000].flatMap((levels) => [
      ["objects", levels, (n: unknown) => ({ n })] as const,
      ["arrays", levels, (n: unknown) => [n]] as const,
    ]),
    ["24-key objects", 1_000, (n) => Object.fromEntries([...fillers, ["n", n]])],
    ["24-key objects", 10_000, (n) => Object.fromEntries([...fillers, ["n", n]])],
  ])("%s over %i levels", (_label, levels, wrap) => {
    const frame = [3, "1", { n: nested(levels, wrap) }];
    const raw = stringified(frame);
    const result = encodeUnchecked(frame, "1.6");
    expect(result.ok).toBe(raw !== undefined);
    // Compared as a boolean: a diff of megabytes would drown the report.
    expect((result.ok ? result.raw : undefined) === raw).toBe(true);
  });
});

function withThrowingIndex(frame: unknown[], index: number): unknown[] {
  return Object.defineProperty(frame, index, {
    enumerable: true,
    get() {
      throw new Error("index");
    },
  });
}

function lyingLength(length: unknown): unknown {
  return new Proxy([3, "1", {}], {
    get: (target, key, receiver) =>
      key === "length" ? length : Reflect.get(target, key, receiver),
  });
}

describe("encodeFrame reading the envelope keeps the order of refusals (#77)", () => {
  it.each<readonly [label: string, frame: unknown, reason: EncodeReason]>([
    ["unknown type, throwing payload", withThrowingIndex([7, "1", {}], 2), "unknown-message-type"],
    ["wrong arity, throwing payload", withThrowingIndex([3, "1", {}, {}], 2), "invalid-arity"],
    ["empty id, throwing payload", withThrowingIndex([3, "", {}], 2), "invalid-message-id"],
    ["empty action, throwing payload", withThrowingIndex([2, "1", "", {}], 3), "invalid-action"],
    [
      "unknown error code, throwing details",
      withThrowingIndex([4, "1", "X", "", {}], 4),
      "invalid-payload",
    ],
    ["throwing type", withThrowingIndex([3, "1", {}], 0), "invalid-payload"],
    ["throwing id of an unknown type", withThrowingIndex([7, "1", {}], 1), "invalid-payload"],
    ["throwing payload", withThrowingIndex([3, "1", {}], 2), "invalid-payload"],
    ["more elements than any frame", [3, "1", {}, 0, 0, 0, 0], "invalid-arity"],
    ["a length that is too long", lyingLength(4), "invalid-arity"],
    ["an infinite length", lyingLength(Infinity), "invalid-arity"],
    ["a length of 0", lyingLength(0), "unknown-message-type"],
    ["a symbol length", lyingLength(Symbol("length")), "invalid-payload"],
  ])("%s", (_label, frame, reason) => {
    expect(encodeUnchecked(frame, "1.6")).toMatchObject({ ok: false, reason });
  });

  it("names the length it read in the arity message", () => {
    expect(
      encodeUnchecked(
        Array.from({ length: 9 }, () => 3),
        "1.6",
      ),
    ).toMatchObject({
      message: "Message type 3 expects 3 elements, got 9",
    });
  });

  it("refuses a revoked Proxy and a nested array of infinite length", () => {
    const { proxy, revoke } = Proxy.revocable([3, "1", {}], {});
    revoke();
    for (const frame of [proxy, [3, "1", { a: proxy }], [3, "1", { a: lyingLength(Infinity) }]]) {
      expect(encodeUnchecked(frame, "1.6")).toMatchObject({ ok: false, reason: "invalid-payload" });
    }
  });

  it("refuses a frame that contains itself as a cycle", () => {
    const frame: unknown[] = [3, "1", {}];
    frame[2] = { self: frame };
    expect(encodeUnchecked(frame, "1.6")).toMatchObject({
      ok: false,
      message: "Value at /2/self is a cycle, which JSON cannot write",
    });
  });
});

const rawJson: JSON & { readonly rawJSON?: (text: string) => object } = JSON;

describe("encodeFrame refuses raw JSON text (#77)", () => {
  it
    .skipIf(!rawJson.rawJSON)
    .each<readonly [label: string, where: (v: unknown) => unknown, pointer: string]>([
      ["as a property", (v) => ({ a: v }), "/2/a"],
      ["in an array", (v) => ({ a: [v] }), "/2/a/0"],
      ["as the payload", (v) => v, "/2"],
    ])("%s", (_label, where, pointer) => {
    const result = encodeUnchecked([3, "1", where(rawJson.rawJSON?.("1e400"))], "1.6");
    expect(result).toStrictEqual({
      ok: false,
      reason: "invalid-payload",
      message: `Value at ${pointer} is a JSON.rawJSON value, which JSON writes unchecked`,
    });
  });

  it.skipIf(!rawJson.rawJSON).each(frameObjects)("as the %s", (_where, version, build, pointer) => {
    const result = encodeUnchecked(build(rawJson.rawJSON?.("1e400")), version);
    expect(result).toStrictEqual({
      ok: false,
      reason: "invalid-payload",
      message: `Value at ${pointer} is a JSON.rawJSON value, which JSON writes unchecked`,
    });
  });

  it("encodes on a runtime without JSON.isRawJSON", () => {
    const result = withProperty(JSON, "isRawJSON", { value: undefined, writable: true }, () =>
      encodeUnchecked([3, "1", { a: {} }], "1.6"),
    );
    expect(result).toStrictEqual({ ok: true, raw: '[3,"1",{"a":{}}]' });
  });
});

/** Adds a property that is refused when read: `encodeFrame` must not read it. */
function withUnreadable<T extends object>(target: T, key: PropertyKey, enumerable: boolean): T {
  return Object.defineProperty(target, key, {
    enumerable,
    get() {
      throw new Error(`read ${String(key)}`);
    },
  });
}

const tag = Symbol("tag");
const shared = { n: 1 };

/** Frames that are not their own JSON projection, with that projection and its text. */
const projections: readonly (readonly [
  label: string,
  frame: unknown,
  projection: unknown,
  raw: string,
])[] = [
  [
    "omits a symbol-keyed property of an object",
    [3, "1", { a: 1, [tag]: undefined }],
    [3, "1", { a: 1 }],
    '[3,"1",{"a":1}]',
  ],
  [
    "does not read a symbol-keyed getter of an object",
    [3, "1", { a: withUnreadable({ b: 1 }, tag, true) }],
    [3, "1", { a: { b: 1 } }],
    '[3,"1",{"a":{"b":1}}]',
  ],
  [
    "does not read a symbol-keyed getter of an array",
    [3, "1", { a: withUnreadable([1, 2], tag, true) }],
    [3, "1", { a: [1, 2] }],
    '[3,"1",{"a":[1,2]}]',
  ],
  [
    "omits a non-enumerable property",
    [3, "1", Object.defineProperty({ a: 1 }, "b", { value: undefined })],
    [3, "1", { a: 1 }],
    '[3,"1",{"a":1}]',
  ],
  [
    "does not read a non-enumerable getter",
    [3, "1", withUnreadable({ a: 1 }, "b", false)],
    [3, "1", { a: 1 }],
    '[3,"1",{"a":1}]',
  ],
  [
    "omits the metadata of an array",
    [3, "1", { a: Object.assign([1, 2], { unit: "V" }) }],
    [3, "1", { a: [1, 2] }],
    '[3,"1",{"a":[1,2]}]',
  ],
  [
    "does not read the enumerable metadata of an array",
    [3, "1", { a: withUnreadable([1, 2], "unit", true) }],
    [3, "1", { a: [1, 2] }],
    '[3,"1",{"a":[1,2]}]',
  ],
  [
    "does not read the non-enumerable metadata of an array",
    [3, "1", { a: withUnreadable([1, 2], "unit", false) }],
    [3, "1", { a: [1, 2] }],
    '[3,"1",{"a":[1,2]}]',
  ],
  [
    "does not read the metadata of the frame",
    withUnreadable(withUnreadable([3, "1", {}], "unit", true), tag, true),
    [3, "1", {}],
    '[3,"1",{}]',
  ],
  ["writes -0 as 0 in a property", [3, "1", { n: -0 }], [3, "1", { n: 0 }], '[3,"1",{"n":0}]'],
  [
    "writes -0 as 0 in an array",
    [3, "1", { a: [-0, 0] }],
    [3, "1", { a: [0, 0] }],
    '[3,"1",{"a":[0,0]}]',
  ],
  [
    "writes -0 as 0 in nested values",
    [3, "1", { a: [{ b: { n: -0 } }] }],
    [3, "1", { a: [{ b: { n: 0 } }] }],
    '[3,"1",{"a":[{"b":{"n":0}}]}]',
  ],
  [
    "writes -0 as 0 in error details",
    [4, "1", "GenericError", "", { n: -0 }],
    [4, "1", "GenericError", "", { n: 0 }],
    '[4,"1","GenericError","",{"n":0}]',
  ],
  [
    "does not keep a null prototype",
    [3, "1", Object.assign(Object.create(null) as object, { a: Object.create(null) as object })],
    [3, "1", { a: {} }],
    '[3,"1",{"a":{}}]',
  ],
  [
    "does not keep the prototype of an array subclass",
    [3, "1", { a: Object.setPrototypeOf([1, 2], class extends Array {}.prototype) as unknown }],
    [3, "1", { a: [1, 2] }],
    '[3,"1",{"a":[1,2]}]',
  ],
  [
    "writes a shared reference once per reference",
    [2, "1", "DataTransfer", { a: shared, b: [shared, shared] }],
    [2, "1", "DataTransfer", { a: { n: 1 }, b: [{ n: 1 }, { n: 1 }] }],
    '[2,"1","DataTransfer",{"a":{"n":1},"b":[{"n":1},{"n":1}]}]',
  ],
  [
    "writes the value of an accessor",
    [
      3,
      "1",
      {
        get a() {
          return [1];
        },
      },
    ],
    [3, "1", { a: [1] }],
    '[3,"1",{"a":[1]}]',
  ],
];

function decoded(raw: string): unknown {
  const result = decodeFrame(raw, { version: "1.6" });
  if (!result.ok) throw new Error(result.diagnostic.message);
  return result.frame;
}

describe("encodeFrame sends the JSON projection of a frame (#77)", () => {
  it.each(projections)("%s", (_label, frame, projection, raw) => {
    expect(encodeUnchecked(frame, "1.6")).toStrictEqual({ ok: true, raw });
    expect(decoded(raw)).toStrictEqual(projection);
  });

  it.each<readonly [label: string, frame: unknown]>([
    ...projections.map(([label, frame]) => [label, frame] as const),
    ["integer-like keys", [3, "1", { b: 1, 10: 2, 9: 3 }]],
    ["an own __proto__ key", JSON.parse('[3,"1",{"b":1,"__proto__":{"a":1}}]')],
    ["numbers", [3, "1", { a: [1e21, 1e-7, 0.1 + 0.2, Number.MAX_VALUE, Number.MIN_VALUE] }]],
    ["strings", [3, "1", { a: '\ud800 \u0000 \u2028 é / \\ "', "\udc00": "" }]],
  ])("its text decodes then encodes to the same text: %s", (_label, frame) => {
    const encoded = encodeUnchecked(frame, "1.6");
    if (!encoded.ok) throw new Error(encoded.message);
    expect(encodeUnchecked(decoded(encoded.raw), "1.6")).toStrictEqual(encoded);
  });

  it.each([
    ["-0", '[3,"1",{"n":-0}]', '[3,"1",{"n":0}]'],
    ["number spelling", '[3,"1",{"n":[1.0,1e2,0.10]}]', '[3,"1",{"n":[1,100,0.1]}]'],
    ["escapes", '[3,"1",{"a":"\\u0041\\/"}]', '[3,"1",{"a":"A/"}]'],
    ["whitespace", '[3, "1", {"a": 1}]', '[3,"1",{"a":1}]'],
    ["duplicate keys", '[3,"1",{"a":1,"a":2}]', '[3,"1",{"a":2}]'],
    ["integer-like keys", '[3,"1",{"b":1,"0":2}]', '[3,"1",{"0":2,"b":1}]'],
  ])("rewrites other JSON text once decoded: %s", (_label, text, raw) => {
    expect(encodeUnchecked(decoded(text), "1.6")).toStrictEqual({ ok: true, raw });
  });
});

describe("encodeFrame programmer errors", () => {
  it("throws TypeError for an unknown version, as decodeFrame does", () => {
    expect(() => encodeFrame([3, "1", {}], { version: "3.0" } as never)).toThrow(TypeError);
  });
});
