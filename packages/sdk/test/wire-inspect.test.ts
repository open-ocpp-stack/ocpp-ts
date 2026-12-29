import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createWireInspector, decodeFrame } from "../src/index.js";
import type { Version, WireContext, WireInspectorOptions, WireObservation } from "../src/index.js";
import { legacy, versions } from "./wire-versions.js";

const fixedDate = new Date("2026-01-02T03:04:05.678Z");
const now = () => fixedDate;
const context: WireContext = { direction: "station-to-csms", version: "2.1" };
const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/** Collects observations; every other option is passed through. */
function collect(options: Omit<WireInspectorOptions, "onObservation"> = {}) {
  const observations: WireObservation[] = [];
  const errors: unknown[] = [];
  const inspector = createWireInspector({
    now,
    onError: (error) => errors.push(error),
    ...options,
    onObservation: (observation) => {
      observations.push(observation);
    },
  });
  return { inspector, observations, errors };
}

function observeOne(
  raw: string,
  wireContext: WireContext = context,
  options: Omit<WireInspectorOptions, "onObservation"> = {},
): WireObservation {
  const { inspector, observations, errors } = collect(options);
  inspector.observe(raw, wireContext);
  expect(errors).toEqual([]);
  expect(observations).toHaveLength(1);
  return observations[0]!;
}

// Frame shapes: J16 §4.2.1-4.2.3, P4-201 §4.2.1-4.2.3 and §7.1, P4-21 §4.2.1-4.2.4.
const common = [
  [
    "CALL (2)",
    '[2,"19223201","BootNotification",{"chargePointVendor":"V"}]',
    { messageType: 2, messageId: "19223201", action: "BootNotification" },
  ],
  [
    "CALLRESULT (3)",
    '[3,"19223201",{"status":"Accepted"}]',
    { messageType: 3, messageId: "19223201" },
  ],
  [
    "CALLERROR (4)",
    '[4,"162376037","NotSupported","SendLocalList.req not implemented",{"k":1}]',
    { messageType: 4, messageId: "162376037", errorCode: "NotSupported" },
  ],
] as const;

const modern = [
  [
    "signed CALL (2)",
    '[2,"19223201",{},"BootNotification-Signed",{"payload":"eyJ9"}]',
    { messageType: 2, messageId: "19223201", action: "BootNotification-Signed" },
  ],
] as const;

const latestOnly = [
  [
    "CALLRESULTERROR (5)",
    '[5,"19223201","ProtocolError","Bad tariff",{"field":"x"}]',
    { messageType: 5, messageId: "19223201", errorCode: "ProtocolError" },
  ],
  [
    "SEND (6)",
    '[6,"19223201","NotifyPeriodicEventStream",{"id":1}]',
    { messageType: 6, messageId: "19223201", action: "NotifyPeriodicEventStream" },
  ],
] as const;

type Row = [Version, string, string, Record<string, unknown>];
const accepted: Row[] = [
  ...versions.flatMap((version) =>
    common.map(([label, raw, metadata]) => [version, label, raw, metadata] as Row),
  ),
  ...(["2.0.1", "2.1"] as const).flatMap((version) =>
    modern.map(([label, raw, metadata]) => [version, label, raw, metadata] as Row),
  ),
  ...latestOnly.map(([label, raw, metadata]) => ["2.1", label, raw, metadata] as Row),
];

describe("createWireInspector metadata", () => {
  it.each(accepted)("reports %s %s", (version, _label, raw, metadata) => {
    const observation = observeOne(raw, { direction: "csms-to-station", version });
    expect(observation.metadata).toStrictEqual(metadata);
    expect(observation.direction).toBe("csms-to-station");
    expect(observation.version).toBe(version);
    expect(observation.size).toBe(utf8Length(raw));
    expect(observation.truncated).toBe(false);
  });

  it.each([
    ...legacy.flatMap(
      (version) =>
        [
          [
            version,
            '[5,"a","ProtocolError","",{}]',
            { messageType: 5, messageId: "a" },
            "unsupported-message-type",
          ],
          [
            version,
            '[2,"a",{},"BootNotification-Signed",{"payload":"eyJ9"}]',
            { messageType: 2, messageId: "a" },
            "invalid-arity",
          ],
        ] as const,
    ),
    [
      "2.0.1",
      '[6,"a","Notify",{}]',
      { messageType: 6, messageId: "a" },
      "unsupported-message-type",
    ],
    ["2.1", '[2,123,"Heartbeat",{}]', { messageType: 2 }, "invalid-message-id"],
    // The response owed for an unreadable id is no part of an observation.
    ["2.0.1", "[3,123,{}]", { messageType: 3 }, "invalid-message-id"],
    ["2.1", "[3,123,{}]", { messageType: 3 }, "invalid-message-id"],
    ["2.1", '[2,"a","Heartbeat"]', { messageType: 2, messageId: "a" }, "invalid-arity"],
    ["2.1", '[9,"a"]', { messageType: 9, messageId: "a" }, "unknown-message-type"],
    ["2.1", '{"not":"an array"}', {}, "not-an-array"],
    ["2.1", '[2,"a","Heartbeat",{', {}, "invalid-json"],
  ] as const)("refuses on %s %s with diagnostic and evidence", (version, raw, evidence, reason) => {
    const observation = observeOne(raw, { direction: "station-to-csms", version });
    expect(observation.metadata).toStrictEqual({ ...evidence, diagnostic: reason });
  });
});

// The peer's strings are cut after their limit and marked with `…`: 36 code
// units for a message id (J16 §4.1.4, P4 §4.1.4), 64 for an action or an
// error code, as action names are in the messages of the validator.
describe("createWireInspector bounds the peer's strings", () => {
  const id36 = "i".repeat(36);
  const name64 = "A".repeat(64);
  const metadataOf = (raw: string) => observeOne(raw).metadata;

  it.each([
    ["over the limit", `${id36}x`, `${id36}…`],
    ["at the limit", id36, id36],
    ["short", "a1", "a1"],
  ])("bounds a refused message id %s", (_label, id, expected) => {
    expect(metadataOf(`[2,${JSON.stringify(id)},"Heartbeat",{}]`).messageId).toBe(expected);
  });

  // Every action ends with "-Signed", which the signed CALL requires (P4 §7.1).
  const signed64 = `${"A".repeat(57)}-Signed`;
  it.each([
    ["over the limit", `A${signed64}`, `A${signed64.slice(0, 63)}…`],
    ["at the limit", signed64, signed64],
    ["short", "BootNotification-Signed", "BootNotification-Signed"],
  ])("bounds a CALL and a SEND action %s", (_label, action, expected) => {
    const name = JSON.stringify(action);
    expect(metadataOf(`[2,"a1",${name},{}]`).action).toBe(expected);
    expect(metadataOf(`[2,"a1",{},${name},{"payload":"eyJ9"}]`).action).toBe(expected);
    expect(metadataOf(`[6,"a1",${name},{}]`).action).toBe(expected);
  });

  it.each([
    ["over the limit", `${name64}x`, `${name64}…`],
    ["at the limit", name64, name64],
    ["short", "NotSupported", "NotSupported"],
  ])("bounds a CALLERROR and a CALLRESULTERROR code %s", (_label, code, expected) => {
    const name = JSON.stringify(code);
    expect(metadataOf(`[4,"a1",${name},"",{}]`).errorCode).toBe(expected);
    expect(metadataOf(`[5,"a1",${name},"",{}]`).errorCode).toBe(expected);
  });

  // A pair across the cut is left out whole: no lone surrogate before `…`.
  it("never splits a surrogate pair at the cut", () => {
    const id = `${"i".repeat(35)}😀x`;
    const code = `${"A".repeat(63)}😀x`;
    const { messageId } = metadataOf(`[2,${JSON.stringify(id)},"Heartbeat",{}]`);
    const { errorCode } = metadataOf(`[4,"a1",${JSON.stringify(code)},"",{}]`);
    expect(messageId).toBe(`${"i".repeat(35)}…`);
    expect(errorCode).toBe(`${"A".repeat(63)}…`);
    for (const bounded of [messageId, errorCode]) expect(bounded).not.toMatch(/\p{Surrogate}/u);
  });

  // The mark alone is ambiguous: a peer may end a string with `…`, at any length.
  it("names the strings it cut, and no other that ends with the mark", () => {
    const cutOf = (frame: unknown[]) => metadataOf(JSON.stringify(frame)).cut;
    expect(cutOf([2, `${id36}x`, "Heartbeat", {}])).toEqual(["messageId"]);
    expect(cutOf([2, `${"i".repeat(35)}😀`, "Heartbeat", {}])).toEqual(["messageId"]);
    expect(cutOf([2, `${id36}…`, "Heartbeat", {}])).toEqual(["messageId"]);
    expect(cutOf([2, "a1", `${"A".repeat(63)}😀`, {}])).toEqual(["action"]);
    expect(cutOf([4, "a1", `${name64}x`, "", {}])).toEqual(["errorCode"]);
    expect(cutOf([4, "a1", `${"A".repeat(63)}…`, "", {}])).toBeUndefined();
    const own = metadataOf(JSON.stringify([2, `${"i".repeat(35)}…`, `${"A".repeat(63)}…`, {}]));
    expect(own).toStrictEqual({
      messageType: 2,
      messageId: `${"i".repeat(35)}…`,
      action: `${"A".repeat(63)}…`,
    });
    expect(Object.isFrozen(cutOf([2, "a1", `${name64}x`, {}]))).toBe(true);
  });
});

describe("createWireInspector observation", () => {
  it("freezes the observation and its metadata", () => {
    const observation = observeOne('[2,"a","Heartbeat",{}]');
    expect(Object.isFrozen(observation)).toBe(true);
    expect(Object.isFrozen(observation.metadata)).toBe(true);
  });

  it("passes encoding and the same connection reference through", () => {
    const connection = { chargePointId: "CP-1", tenant: "t" };
    const observation = observeOne('[3,"a",{}]', {
      ...context,
      encoding: "lossy-binary",
      connection,
    });
    expect(observation.encoding).toBe("lossy-binary");
    expect(observation.connection).toBe(connection);
    expect(Object.isFrozen(connection)).toBe(false);
  });

  it("omits encoding and connection when the context has none", () => {
    const observation = observeOne('[3,"a",{}]');
    expect(observation).not.toHaveProperty("encoding");
    expect(observation).not.toHaveProperty("connection");
  });

  it("takes the timestamp from the injected clock", () => {
    expect(observeOne('[3,"a",{}]').timestamp).toBe("2026-01-02T03:04:05.678Z");
  });
});

describe("createWireInspector capture", () => {
  const raw = '[2,"a","DataTransfer",{"data":"secret"}]';

  it("captures metadata only by default, with no raw key", () => {
    const observation = observeOne(raw);
    expect(observation).not.toHaveProperty("raw");
    expect(observation.truncated).toBe(false);
    expect(observation.size).toBe(utf8Length(raw));
  });

  it("keeps the input itself in raw capture", () => {
    const observation = observeOne(raw, context, { capture: "raw" });
    expect(observation.raw).toBe(raw);
    expect(observation.truncated).toBe(false);
  });

  it("never truncates in metadata mode, whatever maxRawLength", () => {
    const observation = observeOne(raw, context, { maxRawLength: 0 });
    expect(observation).not.toHaveProperty("raw");
    expect(observation.truncated).toBe(false);
  });

  it("truncates to maxRawLength UTF-8 bytes", () => {
    const observation = observeOne(raw, context, { capture: "raw", maxRawLength: 10 });
    expect(observation.raw).toBe(raw.slice(0, 10));
    expect(observation.truncated).toBe(true);
    expect(observation.size).toBe(utf8Length(raw));
  });

  it("keeps an empty prefix with maxRawLength 0", () => {
    const observation = observeOne(raw, context, { capture: "raw", maxRawLength: 0 });
    expect(observation.raw).toBe("");
    expect(observation.truncated).toBe(true);
  });

  it("does not truncate an empty frame with maxRawLength 0", () => {
    const observation = observeOne("", context, { capture: "raw", maxRawLength: 0 });
    expect(observation.raw).toBe("");
    expect(observation.truncated).toBe(false);
    expect(observation.size).toBe(0);
  });

  it("keeps the whole frame at the exact byte boundary", () => {
    const text = '[3,"é",{}]';
    const size = utf8Length(text);
    const exact = observeOne(text, context, { capture: "raw", maxRawLength: size });
    expect(exact.raw).toBe(text);
    expect(exact.truncated).toBe(false);
    const below = observeOne(text, context, { capture: "raw", maxRawLength: size - 1 });
    expect(below.truncated).toBe(true);
    expect(utf8Length(below.raw!)).toBeLessThanOrEqual(size - 1);
  });

  it("never splits a two-byte character", () => {
    const observation = observeOne("aé", context, { capture: "raw", maxRawLength: 2 });
    expect(observation.raw).toBe("a");
  });

  it("never splits a surrogate pair", () => {
    const text = "ab\u{1F600}c";
    expect(utf8Length(text)).toBe(7);
    for (const max of [2, 3, 4, 5]) {
      const observation = observeOne(text, context, { capture: "raw", maxRawLength: max });
      expect(observation.raw).toBe("ab");
      expect(observation.size).toBe(7);
    }
    expect(observeOne(text, context, { capture: "raw", maxRawLength: 6 }).raw).toBe("ab\u{1F600}");
  });

  it("counts a lone surrogate as three bytes", () => {
    const text = "a\uD800b";
    expect(observeOne(text).size).toBe(utf8Length(text));
    expect(observeOne(text, context, { capture: "raw", maxRawLength: 3 }).raw).toBe("a");
    expect(observeOne(text, context, { capture: "raw", maxRawLength: 4 }).raw).toBe("a\uD800");
  });

  it("counts an isolated low surrogate as three bytes", () => {
    const text = "a\uDC00b";
    expect(utf8Length("\uDC00")).toBe(3);
    expect(observeOne(text).size).toBe(utf8Length(text));
    const below = observeOne(text, context, { capture: "raw", maxRawLength: 3 });
    expect(below.raw).toBe("a");
    expect(below.truncated).toBe(true);
    const at = observeOne(text, context, { capture: "raw", maxRawLength: 4 });
    expect(at.raw).toBe("a\uDC00");
    expect(at.truncated).toBe(true);
    expect(at.size).toBe(5);
  });

  it("counts a high surrogate at the very end as three bytes", () => {
    const text = "a\uD800";
    expect(observeOne(text).size).toBe(utf8Length(text));
    const below = observeOne(text, context, { capture: "raw", maxRawLength: 3 });
    expect(below.raw).toBe("a");
    expect(below.truncated).toBe(true);
    const exact = observeOne(text, context, { capture: "raw", maxRawLength: 4 });
    expect(exact.raw).toBe(text);
    expect(exact.truncated).toBe(false);
    expect(exact.size).toBe(4);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    "rejects maxRawLength %s at creation",
    (maxRawLength) => {
      expect(() => createWireInspector({ maxRawLength })).toThrow(TypeError);
    },
  );
});

describe("createWireInspector disabled shape", () => {
  it("returns without reading the clock when no observer is set", () => {
    let reads = 0;
    const inspector = createWireInspector({
      capture: "raw",
      now: () => {
        reads += 1;
        return fixedDate;
      },
    });
    expect(inspector.observe('[2,"a","Heartbeat",{}]', context)).toBeUndefined();
    expect(reads).toBe(0);
  });

  it("works without options", () => {
    expect(createWireInspector().observe("[", context)).toBeUndefined();
  });
});

describe("createWireInspector containment", () => {
  const unhandled: unknown[] = [];
  const probe = (reason: unknown) => unhandled.push(reason);
  beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", probe);
  });
  afterEach(() => {
    process.off("unhandledRejection", probe);
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("reports a synchronous observer throw", () => {
    const errors: unknown[] = [];
    const failure = new Error("observer");
    const inspector = createWireInspector({
      onObservation: () => {
        throw failure;
      },
      onError: (error) => errors.push(error),
    });
    let next = false;
    inspector.observe('[3,"a",{}]', context);
    next = true;
    expect(next).toBe(true);
    expect(errors).toEqual([failure]);
  });

  it("reports an asynchronous observer rejection without an unhandled rejection", async () => {
    const errors: unknown[] = [];
    const failure = new Error("async observer");
    const inspector = createWireInspector({
      onObservation: async () => {
        throw failure;
      },
      onError: (error) => errors.push(error),
    });
    expect(inspector.observe('[3,"a",{}]', context)).toBeUndefined();
    await settle();
    expect(errors).toEqual([failure]);
    expect(unhandled).toEqual([]);
  });

  it("reports a thenable whose then throws", () => {
    const errors: unknown[] = [];
    const failure = new Error("then");
    const throwing = () => {
      throw failure;
    };
    // A Proxy keeps the `then` key out of an object literal (unicorn/no-thenable).
    const thenable = new Proxy({}, { get: (_, key) => (key === "then" ? throwing : undefined) });
    const inspector = createWireInspector({
      onObservation: () => thenable as unknown as Promise<void>,
      onError: (error) => errors.push(error),
    });
    expect(() => inspector.observe('[3,"a",{}]', context)).not.toThrow();
    expect(errors).toEqual([failure]);
  });

  it("swallows a throwing onError on both paths", async () => {
    const onError = () => {
      throw new Error("onError");
    };
    const sync = createWireInspector({
      onObservation: () => {
        throw new Error("sync");
      },
      onError,
    });
    const async = createWireInspector({
      onObservation: () => Promise.reject(new Error("async")),
      onError,
    });
    expect(() => sync.observe('[3,"a",{}]', context)).not.toThrow();
    expect(() => async.observe('[3,"a",{}]', context)).not.toThrow();
    await settle();
    expect(unhandled).toEqual([]);
  });

  it("swallows observer failures when no onError is set", async () => {
    const sync = createWireInspector({
      onObservation: () => {
        throw new Error("sync");
      },
    });
    const async = createWireInspector({ onObservation: () => Promise.reject(new Error("async")) });
    expect(() => sync.observe('[3,"a",{}]', context)).not.toThrow();
    expect(() => async.observe('[3,"a",{}]', context)).not.toThrow();
    await settle();
    expect(unhandled).toEqual([]);
  });

  it.each([
    [
      "throwing",
      () => {
        throw new Error("clock");
      },
    ],
    ["invalid date", () => new Date(Number.NaN)],
  ])("reports a %s clock and emits nothing", (_label, clock) => {
    const { inspector, observations, errors } = collect({ now: clock });
    expect(() => inspector.observe('[3,"a",{}]', context)).not.toThrow();
    expect(observations).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it("emits empty metadata and reports a TypeError for an unknown runtime version", () => {
    const { inspector, observations, errors } = collect({ capture: "raw" });
    const raw = '[2,"a","Heartbeat",{}]';
    const bad = { direction: "station-to-csms", version: "2.2" } as unknown as WireContext;
    expect(() => inspector.observe(raw, bad)).not.toThrow();
    expect(observations).toHaveLength(1);
    expect(observations[0]!.metadata).toStrictEqual({});
    expect(observations[0]!.raw).toBe(raw);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
  });

  it("never throws on a malformed runtime context", () => {
    const { inspector, errors } = collect();
    expect(() => inspector.observe("[]", null as unknown as WireContext)).not.toThrow();
    expect(errors).toHaveLength(1);
  });
});

describe("createWireInspector decoded capture", () => {
  it.each([
    ["an accepted frame", '[2,"a1","Heartbeat",{"x":1}]'],
    ["a null payload", '[2,"a1","Heartbeat",null]'],
    ["a refused frame, with its value", '[4,"a1","GenericError","boom"]'],
    ["a text that is not JSON", '[2,"a1","Heart'],
  ])("hands over the result of the codec for %s", (_label, raw) => {
    const observation = observeOne(raw, context, { capture: "decoded", maxRawLength: 1 });
    expect(observation.decoded).toStrictEqual(decodeFrame(raw, { version: context.version }));
    expect(observation.metadata).toStrictEqual(observeOne(raw).metadata);
    expect(observation.size).toBe(utf8Length(raw));
    expect(observation.truncated).toBe(false);
    expect("raw" in observation).toBe(false);
  });

  it.each(["metadata", "raw"] as const)("is not that of %s", (capture) => {
    expect("decoded" in observeOne('[3,"a1",{}]', context, { capture })).toBe(false);
  });

  it("has nothing to hand over for an unknown version", () => {
    const { inspector, observations, errors } = collect({ capture: "decoded" });
    inspector.observe('[3,"a1",{}]', { ...context, version: "2.2" as Version });
    expect(errors).toHaveLength(1);
    expect(observations).toHaveLength(1);
    expect("decoded" in observations[0]!).toBe(false);
  });
});
