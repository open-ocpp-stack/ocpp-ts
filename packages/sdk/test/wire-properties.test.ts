// Property tests of the OCPP-J codec (#97) on random frames: the structured
// frame survives a round trip, and one known fault gives the refusal of
// docs/ocpp-j-codec.md ("Decoder decisions", "Encoder checks"). Golden texts
// and raw relaying have their own tests.
import { isDeepStrictEqual } from "node:util";

import * as fc from "fast-check";
import { describe, expect, it, vi } from "vite-plus/test";

import { decodeFrame, encodeFrame } from "../src/index.js";
import type { DiagnosticReason, EncodeReason, Version } from "../src/index.js";
import {
  PROPERTY_TEST_TIMEOUT,
  assertProperty,
  isReplay,
  propertySettings,
} from "./property-settings.js";
import {
  foreignCode,
  frames,
  isLegacy,
  json,
  jsonText,
  kindsOf,
  knownCode,
  layout,
  propertyName,
  shortText,
  textOf,
} from "./wire-arbitraries.js";
import type { Frame, Kind, Layout } from "./wire-arbitraries.js";
import { legacy, versions } from "./wire-versions.js";

vi.setConfig({ testTimeout: PROPERTY_TEST_TIMEOUT });

/** Runs per version of each property. */
const RUNS = 3000;
/** Runs per version of each refusal. */
const REFUSAL_RUNS = 750;

type Elements = readonly unknown[];

/** Bypasses the type gating: these frames are built from `unknown` elements. */
const encode = (frame: Elements, version: Version) => encodeFrame(frame as never, { version });

/** Rebuilds objects through `fromEntries`, which keeps an own `__proto__` key. */
function positiveZero(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(positiveZero);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, member]) => [key, positiveZero(member)]),
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

/** Same own keys, prototypes, strings and signs of zero: unlike `toEqual`, nothing is lenient. */
function assertSame(actual: unknown, expected: unknown): void {
  if (isDeepStrictEqual(actual, expected)) return;
  throw new Error(`Expected ${fc.stringify(expected)}, got ${fc.stringify(actual)}`);
}

/** Requires every kind of the version, unless a replay runs a few frames on purpose. */
async function assertEveryKind(
  version: Version,
  arbitrary: fc.Arbitrary<Frame>,
  check: (frame: Elements, style: Layout) => void,
): Promise<void> {
  const seen = new Set<Kind>();
  const property = fc.property(arbitrary, layout, ({ kind, frame }, style) => {
    check(frame, style);
    seen.add(kind);
  });
  const settings = propertySettings();
  await assertProperty(property, RUNS, settings);
  if (isReplay(settings)) return;
  expect([...seen].sort()).toEqual([...kindsOf(version)].sort());
}

describe("valid frames", () => {
  it.each(versions)("round-trip every kind on OCPP %s", async (version) => {
    await assertEveryKind(version, frames(version, knownCode(version)), (frame) => {
      const encoded = encode(frame, version);
      if (!encoded.ok) throw new Error(encoded.message);
      // `-0` becomes `0`: the only canonicalisation, documented under "Encoder
      // checks" (#77). The text itself is not compared.
      const expected = { ok: true, raw: encoded.raw, frame: positiveZero(frame) };
      assertSame(decodeFrame(encoded.raw, { version }), expected);
    });
  });

  it.each(versions)("decode from any JSON text on OCPP %s", async (version) => {
    const code = fc.oneof(knownCode(version), foreignCode(version));
    await assertEveryKind(version, frames(version, code), (frame, style) => {
      const raw = jsonText(frame, style);
      assertSame(decodeFrame(raw, { version }), { ok: true, raw, frame });
    });
  });
});

function assertRefused(
  raw: string,
  version: Version,
  reason: DiagnosticReason,
  frame: Elements = [],
): void {
  const [type, id] = frame;
  const result = decodeFrame(raw, { version });
  const { value, ...refusal } = { value: undefined, ...result };
  assertSame("value" in result, reason !== "invalid-json");
  if ("value" in result) assertSame(value, JSON.parse(raw));
  expect(refusal).toStrictEqual({
    ok: false,
    raw,
    diagnostic: {
      reason,
      message: expect.any(String),
      ...(typeof type === "number" ? { messageType: type } : {}),
      ...(typeof id === "string" ? { messageId: id } : {}),
      response: expect.any(Object),
    },
  });
}

const replaced = (frame: Elements, index: number, value: unknown): Elements =>
  frame.map((element, at) => (at === index ? value : element));

const valid = (version: Version, only?: readonly Kind[]) =>
  frames(version, knownCode(version), only);

/**
 * A valid frame whose element at one of `at` (by kind) takes a value that is
 * wrong there. Like the other faults, not a `chain`: it would lose the shrinking.
 */
const withElement = (
  version: Version,
  at: Partial<Record<Kind, Readonly<Record<number, fc.Arbitrary<unknown>>>>>,
): fc.Arbitrary<Elements> =>
  fc.oneof(
    ...kindsOf(version).flatMap((kind) =>
      Object.entries(at[kind] ?? {}).map(([index, wrong]) =>
        fc
          .tuple(valid(version, [kind]), wrong)
          .map(([{ frame }, value]) => replaced(frame, Number(index), value)),
      ),
    ),
  );

const isKnownType = (value: unknown) => [2, 3, 4, 5, 6].some((type) => type === value);
const unknownType = fc
  .oneof(
    fc.constantFrom<unknown>(0, 1, 7, -2, 2.5, "2", null, true, [2]),
    fc.integer(),
    fc.double({ min: 2, max: 6, noNaN: true }),
    json,
  )
  .filter((value) => !isKnownType(value));
const nonString = json.filter((value) => typeof value !== "string");
/** Where `null` is allowed. */
const nonObject = json.filter((value) => typeof value !== "object" || Array.isArray(value));
const wrongId = fc.oneof(fc.constant(""), textOf(fc.constantFrom(37, 38, 72, 300)), nonString);
const wrongAction = fc.oneof(fc.constant(""), nonString);
const wrongSignedAction = fc.oneof(
  fc.constantFrom("-Signed", "Heartbeat", "Heartbeat-signed", "Heartbeat-Signed "),
  shortText,
  wrongAction,
);
const wrongObject = fc.oneof(fc.constant(null), nonObject);

const isText = (value: unknown) => typeof value === "string" && value !== "";

/** Element counts of the decision table, row 6. */
function lengthsOf(type: unknown, version: Version): readonly number[] {
  if (type === 2) return isLegacy(version) ? [4] : [4, 5];
  if (type === 3) return [3];
  return type === 6 ? [4] : [5];
}

interface Refusal {
  readonly title: string;
  readonly reason: EncodeReason;
  readonly on?: readonly Version[];
  readonly faults: (version: Version) => fc.Arbitrary<Elements>;
}

/** One fault per frame, in the order of the decision table (rows 3-9). */
const refusals: readonly Refusal[] = [
  {
    title: "an unknown message type",
    reason: "unknown-message-type",
    faults: (version) =>
      fc.tuple(valid(version), unknownType).map(([{ frame }, type]) => replaced(frame, 0, type)),
  },
  {
    title: "a message type of a later version",
    reason: "unsupported-message-type",
    on: [...legacy, "2.0.1"],
    faults: () => valid("2.1", ["CALLRESULTERROR", "SEND"]).map(({ frame }) => frame),
  },
  {
    title: "a malformed message id",
    reason: "invalid-message-id",
    faults: (version) =>
      fc.tuple(valid(version), wrongId).map(([{ frame }, id]) => replaced(frame, 1, id)),
  },
  {
    title: "the wrong number of elements",
    reason: "invalid-arity",
    faults: (version) =>
      fc
        .tuple(valid(version), fc.nat(), fc.array(json, { minLength: 5, maxLength: 5 }))
        .map(([{ frame }, pick, extra]) => {
          const right = lengthsOf(frame[0], version);
          const lengths = [2, 3, 4, 5, 6, 7].filter((length) => !right.includes(length));
          return [...frame, ...extra].slice(0, lengths[pick % lengths.length]);
        }),
  },
  {
    title: "a signed CALL",
    reason: "invalid-arity",
    on: legacy,
    faults: () => valid("2.0.1", ["signed CALL"]).map(({ frame }) => frame),
  },
  {
    title: "a malformed action",
    reason: "invalid-action",
    faults: (version) =>
      withElement(version, {
        CALL: { 2: wrongAction },
        SEND: { 2: wrongAction },
        "signed CALL": { 3: wrongSignedAction },
      }),
  },
  {
    title: "a malformed payload",
    reason: "invalid-payload",
    faults: (version) =>
      withElement(version, {
        CALL: { 3: nonObject },
        CALLRESULT: { 2: nonObject },
        SEND: { 3: nonObject },
        "signed CALL": { 2: wrongObject, 4: wrongObject },
      }),
  },
  {
    title: "a malformed error frame",
    reason: "invalid-error",
    faults: (version) => {
      const tooLong = isLegacy(version) ? [] : [textOf(fc.constantFrom(256, 257, 2000))];
      const elements = { 2: nonString, 3: fc.oneof(nonString, ...tooLong), 4: wrongObject };
      return withElement(version, { CALLERROR: elements, CALLRESULTERROR: elements });
    },
  },
];

/**
 * The encoder gives the decoder's reason, but for a 5-element CALL before 2.x,
 * which its caller meant as a signed one ("Asymmetries between decode and encode").
 */
const encodeReason = (reason: EncodeReason, frame: Elements, version: Version): EncodeReason =>
  isLegacy(version) && reason === "invalid-arity" && frame[0] === 2 && frame.length === 5
    ? "unsupported-message-type"
    : reason;

/** Edits that make the text of a JSON array invalid: cut, or with something around it. */
const garbage: readonly ((text: string, at: number) => string)[] = [
  (text, at) => text.slice(0, at % text.length),
  (text) => `${text.slice(0, -1)},]`,
  (text) => `${text}]`,
  (text) => `${text},`,
  (text) => `${text}\u0000`,
  (text) => `${text} ${text}`,
  (text) => `﻿${text}`,
  (text) => ` ${text}`,
];

const reasons = {
  "invalid-json": true,
  "not-an-array": true,
  "unknown-message-type": true,
  "unsupported-message-type": true,
  "invalid-message-id": true,
  "invalid-action": true,
  "invalid-arity": true,
  "invalid-payload": true,
  "invalid-error": true,
} satisfies Record<DiagnosticReason, true>;

describe("malformed frames", () => {
  for (const { title, reason, on = versions, faults } of refusals) {
    it.each(on)(`refuse ${title} on OCPP %s`, async (version) => {
      const property = fc.property(faults(version), layout, (frame, style) => {
        assertRefused(jsonText(frame, style), version, reason, frame);
        const encoded = encode(frame, version);
        // The one asymmetry of the ids: an error frame may answer an over-long one (#430).
        const [type, id] = frame;
        if (reason === "invalid-message-id" && (type === 4 || type === 5) && isText(id)) {
          expect(encoded.ok).toBe(true);
          return;
        }
        expect(encoded).toStrictEqual({
          ok: false,
          reason: encodeReason(reason, frame, version),
          message: expect.any(String),
        });
      });
      await assertProperty(property, REFUSAL_RUNS);
    });
  }

  it.each(versions)("refuse a text that is not JSON on OCPP %s", async (version) => {
    const text = fc
      .tuple(valid(version), layout, fc.constantFrom(...garbage), fc.nat())
      .map(([{ frame }, style, edit, at]) => edit(jsonText(frame, style), at));
    await assertProperty(
      fc.property(text, (raw) => assertRefused(raw, version, "invalid-json")),
      REFUSAL_RUNS,
    );
  });

  it.each(versions)("refuse a JSON text that is no array on OCPP %s", async (version) => {
    const text = fc
      .tuple(json, layout)
      .filter(([value]) => !Array.isArray(value))
      .map(([value, style]) => jsonText(value, style));
    await assertProperty(
      fc.property(text, (raw) => assertRefused(raw, version, "not-an-array")),
      REFUSAL_RUNS,
    );
  });

  it.each(versions)("never throw whatever the text on OCPP %s", async (version) => {
    const almost = fc
      .tuple(valid(version), fc.nat(6), json)
      .map(([{ frame }, index, value]) => replaced(frame, index, value));
    const text = fc.oneof(
      shortText,
      fc.string({ unit: fc.constantFrom(...'[]{}",:2-.e0tn \\u'), maxLength: 20 }),
      fc.tuple(fc.oneof(almost, json), layout).map(([value, style]) => jsonText(value, style)),
    );
    const property = fc.property(text, (raw) => {
      const result = decodeFrame(raw, { version });
      expect(result.raw).toBe(raw);
      if (!result.ok) expect(Object.keys(reasons)).toContain(result.diagnostic.reason);
    });
    await assertProperty(property, RUNS);
  });
});

/** Values JSON drops or rewrites, with the pointer of the culprit inside them. */
const altered: readonly (readonly [value: unknown, pointer: string])[] = [
  [undefined, ""],
  [Number.NaN, ""],
  [Number.NEGATIVE_INFINITY, ""],
  [1n, ""],
  [Symbol("s"), ""],
  [new Date(0), ""],
  [Object.create({ inherited: 1 }), ""],
  [{ toJSON: () => 1 }, "/toJSON"],
  // oxlint-disable-next-line no-sparse-arrays
  [[0, , 2], "/1"],
];

/** `value` inside objects and arrays (`null` keys), with its JSON pointer (RFC 6901). */
function nested(keys: readonly (string | null)[], value: unknown): readonly [unknown, string] {
  const [key, ...rest] = keys;
  if (key === undefined) return [value, ""];
  const [inner, pointer] = nested(rest, value);
  if (key === null) return [[true, inner], `/1${pointer}`];
  const escaped = key.replaceAll("~", "~0").replaceAll("/", "~1");
  return [Object.fromEntries([[key, inner]]), `/${escaped}${pointer}`];
}

describe("encoded frames", () => {
  it.each(versions)("refuse a value JSON would alter anywhere on OCPP %s", async (version) => {
    const keys = fc
      .tuple(propertyName, fc.array(fc.option(propertyName), { maxLength: 3 }))
      .map(([first, rest]) => [first, ...rest]);
    const property = fc.property(
      valid(version),
      fc.boolean(),
      keys,
      fc.constantFrom(...altered),
      ({ kind, frame }, extension, path, [value, culprit]) => {
        const index = kind === "signed CALL" && extension ? 2 : frame.length - 1;
        const [member, pointer] = nested(path, value);
        const members = [frame[index] ?? {}, member as object].flatMap(Object.entries);
        const result = encode(replaced(frame, index, Object.fromEntries(members)), version);
        expect(result).toMatchObject({ ok: false, reason: "invalid-payload" });
        const prefix = `Value at /${index}${pointer}${culprit} is `;
        expect(result.ok ? "" : result.message.slice(0, prefix.length)).toBe(prefix);
      },
    );
    await assertProperty(property, RUNS);
  });
});

describe("random frames", () => {
  it("compare own __proto__ keys and signed zeros strictly", () => {
    const own = JSON.parse('{"__proto__":{"a":1}}') as unknown;
    expect(() => assertSame(own, JSON.parse('{"__proto__":{"a":1}}'))).not.toThrow();
    expect(() => assertSame(positiveZero(own), own)).not.toThrow();
    for (const other of [{}, Object.create({ a: 1 }), JSON.parse('{"__proto__":{"a":2}}')]) {
      expect(() => assertSame(own, other)).toThrow(/Expected/);
      expect(() => assertSame(other, own)).toThrow(/Expected/);
    }
    expect(() => assertSame([0], [-0])).toThrow(/Expected/);
    expect(() => assertSame({ a: undefined }, {})).toThrow(/Expected/);
  });

  it.each(versions)("reach the limits and the odd values of OCPP %s", async (version) => {
    const drawn = await fc.sample(frames(version, knownCode(version)), { seed: 97, numRuns: 1000 });
    const sample = drawn.map(({ frame }) => frame);
    const lengths = (elements: Elements) => elements.map((element) => String(element).length);
    expect(lengths(sample.map(([, id]) => id))).toEqual(expect.arrayContaining([1, 35, 36]));
    const descriptions = sample.filter(([type]) => type === 4).map((frame) => frame[3]);
    expect(lengths(descriptions)).toEqual(
      expect.arrayContaining(isLegacy(version) ? [0, 254, 255, 256, 2000] : [0, 254, 255]),
    );
    const texts = sample.map((frame) => fc.stringify(frame));
    for (const odd of ['["__proto__"]', "-0", "\\ud83d", "\u{1F50C}", "null"]) {
      expect(texts.some((text) => text.includes(odd))).toBe(true);
    }
  });
});
