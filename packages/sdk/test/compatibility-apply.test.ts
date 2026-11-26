import { describe, expect, it } from "vite-plus/test";
import { applyRules, compileRules } from "../src/compatibility/apply.js";
import type { Diagnostic } from "../src/compatibility/apply.js";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import { deepFreeze } from "../src/model/deep-freeze.js";

const removeNull = (id: string, path: `/${string}`) => ({
  id,
  action: "Reset" as const,
  direction: "incoming-request" as const,
  behavior: "remove-null-optional-property" as const,
  path,
  reason: "test",
});
const rename = (id: string, path: `/${string}`, to: string) => ({
  ...removeNull(id, path),
  behavior: "rename-property" as const,
  to,
});
type TestRule = ReturnType<typeof removeNull> | ReturnType<typeof rename>;
const rulesOf = (...rules: [TestRule, ...TestRule[]]) =>
  compileRules(
    defineCompatibilityProfile({ id: "p", appliesTo: { versions: ["2.0.1"] }, rules }),
    "2.0.1",
  )("Reset", "incoming-request");
const escape = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");
/**
 * Diagnostics that find the whole payload wrong: every property and item, every
 * property of an object one too many, and the new name of each rename of
 * `rules` missing from every object. Rules then run wherever they match.
 */
function everywhere(payload: unknown, rules: readonly TestRule[] = []): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const targets = rules.flatMap((rule) => ("to" in rule ? [rule.to] : []));
  // The paths of the tests are short: no deeper, so that a deep input stays cheap.
  const stack: [unknown, string, number][] = [[payload, "", 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [value, path, depth] = next;
    if (typeof value !== "object" || value === null || depth > 8) continue;
    if (!Array.isArray(value)) {
      for (const property of targets) {
        diagnostics.push({ instancePath: path, keyword: "required", property });
      }
    }
    for (const key of Object.keys(value)) {
      const child = `${path}/${escape(key)}`;
      if (!Array.isArray(value)) {
        diagnostics.push({ instancePath: path, keyword: "additionalProperties", property: key });
      }
      diagnostics.push({ instancePath: child, keyword: "type" });
      stack.push([(value as Record<string, unknown>)[key], child, depth + 1]);
    }
  }
  return diagnostics;
}
const apply = (payload: unknown, ...rules: [TestRule, ...TestRule[]]) =>
  applyRules(rulesOf(...rules), payload, "apply", everywhere(payload, rules));
/** An outcome in short: the reason of what did not run, or the status and its count. */
const verdict = (outcome: ReturnType<typeof apply>["outcomes"][number]) =>
  "reason" in outcome ? outcome.reason : `${outcome.status} ${outcome.matches}`;
const json = (text: string): unknown => JSON.parse(text);

describe("compileRules", () => {
  const profile = defineCompatibilityProfile({
    id: "p",
    appliesTo: { versions: ["2.0.1", "2.1"] },
    rules: [
      removeNull("request", "/a"),
      { ...removeNull("response", "/a"), direction: "incoming-response" },
      {
        id: "frame",
        action: "Reset",
        direction: "incoming-response",
        behavior: "accept-long-error-description",
        reason: "test",
      },
    ],
  });

  it("gives the payload rules of one action and direction only", () => {
    const select = compileRules(profile, "2.1");
    expect(select("Reset", "incoming-request").map(({ id }) => id)).toEqual(["request"]);
    expect(select("Reset", "incoming-response").map(({ id }) => id)).toEqual(["response"]);
    expect(select("GetReport", "incoming-request")).toEqual([]);
    expect(select("toString", "incoming-request")).toEqual([]);
  });

  it("refuses a version the profile does not list", () => {
    expect(() => compileRules(profile, "1.6")).toThrow(
      new TypeError('Compatibility profile "p" does not apply to OCPP 1.6'),
    );
  });

  it("checks a profile that defineCompatibilityProfile did not make", () => {
    const forged = { ...profile, rules: [{ ...removeNull("a", "/a"), path: "$.a" }] };
    expect(() => compileRules(forged as never, "2.1")).toThrow("path must be");
  });

  it("does not follow later changes to the profile it was given", () => {
    const mutable = { ...profile, rules: [removeNull("a", "/a")] as TestRule[] };
    const select = compileRules(mutable as never, "2.1");
    mutable.rules.push(removeNull("b", "/b"));
    expect(select("Reset", "incoming-request")).toHaveLength(1);
  });
});

describe("applyRules", () => {
  it("removes a null property and keeps the input as it was", () => {
    const payload = deepFreeze({ type: "Immediate", a: null, kept: { deep: 1 } });
    const result = apply(payload, removeNull("r", "/a"));
    expect(result).toEqual({
      original: { type: "Immediate", a: null, kept: { deep: 1 } },
      normalized: { type: "Immediate", kept: { deep: 1 } },
      outcomes: [{ rule: "r", status: "applied", matches: 1 }],
    });
    expect(result.original).toBe(payload);
  });

  it.each([
    ["absent", {}],
    ["not null", { a: 0 }],
    ["inherited", Object.create({ a: null })],
    ["in a list", [{ a: null }]],
    ["under an inherited one", Object.create({ b: { a: null } })],
  ])("skips a property that is %s, and gives the same reference", (_label, payload) => {
    const result = apply(payload, removeNull("r", "/a"), removeNull("s", "/b/a"));
    expect(result.normalized).toBe(payload);
    expect(result.outcomes).toEqual([
      { rule: "r", status: "skipped", reason: "no-match" },
      { rule: "s", status: "skipped", reason: "no-match" },
    ]);
  });

  it.each([null, undefined, 1, "text", true, []])("skips the payload %j", (payload) => {
    const result = apply(payload, removeNull("r", "/a"), rename("s", "/b/*/c", "d"));
    expect(result.normalized).toBe(payload);
    expect(result.outcomes.map(({ status }) => status)).toEqual(["skipped", "skipped"]);
  });

  describe("only where a diagnostic finds the payload wrong", () => {
    type Found = [instancePath: string, keyword: string, property?: string];
    const run = (payload: object, rule: TestRule, ...paths: Found[]) =>
      applyRules(
        rulesOf(rule),
        payload,
        "apply",
        paths.map(([instancePath, keyword, property]) => ({
          instancePath,
          keyword,
          ...(property !== undefined && { property }),
        })),
      ).outcomes.map(verdict);

    it.each<[string, TestRule, Found[], string]>([
      ["at the property", removeNull("r", "/a"), [["/a", "type"]], "applied 1"],
      ["at another one", removeNull("r", "/a"), [["/b", "type"]], "no-match"],
      ["at one that starts like it", removeNull("r", "/a"), [["/ab", "type"]], "no-match"],
      ["at its object", removeNull("r", "/a"), [["", "additionalProperties"]], "no-match"],
      ["under the property, for a rename", rename("r", "/a", "c"), [["/a/b", "type"]], "applied 1"],
      [
        "of a property too many",
        rename("r", "/a", "c"),
        [["", "additionalProperties", "a"]],
        "applied 1",
      ],
      ["of a missing property", rename("r", "/a", "c"), [["", "required", "c"]], "applied 1"],
      [
        "of another property too many",
        rename("r", "/a", "c"),
        [["", "additionalProperties", "b"]],
        "no-match",
      ],
      ["of another missing property", rename("r", "/a", "c"), [["", "required", "d"]], "no-match"],
      [
        "of an unnamed property at the object",
        rename("r", "/a", "c"),
        [["", "additionalProperties"]],
        "no-match",
      ],
      ["of another kind at the object", rename("r", "/a", "c"), [["", "type"]], "no-match"],
      ["at another object", rename("r", "/l/*/a", "c"), [["/l/1", "required", "c"]], "applied 1"],
      ["at an escaped name", removeNull("r", "/a~1b"), [["/a~1b", "type"]], "applied 1"],
    ])("%s", (_label, rule, paths, expected) => {
      const payload = { a: null, "a/b": null, l: [{ a: 1 }, { a: 2 }] };
      expect(run(payload, rule, ...paths)).toEqual([expected]);
    });
  });

  it("gives the same reference when there is no rule", () => {
    const payload = { a: null };
    const { normalized, outcomes } = applyRules([], payload, "apply", everywhere(payload));
    expect(normalized).toBe(payload);
    expect(outcomes).toEqual([]);
  });

  it("renames in every item and shares what it does not touch", () => {
    const untouched = { value: [2] };
    const payload = deepFreeze({ values: [{ values: [1], at: "t" }, untouched, "x"], other: {} });
    const { normalized, outcomes } = apply(payload, rename("r", "/values/*/values", "value"));
    expect(normalized).toEqual({
      values: [{ value: [1], at: "t" }, { value: [2] }, "x"],
      other: {},
    });
    expect((normalized as typeof payload).values[1]).toBe(untouched);
    expect((normalized as typeof payload).other).toBe(payload.other);
    expect(outcomes).toEqual([{ rule: "r", status: "applied", matches: 1 }]);
  });

  it("changes several items of one list, and several lists", () => {
    const payload = { a: [{ b: [{ c: null }, { c: null }] }, { b: [{ c: null, d: 1 }] }] };
    const { normalized, outcomes } = apply(payload, removeNull("r", "/a/*/b/*/c"));
    expect(normalized).toEqual({ a: [{ b: [{}, {}] }, { b: [{ d: 1 }] }] });
    expect(outcomes).toEqual([{ rule: "r", status: "applied", matches: 3 }]);
  });

  it("follows items only in lists, and names only in objects", () => {
    const payload = { a: { "0": { b: null } }, c: [{ b: null }] };
    const result = apply(payload, removeNull("r", "/a/*/b"), removeNull("s", "/c/b"));
    expect(result.normalized).toBe(payload);
  });

  it("does not rename the length of a list", () => {
    const payload = { l: [1] };
    const { normalized, outcomes } = apply(payload, rename("r", "/l/length", "x"));
    expect(normalized).toBe(payload);
    expect(outcomes).toEqual([{ rule: "r", status: "skipped", reason: "no-match" }]);
  });

  it("reads escaped names", () => {
    const payload = { "a/b": { "c~d": null, "~1": null } };
    const { normalized } = apply(
      payload,
      removeNull("r", "/a~1b/c~0d"),
      removeNull("s", "/a~1b/~01"),
    );
    expect(normalized).toEqual({ "a/b": {} });
  });

  it("applies the rules in the order of the profile, each on what the last one left", () => {
    const first = rename("outer", "/old", "new");
    const second = removeNull("inner", "/new/x");
    const payload = { old: { x: null } };
    const diagnostics = [...everywhere(payload), { instancePath: "/new/x", keyword: "type" }];
    expect(applyRules(rulesOf(first, second), payload, "apply", diagnostics)).toMatchObject({
      normalized: { new: {} },
      outcomes: [
        { rule: "outer", status: "applied" },
        { rule: "inner", status: "applied" },
      ],
    });
    // The diagnostics name the payload as received, and none is at /new/x.
    expect(apply(payload, first, second)).toMatchObject({
      normalized: { new: { x: null } },
      outcomes: [
        { rule: "outer", status: "applied" },
        { rule: "inner", status: "skipped" },
      ],
    });
    expect(apply({ old: { x: null } }, second, first)).toMatchObject({
      normalized: { new: { x: null } },
      outcomes: [
        { rule: "inner", status: "skipped" },
        { rule: "outer", status: "applied" },
      ],
    });
  });

  it("rejects a rename onto a property that exists, in all the items", () => {
    const payload = { list: [{ a: 1 }, { a: 1, b: null }] };
    const result = apply(payload, rename("r", "/list/*/a", "b"), removeNull("s", "/x"));
    expect(result.normalized).toBe(payload);
    expect(result.outcomes).toEqual([
      { rule: "r", status: "rejected", reason: "target-exists" },
      { rule: "s", status: "skipped", reason: "no-match" },
    ]);
  });

  it.each([
    ["a key at its root", { signature: "s" }],
    ["a key deep in it", { x: { y: [{ z: { signedBlob: "s" } }] } }],
    ["a key in another case", { SigningKey: "k" }],
    ["a key in an item of a list", [{ priceScheduleSignature: "s" }]],
  ])("rejects a rename that would move signed-looking data: %s", (_, moved) => {
    const payload = { list: [{ a: 1 }, { a: moved }] };
    for (const mode of ["apply", "audit"] as const) {
      const rules = rulesOf(rename("r", "/list/*/a", "b"), removeNull("s", "/x"));
      const result = applyRules(rules, payload, mode, everywhere(payload));
      expect(result.normalized).toBe(payload);
      expect(result.outcomes).toEqual([
        { rule: "r", status: "rejected", reason: "signed-data" },
        { rule: "s", status: "skipped", reason: "no-match" },
      ]);
    }
  });

  it("rejects for signed-looking data before an existing target", () => {
    const payload = { a: { signature: "s" }, b: 1 };
    expect(apply(payload, rename("r", "/a", "b")).outcomes).toEqual([
      { rule: "r", status: "rejected", reason: "signed-data" },
    ]);
  });

  it("moves values whose names only resemble signed data, or that hold the words as values", () => {
    const moved = { signal: 1, tariffAssignments: [], note: "signed by the vendor", "": null };
    const { normalized, outcomes } = apply({ a: moved }, rename("r", "/a", "b"));
    expect(outcomes.map(verdict)).toEqual(["applied 1"]);
    expect(normalized).toEqual({ b: moved });
  });

  it("walks a deep moved value without recursion, and lets the next rules run", () => {
    let deep: unknown = { signature: "s" };
    for (let depth = 0; depth < 100_000; depth += 1) deep = [deep];
    const payload = { a: deep, c: null };
    const rules = rulesOf(rename("r", "/a", "b"), removeNull("s", "/c"));
    const { outcomes } = applyRules(rules, payload, "apply", [
      { instancePath: "", keyword: "additionalProperties", property: "a" },
      { instancePath: "/c", keyword: "type" },
    ]);
    expect(outcomes.map(verdict)).toEqual(["signed-data", "applied 1"]);
  });

  it("does not reject a rename for a property that has nothing to rename beside it", () => {
    const payload = { list: [{ b: 1 }, { a: 2 }] };
    const { normalized } = apply(payload, rename("r", "/list/*/a", "b"));
    expect(normalized).toEqual({ list: [{ b: 1 }, { b: 2 }] });
  });

  it("gives no-match to a rule and its duplicate when the property is absent", () => {
    const payload = {};
    const result = apply(payload, removeNull("r", "/a"), removeNull("s", "/a"));
    expect(result.normalized).toBe(payload);
    expect(result.outcomes.map(verdict)).toEqual(["no-match", "no-match"]);
  });

  const removeA = removeNull("removeA", "/a");
  const removeB = removeNull("removeB", "/b");
  const removeInner = removeNull("removeInner", "/p/x");
  const removeItem = removeNull("removeItem", "/l/*/a");
  const aToB = rename("aToB", "/a", "b");
  const aToC = rename("aToC", "/a", "c");
  const bToA = rename("bToA", "/b", "a");
  const bToC = rename("bToC", "/b", "c");
  const bToAItem = rename("bToAItem", "/l/*/b", "a");
  const pToQ = rename("pToQ", "/p", "q");
  const pToA = rename("pToA", "/p", "a");
  const innerToA = rename("innerToA", "/p/x", "a");

  // Each pair in the order of the profile, then in the other one.
  it.each<[string, object, TestRule, TestRule, object, string[]]>([
    ["remove null, rename", { a: null }, removeA, aToB, {}, ["applied 1", "no-match"]],
    ["rename, remove null", { a: null }, aToB, removeA, { b: null }, ["applied 1", "no-match"]],
    ["remove null, rename a value", { a: 1 }, removeA, aToB, { b: 1 }, ["no-match", "applied 1"]],
    ["rename a value, remove null", { a: 1 }, aToB, removeA, { b: 1 }, ["applied 1", "no-match"]],
    ["a then b to c, a present", { a: 1 }, aToC, bToC, { c: 1 }, ["applied 1", "no-match"]],
    ["b then a to c, a present", { a: 1 }, bToC, aToC, { c: 1 }, ["no-match", "applied 1"]],
    [
      "a then b to c, both present",
      { a: 1, b: 2 },
      aToC,
      bToC,
      { b: 2, c: 1 },
      ["applied 1", "target-exists"],
    ],
    [
      "b then a to c, both present",
      { a: 1, b: 2 },
      bToC,
      aToC,
      { a: 1, c: 2 },
      ["applied 1", "target-exists"],
    ],
    ["chain a to b to c", { a: 1 }, aToB, bToC, { c: 1 }, ["applied 1", "applied 1"]],
    ["chain, the last link first", { a: 1 }, bToC, aToB, { b: 1 }, ["no-match", "applied 1"]],
    ["chain, b taken", { a: 1, b: 2 }, aToB, bToC, { a: 1, c: 2 }, ["target-exists", "applied 1"]],
    [
      "chain, b freed first",
      { a: 1, b: 2 },
      bToC,
      aToB,
      { b: 1, c: 2 },
      ["applied 1", "applied 1"],
    ],
    ["there and back", { a: 1 }, aToB, bToA, { a: 1 }, ["applied 1", "applied 1"]],
    ["back and there", { a: 1 }, bToA, aToB, { b: 1 }, ["no-match", "applied 1"]],
    [
      "swap, both present",
      { a: 1, b: 2 },
      aToB,
      bToA,
      { a: 1, b: 2 },
      ["target-exists", "target-exists"],
    ],
    [
      "swap the other way",
      { a: 1, b: 2 },
      bToA,
      aToB,
      { a: 1, b: 2 },
      ["target-exists", "target-exists"],
    ],
    [
      "remove null, rename onto the free name",
      { a: 1, b: null },
      removeB,
      aToB,
      { b: 1 },
      ["applied 1", "applied 1"],
    ],
    [
      "rename onto a null, remove it",
      { a: 1, b: null },
      aToB,
      removeB,
      { a: 1 },
      ["target-exists", "applied 1"],
    ],
    [
      "in items, remove null, rename onto the free name",
      { l: [{ a: null, b: 1 }, { b: 2 }] },
      removeItem,
      bToAItem,
      { l: [{ a: 1 }, { a: 2 }] },
      ["applied 1", "applied 2"],
    ],
    [
      "in items, rename onto a null, remove it",
      { l: [{ a: null, b: 1 }, { b: 2 }] },
      bToAItem,
      removeItem,
      { l: [{ b: 1 }, { b: 2 }] },
      ["target-exists", "applied 1"],
    ],
    [
      "rename the parent, change the child",
      { p: { x: null } },
      pToQ,
      removeInner,
      { q: { x: null } },
      ["applied 1", "no-match"],
    ],
    [
      "change the child, rename the parent",
      { p: { x: null } },
      removeInner,
      pToQ,
      { q: {} },
      ["applied 1", "applied 1"],
    ],
    [
      "rename the parent, rename the child",
      { p: { x: 1 } },
      pToA,
      innerToA,
      { a: { x: 1 } },
      ["applied 1", "no-match"],
    ],
    [
      "rename the child, rename the parent",
      { p: { x: 1 } },
      innerToA,
      pToA,
      { a: { a: 1 } },
      ["applied 1", "applied 1"],
    ],
  ])("runs in order two rules that meet: %s", (_label, input, first, second, output, verdicts) => {
    const payload = deepFreeze(input);
    const applied = apply(payload, first, second);
    expect(applied.normalized).toEqual(output);
    expect(applied.outcomes.map(verdict)).toEqual(verdicts);
    expect(applied.outcomes.map(({ rule }) => rule)).toEqual([first.id, second.id]);

    const audit = applyRules(
      rulesOf(first, second),
      payload,
      "audit",
      everywhere(payload, [first, second]),
    );
    expect(audit.normalized).toEqual(output);
    expect(audit.outcomes.map(verdict)).toEqual(
      verdicts.map((text) => text.replace("applied", "would-apply")),
    );
  });

  it("chains a rename onto the name that strict finds missing", () => {
    const { normalized, outcomes } = applyRules(rulesOf(aToB, bToC), { a: 1 }, "apply", [
      { instancePath: "", keyword: "additionalProperties", property: "a" },
      { instancePath: "", keyword: "required", property: "c" },
    ]);
    expect(normalized).toEqual({ c: 1 });
    expect(outcomes.map(verdict)).toEqual(["applied 1", "applied 1"]);
  });

  it("puts a renamed property last in its object", () => {
    const { normalized } = apply(json('{"a":1,"b":2,"c":3}'), rename("r", "/a", "z"));
    expect(JSON.stringify(normalized)).toBe('{"b":2,"c":3,"z":1}');
  });

  it("shares with the original what no rule changed, so a later change reaches both", () => {
    const payload = { a: null, kept: { deep: 1 } };
    const { original, normalized } = apply(payload, removeNull("r", "/a"));
    (normalized as typeof payload).kept.deep = 2;
    expect(original).toEqual({ a: null, kept: { deep: 2 } });
  });

  it("does not take two objects of one name for one path", () => {
    const { normalized } = apply(
      { x: { a: null }, y: { a: null }, "x/a": null },
      removeNull("r", "/x/a"),
      removeNull("s", "/y/a"),
      removeNull("t", "/x~1a"),
    );
    expect(normalized).toEqual({ x: {}, y: {} });
  });

  it("records in audit what apply would do, on a copy as it does", () => {
    const rules = rulesOf(
      removeNull("inner", "/old/x"),
      rename("outer", "/old", "new"),
      rename("taken", "/p", "q"),
      removeNull("absent", "/z"),
    );
    const payload = deepFreeze({ old: { x: null }, p: 1, q: 2 });
    const audit = applyRules(rules, payload, "audit", everywhere(payload));
    const applied = applyRules(rules, payload, "apply", everywhere(payload));
    expect(audit.original).toBe(payload);
    expect(audit.normalized).toEqual({ new: {}, p: 1, q: 2 });
    expect(applied.normalized).toEqual(audit.normalized);
    expect(applied.outcomes.map(({ status }) => status)).toEqual([
      "applied",
      "applied",
      "rejected",
      "skipped",
    ]);
    expect(audit.outcomes).toEqual(
      applied.outcomes.map((outcome) =>
        outcome.status === "applied" ? { ...outcome, status: "would-apply" } : outcome,
      ),
    );
  });
});

describe("applyRules and the 256 objects that the rules of a message may change", () => {
  /** A list of `count` items whose `a` is null, and `b` too from `from` on. */
  const nulls = (count: number, from = count) =>
    deepFreeze({
      list: Array.from({ length: count }, (_, index) => (index < from ? { a: null } : { b: null })),
    });
  const diagnostics = (payload: ReturnType<typeof nulls>) =>
    payload.list.flatMap((item, index) =>
      Object.keys(item).map((key) => ({ instancePath: `/list/${index}/${key}`, keyword: "type" })),
    );
  const run = (payload: ReturnType<typeof nulls>, mode: "apply" | "audit" = "apply") =>
    applyRules(
      rulesOf(removeNull("a", "/list/*/a"), removeNull("b", "/list/*/b")),
      payload,
      mode,
      diagnostics(payload),
    );

  it.each(["apply", "audit"] as const)("changes 256 in %s", (mode) => {
    const payload = nulls(256, 128);
    const { normalized, outcomes, tooManyMatches } = run(payload, mode);
    const status = mode === "apply" ? "applied" : "would-apply";
    expect(outcomes).toEqual([
      { rule: "a", status, matches: 128 },
      { rule: "b", status, matches: 128 },
    ]);
    expect(normalized).toEqual({ list: Array.from({ length: 256 }, () => ({})) });
    expect(tooManyMatches).toBeUndefined();
  });

  it.each([
    ["one rule", 257, 257],
    ["two rules", 257, 128],
  ])("changes none of 257, by %s, in apply and audit", (_label, count, from) => {
    const payload = nulls(count, from);
    for (const mode of ["apply", "audit"] as const) {
      expect(run(payload, mode)).toEqual({
        original: payload,
        normalized: payload,
        outcomes: [],
        tooManyMatches: true,
      });
    }
  });

  it("counts no object that a rejected rename leaves", () => {
    const payload = deepFreeze({ list: Array.from({ length: 300 }, () => ({ a: 1, b: 2 })) });
    const rules = rulesOf(rename("taken", "/list/*/a", "b"), removeNull("x", "/x"));
    const { outcomes } = applyRules(rules, { ...payload, x: null }, "apply", [
      ...payload.list.map((_, index) => ({ instancePath: `/list/${index}/a`, keyword: "type" })),
      { instancePath: "/x", keyword: "type" },
    ]);
    expect(outcomes).toEqual([
      { rule: "taken", status: "rejected", reason: "target-exists" },
      { rule: "x", status: "applied", matches: 1 },
    ]);
  });
});

describe("applyRules on hostile input", () => {
  it("keeps an own __proto__ a plain property", () => {
    const payload = json('{"__proto__":{"polluted":true},"a":null,"l":[{"__proto__":1,"a":2}]}');
    const { normalized } = apply(payload, removeNull("r", "/a"), rename("s", "/l/*/a", "b"));
    expect(JSON.stringify(normalized)).toBe(
      '{"__proto__":{"polluted":true},"l":[{"__proto__":1,"b":2}]}',
    );
    expect(Object.getPrototypeOf(normalized)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("renames from and to the names of Object.prototype", () => {
    const { normalized } = apply(
      json('{"constructor":1}'),
      rename("r", "/constructor", "toString"),
    );
    expect(JSON.stringify(normalized)).toBe('{"toString":1}');
  });

  it("does not walk the depth of the input", () => {
    let deep: unknown = null;
    for (let level = 0; level < 200_000; level += 1) deep = { a: [deep] };
    const payload = { deep, x: null };
    const { normalized } = apply(payload, removeNull("r", "/x"), removeNull("s", "/deep/a/*/b"));
    expect((normalized as typeof payload).deep).toBe(deep);
    expect(Object.keys(normalized as object)).toEqual(["deep"]);
  });

  it("takes lists longer than an argument list, each item once", () => {
    const list = Array.from({ length: 300_000 }, () => ({ a: null }));
    // The diagnostics of the last items only, as many as the rules may change.
    const diagnostics = list.slice(-256).map((_, index) => ({
      instancePath: `/list/${300_000 - 256 + index}/a`,
      keyword: "type",
    }));
    const rules = rulesOf(removeNull("r", "/list/*/a"));
    const { normalized, outcomes } = applyRules(rules, { list }, "apply", diagnostics);
    expect(outcomes).toEqual([{ rule: "r", status: "applied", matches: 256 }]);
    const items = (normalized as { list: object[] }).list;
    expect(items).toHaveLength(300_000);
    expect([items[299_743], items[299_744], items[299_999]]).toEqual([{ a: null }, {}, {}]);
    expect(list[299_999]).toEqual({ a: null });
  });
});
