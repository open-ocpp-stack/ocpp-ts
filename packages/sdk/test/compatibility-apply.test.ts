import { describe, expect, it } from "vite-plus/test";
import { applyRules, compileRules } from "../src/compatibility/apply.js";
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
const apply = (payload: unknown, ...rules: [TestRule, ...TestRule[]]) =>
  applyRules(rulesOf(...rules), payload, "apply");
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

  it("gives the same reference when there is no rule", () => {
    const payload = { a: null };
    const { normalized, outcomes } = applyRules([], payload, "apply");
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
    expect(apply({ old: { x: null } }, first, second)).toMatchObject({
      normalized: { new: {} },
      outcomes: [
        { rule: "outer", status: "applied" },
        { rule: "inner", status: "applied" },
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

  it("does not reject a rename for a property that has nothing to rename beside it", () => {
    const payload = { list: [{ b: 1 }, { a: 2 }] };
    const { normalized } = apply(payload, rename("r", "/list/*/a", "b"));
    expect(normalized).toEqual({ list: [{ b: 1 }, { b: 2 }] });
  });

  it.each<[string, TestRule, TestRule]>([
    ["read one path", removeNull("r", "/a"), rename("s", "/a", "b")],
    ["rename to one name", rename("r", "/a", "c"), rename("s", "/b", "c")],
    ["rename one after the other", rename("r", "/a", "b"), rename("s", "/b", "c")],
    ["swap two names", rename("r", "/a", "b"), rename("s", "/b", "a")],
    ["rename onto a removed one", removeNull("r", "/b"), rename("s", "/a", "b")],
    ["share an item path", removeNull("r", "/l/*/a"), rename("s", "/l/*/b", "a")],
  ])("rejects both of two rules that %s", (_label, left, right) => {
    const payload = { a: null, l: [{ a: null }], kept: null };
    for (const pair of [
      [left, right],
      [right, left],
    ] as const) {
      const { normalized, outcomes } = apply(payload, ...pair, removeNull("other", "/kept"));
      expect(normalized).toEqual({ a: null, l: [{ a: null }] });
      expect(outcomes).toEqual([
        { rule: pair[0].id, status: "rejected", reason: "conflicting-rules" },
        { rule: pair[1].id, status: "rejected", reason: "conflicting-rules" },
        { rule: "other", status: "applied", matches: 1 },
      ]);
    }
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

  it("records in audit what apply would do, and gives the input back", () => {
    const rules = rulesOf(
      rename("outer", "/old", "new"),
      removeNull("inner", "/new/x"),
      rename("taken", "/p", "q"),
      removeNull("absent", "/z"),
    );
    const payload = deepFreeze({ old: { x: null }, p: 1, q: 2 });
    const audit = applyRules(rules, payload, "audit");
    const applied = applyRules(rules, payload, "apply");
    expect(audit.original).toBe(payload);
    expect(audit.normalized).toBe(payload);
    expect(applied.normalized).toEqual({ new: {}, p: 1, q: 2 });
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
    const { normalized, outcomes } = apply({ list }, removeNull("r", "/list/*/a"));
    expect(outcomes).toEqual([{ rule: "r", status: "applied", matches: 300_000 }]);
    expect((normalized as { list: object[] }).list).toHaveLength(300_000);
    expect(list[299_999]).toEqual({ a: null });
  });
});
