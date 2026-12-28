// Property test of the lossless contract of encodeFrame (#77) on atypical
// objects: a frame it accepts decodes, in the same version, to its JSON
// projection (docs/ocpp-j-codec.md), which is built next to the objects and not
// read from the text. What the session keeps of the frame is what its text gives.
import { isDeepStrictEqual, types } from "node:util";

import * as fc from "fast-check";
import { describe, expect, it, vi } from "vite-plus/test";

import { decodeFrame, encodeFrame } from "../src/index.js";
import type { EncodeReason, Version } from "../src/index.js";
import { encodeElements } from "../src/wire/encode.js";
import {
  PROPERTY_TEST_TIMEOUT,
  assertProperty,
  isReplay,
  propertySettings,
} from "./property-settings.js";
import { frames, json, kindsOf, knownCode, textOf } from "./wire-arbitraries.js";
import { dress, scopesOf, transformations } from "./wire-atypical.js";
import type { Atypical, Transformation } from "./wire-atypical.js";
import { versions } from "./wire-versions.js";

vi.setConfig({ testTimeout: PROPERTY_TEST_TIMEOUT });

/** Runs per version. */
const RUNS = 5000;

type Elements = readonly unknown[];

const encode = (frame: unknown, version: Version) => encodeFrame(frame as never, { version });

/**
 * Edits of a valid frame: one element, or the number of elements. They are JSON
 * values, so any refusal comes from the envelope.
 */
const edit: fc.Arbitrary<(frame: Elements) => Elements> = fc.oneof(
  fc
    .tuple(
      fc.nat(4),
      fc.oneof(json, fc.constantFrom(2, 3, 4, 5, 6, 7), textOf(fc.constantFrom(37, 256))),
    )
    .map(([index, value]) => (frame: Elements) => {
      return frame.map((element, at) => (at === index ? value : element));
    }),
  fc
    .array(json, { minLength: 1, maxLength: 3 })
    .map((extra) => (frame: Elements) => [...frame, ...extra]),
  fc.integer({ min: 1, max: 3 }).map((count) => (frame: Elements) => frame.slice(0, -count)),
);

/** Gives every object of the frame an array and an object to nest in. */
const graft = (frame: Elements, inner: unknown): Elements =>
  frame.map((element) =>
    typeof element === "object" && element !== null && !Array.isArray(element)
      ? Object.fromEntries([...Object.entries(element), ["graft", [inner, { inner }]]])
      : element,
  );

/** The counterexample is plain data: the objects are built in the property. */
const cases = (version: Version) =>
  fc
    .record({
      base: frames(version, knownCode(version)),
      change: fc.option(edit, { freq: 2 }),
      inner: json,
      use: fc.oneof(
        ...transformations.map((transformation) =>
          fc.record({
            name: fc.constant(transformation.name),
            scope: fc.constantFrom(...scopesOf(transformation)),
          }),
        ),
      ),
      proxied: fc.boolean(),
      other: json,
      pick: fc.nat(59),
      secondPick: fc.nat(59),
    })
    .map(({ base, change, inner, use, ...rest }) => {
      const frame = graft(base.frame, inner);
      const edited = change ? change(frame) : frame;
      return { kind: base.kind, valid: !change, ...use, ...rest, frame: edited };
    });

const reasons = {
  "unknown-message-type": true,
  "unsupported-message-type": true,
  "invalid-message-id": true,
  "invalid-action": true,
  "invalid-arity": true,
  "invalid-payload": true,
  "invalid-error": true,
} satisfies Record<EncodeReason, true>;

/**
 * What tells `value` from the outcome of `JSON.parse` of a text, if anything: a prototype,
 * a property that is not plain data, or an object held twice.
 */
function unlikeParsed(value: unknown, held = new Set<object>()): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (held.has(value)) return "an object held twice";
  held.add(value);
  const isArray = Array.isArray(value);
  if (Object.getPrototypeOf(value) !== (isArray ? Array : Object).prototype) return "a prototype";
  const descriptors = Object.getOwnPropertyDescriptors(value) as Record<string, PropertyDescriptor>;
  for (const key of Reflect.ownKeys(value) as string[]) {
    if (isArray && key === "length") continue;
    const { writable, enumerable, configurable, value: member } = descriptors[key]!;
    if (!writable || !enumerable || !configurable) return `property ${key}`;
    const found = unlikeParsed(member, held);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** What the session keeps of a frame, against the text sent: the same values, in the same order. */
function checkElements(value: object, version: Version, raw: string) {
  const kept = encodeElements(value as never, { version });
  if (!kept.ok) throw new Error(`Refused with its elements: ${kept.message}`);
  expect(kept.raw).toBe(raw);
  if (!isDeepStrictEqual(kept.elements, JSON.parse(raw))) {
    throw new Error(`Expected ${raw}, got ${fc.stringify(kept.elements)}`);
  }
  expect(JSON.stringify(kept.elements), "in the order of the text").toBe(raw);
  expect(unlikeParsed(kept.elements)).toBeUndefined();
}

/**
 * Checks one case and returns its class. `encoded` is judged by what the codec
 * page says of the transformation and of the projection, an ordinary frame, whose
 * own verdict the other property tests check:
 *
 * - accepted: the decoded frame is the projection, which holds the first read of
 *   an unstable value, the only one the contract makes. That is not vacuous: a
 *   later read gives something else, and none may happen;
 * - refused although its projection is accepted: only by a refused transformation.
 */
function check(atypical: Atypical, version: Version, valid: boolean) {
  const { transformation, scope } = atypical;
  const { value, projection, applied, reread } = dress(atypical);
  const refused = transformation.refused && applied > 0;
  const plain = encode(projection, version);
  if (valid) expect(plain.ok, "a valid frame is accepted").toBe(true);

  // Throwing fails the property.
  const encoded = encode(value, version);
  expect(reread(), "a value is read again").toBe(false);
  if (encoded.ok) {
    // The same objects again, not read yet.
    checkElements(dress(atypical).value, version, encoded.raw);
    const decoded = decodeFrame(encoded.raw, { version });
    // An error frame may carry the over-long id it answers, which no decoder takes (#430).
    const [type, id] = projection as readonly unknown[];
    if ((type === 4 || type === 5) && typeof id === "string" && id.length > 36) {
      expect(decoded).toMatchObject({ ok: false, diagnostic: { reason: "invalid-message-id" } });
    } else if (!isDeepStrictEqual(decoded, { ok: true, raw: encoded.raw, frame: projection })) {
      throw new Error(`Expected ${fc.stringify(projection)}, got ${fc.stringify(decoded)}`);
    }
  } else {
    expect(Object.keys(reasons)).toContain(encoded.reason);
    // The envelope is refused before the walk.
    if (!plain.ok && (scope === "root" || scope === "nested")) {
      expect(encoded.reason, "same envelope refusal").toBe(plain.reason);
    }
  }
  if (!refused) {
    expect(encoded.ok || encoded.reason, "same verdict as the projection").toBe(
      plain.ok || plain.reason,
    );
  } else {
    expect(encoded.ok, "a refused transformation is accepted").toBe(false);
    const envelope = scope === "envelope" || scope === "everywhere";
    if (!encoded.ok && !(transformation.wrongElement && envelope)) {
      // A throw may come before the check that refuses the projection.
      expect(["invalid-payload", !plain.ok && plain.reason]).toContain(encoded.reason);
    }
  }
  return { applied: applied > 0, verdict: `${plain.ok ? "well" : "ill"}-formed` };
}

/** What a test reads of a transformed container. */
interface Observed {
  readonly [key: PropertyKey]: unknown;
}

const prototypeOf = (value: Observed): unknown => Object.getPrototypeOf(value);
/** Each member, read twice. */
const members = (value: Observed) =>
  Object.keys(value).map((key) => ({
    accessor: Object.getOwnPropertyDescriptor(value, key)?.get !== undefined,
    first: value[key],
    second: value[key],
  }));
type Member = ReturnType<typeof members>[number];
const stable = ({ first, second }: Member) => first === second;
const every = (value: Observed, holds: (member: Member) => boolean) => {
  const all = members(value);
  return all.length > 0 && all.every(holds);
};
const throws = (read: () => unknown) => {
  try {
    read();
    return false;
  } catch {
    return true;
  }
};
const cyclic = (value: unknown, ancestors: readonly unknown[] = []): boolean =>
  typeof value === "object" &&
  value !== null &&
  (ancestors.includes(value) ||
    Object.values(value).some((member) => cyclic(member, [...ancestors, value])));

/** What shows each transformation on an array or object of strings. */
const observables: Record<string, (value: Observed) => boolean> = {
  "null prototype": (value) => prototypeOf(value) === null,
  "array subclass": (value) =>
    Array.isArray(value) &&
    prototypeOf(value) !== Array.prototype &&
    isDeepStrictEqual([...(value as unknown[])], ["iterated"]),
  "stable getters": (value) => every(value, (member) => member.accessor && stable(member)),
  "unstable getters": (value) => every(value, (member) => member.accessor && !stable(member)),
  "transparent Proxy": (value) => types.isProxy(value) && members(value).every(stable),
  "unstable Proxy": (value) => {
    const unstable = types.isProxy(value) && every(value, (member) => !stable(member));
    const { length } = value;
    // Listing an array's keys again throws: the list lacks `length`.
    const relisted = Array.isArray(value) ? [] : Object.keys(value);
    return unstable && length !== value["length"] && relisted.length === 0;
  },
  "hidden properties": (value) =>
    Object.getOwnPropertySymbols(value).length > 0 &&
    ["hidden", "unread", "toJSON"].every(
      (key) => Object.getOwnPropertyDescriptor(value, key)?.enumerable === false,
    ) &&
    (!Array.isArray(value) || Object.hasOwn(value, "meta")),
  "shared references": (value) => {
    const [first, second] = Array.isArray(value)
      ? (value.slice(-2) as unknown[])
      : [value["shared"], (value["again"] as unknown[] | undefined)?.[0]];
    return typeof first === "object" && first === second;
  },
  "callable toJSON": (value) => typeof value["toJSON"] === "function",
  "throwing read": (value) =>
    throws(() => [prototypeOf(value), Object.entries(value), value["toJSON"]]),
  "wrong first read": (value) =>
    members(value).some(
      ({ first, second }) => typeof first !== "string" && typeof second === "string",
    ),
  hole: (value) => Array.isArray(value) && Object.keys(value).length < value.length,
  cycle: (value) => cyclic(value),
  "foreign prototype": (value) =>
    ![Object.prototype, Array.prototype, null].includes(prototypeOf(value) as object | null),
};
/** The only container some apply to; the others apply to both. */
const only: Record<string, string> = {
  "array subclass": "array",
  hole: "array",
  "foreign prototype": "object",
};

describe("transformations", () => {
  const picks = Array.from({ length: 60 }, (_, index) => index);
  const full = { array: ["a", "b"], object: { a: "a", b: "b" } };
  const transform = (
    transformation: Transformation,
    held: object,
    pick: number,
    secondPick: number,
  ) => {
    const options = { transformation, scope: "nested", proxied: false, other: "other" } as const;
    const { value, applied } = dress({ ...options, frame: [held], pick, secondPick });
    return { applied, containers: (value as readonly object[])[0] as object };
  };

  it.each(transformations)("$name shows on every container it counts", (transformation) => {
    const { name } = transformation;
    const shows = observables[name] ?? expect.fail("no observable");
    const shown = (containers: object) =>
      Object.entries(containers).flatMap(([kind, value]) => (shows(value as Observed) ? kind : []));
    for (const held of [full, { array: [], object: {} }]) {
      expect(shown(structuredClone(held)), "shows on ordinary containers").toEqual([]);
      for (const pick of picks) {
        const { applied, containers } = transform(transformation, held, pick, 59 - pick);
        const on = shown(containers);
        if (held === full) expect(on).toEqual(only[name] ? [only[name]] : ["array", "object"]);
        expect(applied, "counted").toBe(on.length);
      }
    }
  });

  it("wrong first read pairs every key with every wrong value", () => {
    const transformation = transformations.find(({ name }) => name === "wrong first read");
    if (!transformation) throw new Error("No transformation wrong first read");
    const array = ["a", "b", "c", "d", "e", "f", "g"];
    const pairs = picks.slice(0, 49).map((pick) => {
      const { containers } = transform(transformation, { array }, pick, Math.trunc(pick / 7));
      const [container] = Object.values(containers) as Observed[];
      const read = Object.entries(container ?? {});
      return read.flatMap(([key, first]) =>
        typeof first === "string" ? [] : [key, String(first)],
      );
    });
    expect(new Set(pairs.map((pair) => pair.join(" "))).size).toBe(49);
  });
});

describe("what the session keeps of a frame", () => {
  const read = { count: 0 };
  const shared = { deep: [{ leaf: "a" }] };
  it.each<[string, object]>([
    ["an object at two places", { a: shared, b: shared }],
    ["an object shared by shared objects", { a: [shared, shared], b: { shared }, c: shared.deep }],
    [
      "an accessor",
      {
        get at() {
          return ++read.count;
        },
      },
    ],
    ["an own __proto__", JSON.parse('{"__proto__":{"a":1},"b":{"__proto__":null}}') as object],
    ["names that an object inherits", { constructor: 1, toString: { valueOf: "a" } }],
    ["-0", { zero: -0, list: [-0, 0] }],
    ["names in the order of the engine", { b: 1, 2: 1, a: 1, 1: 1 }],
    ["a null prototype", { __proto__: null, a: { __proto__: null } }],
  ])("is what its text gives, of %s", (_, payload) => {
    read.count = 0;
    const encoded = encode([2, "1", "Reset", payload], "1.6");
    if (!encoded.ok) throw new Error(encoded.message);
    read.count = 0;
    checkElements([2, "1", "Reset", payload], "1.6", encoded.raw);
    expect(read.count).toBeLessThanOrEqual(1);
  });
});

describe("atypical frames", () => {
  it.each(versions)(
    "are refused or decode to their JSON projection on OCPP %s",
    async (version) => {
      const seen = new Map<string, number>();
      const count = (...parts: readonly string[]) => {
        const key = parts.join(", ");
        seen.set(key, (seen.get(key) ?? 0) + 1);
      };
      const property = fc.property(cases(version), ({ kind, valid, name, ...rest }) => {
        const transformation = transformations.find((candidate) => candidate.name === name);
        if (!transformation) throw new Error(`No transformation ${name}`);
        const { applied, verdict } = check({ transformation, ...rest }, version, valid);
        if (!applied) return;
        count(kind, name, verdict);
        count(name, rest.scope, verdict);
      });
      const settings = propertySettings();
      await assertProperty(property, RUNS, settings);
      if (isReplay(settings)) return;
      // Without a refused transformation, « well-formed » is accepted; all else is
      // refused: `check` requires it.
      const required = transformations.flatMap((transformation) =>
        ["well-formed", "ill-formed"].flatMap((verdict) => [
          ...kindsOf(version).map((kind) => `${kind}, ${transformation.name}, ${verdict}`),
          ...scopesOf(transformation).map(
            (scope) => `${transformation.name}, ${scope}, ${verdict}`,
          ),
        ]),
      );
      expect(required.filter((key) => !seen.has(key))).toEqual([]);
    },
  );
});
