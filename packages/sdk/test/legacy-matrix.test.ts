// The tables and the sample of docs/legacy-ocpp-json.md, compared with what the
// schemas, the direction rules, the error codes and the divergence rules say.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { actionCatalog } from "../src/model/index.js";
import type { Result } from "../src/model/index.js";
import { createValidator } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { rpcErrorCodes } from "../src/wire/index.js";
import { constrained, differences, refusals, verdict, witnesses } from "./legacy-matrix.js";
import type { Field, RuleSchema, Schema } from "./legacy-matrix.js";

type Version = "1.2" | "1.5" | "1.6";
type Kind = "request" | "response";
interface AnyValidator {
  safeParse(action: string, kind: Kind, payload: unknown): Result<unknown, unknown>;
}
interface DirectionRule {
  readonly type: string;
  readonly sender: string;
  readonly receiver: string;
  readonly actions: readonly string[];
}

const readText = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const readJson = (path: string): unknown => JSON.parse(readText(path));

const versions = ["1.2", "1.5", "1.6"] as const;
const kinds = ["request", "response"] as const;
/** The inclusions the document has a verdict on. */
const pairs = [
  ["1.2", "1.6"],
  ["1.5", "1.6"],
  ["1.2", "1.5"],
] as const;

const { rules } = readJson("normative/legacy-divergences.json") as {
  readonly rules: readonly {
    readonly version: Version;
    readonly action: string;
    readonly kind: Kind;
    readonly schema: RuleSchema;
  }[];
};
const sets = { "1.2": v12, "1.5": v15, "1.6": v16 } as unknown as Readonly<
  Record<Version, Readonly<Record<Kind, Readonly<Record<string, Schema>>>>>
>;
const block = { specificationDivergences: "block" } as const;
const validators: Readonly<Record<Version, AnyValidator>> = {
  "1.2": createValidator({ version: "1.2", schemas: v12, ...block }),
  "1.5": createValidator({ version: "1.5", schemas: v15, ...block }),
  "1.6": createValidator({ version: "1.6", schemas: v16 }),
};
const catalog: Readonly<
  Record<
    Version,
    Readonly<
      Record<
        string,
        { readonly CALL: readonly { readonly sender: string; readonly receiver: string }[] }
      >
    >
  >
> = actionCatalog;
const legacyActions = Object.keys({ ...catalog["1.2"], ...catalog["1.5"] }).sort();

/** The payload of a message, with the rules of its version at "block". */
function field(version: Version, action: string, kind: Kind): Field | undefined {
  const plain = sets[version][kind][action];
  if (plain === undefined) return undefined;
  const effective = rules
    .filter((rule) => rule.version === version && rule.action === action && rule.kind === kind)
    .reduce((schema, rule) => constrained(schema, rule.schema), plain);
  return { plain, effective };
}

describe("comparison of two schemas", () => {
  const string: Schema = { type: "string" };
  const list: Schema = { type: "array", items: string };
  const object = (properties: Record<string, Schema>, ...required: string[]): Schema => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  });

  it.each<[string, Schema, Schema]>([
    ["equal strings", string, string],
    ["a shorter string", { ...string, maxLength: 19 }, { ...string, maxLength: 20 }],
    ["no length in the wide one", { ...string, maxLength: 20 }, string],
    ["fewer members", { ...string, enum: ["A"] }, { ...string, enum: ["B", "A"] }],
    ["members within a length", { ...string, enum: ["A", "AB"] }, { ...string, maxLength: 2 }],
    ["a format against none", { ...string, format: "uri" }, string],
    ["integer in number", { type: "integer" }, { type: "number" }],
    ["a higher minimum", { type: "integer", minimum: 1 }, { type: "integer", minimum: 0 }],
    ["a lower maximum", { type: "integer", maximum: 1 }, { type: "integer", maximum: 2 }],
    ["more items required", { ...list, minItems: 1 }, list],
    ["fewer items allowed", { ...list, maxItems: 1 }, { ...list, maxItems: 2 }],
    ["fewer properties", object({ a: string }), object({ a: string, b: string })],
    ["required against optional", object({ a: string }, "a"), object({ a: string })],
    [
      "additionalProperties on a string",
      { ...string, additionalProperties: false } as Schema,
      string,
    ],
  ])("accepts %s", (_, narrow, wide) => {
    expect(refusals(narrow, wide)).toEqual([]);
  });

  it.each<[string, Schema, Schema, string]>([
    ["another type", string, { type: "integer" }, " type"],
    ["number in integer", { type: "number" }, { type: "integer" }, " type"],
    ["a format the narrow one lacks", string, { ...string, format: "uri" }, " format"],
    ["another member", { ...string, enum: ["A", "B"] }, { ...string, enum: ["A"] }, " enum"],
    ["members against any string", string, { ...string, enum: ["A"] }, " enum"],
    ["a longer string", { ...string, maxLength: 21 }, { ...string, maxLength: 20 }, " maxLength"],
    ["no length", string, { ...string, maxLength: 20 }, " maxLength"],
    ["a longer member", { ...string, enum: ["ABC"] }, { ...string, maxLength: 2 }, " maxLength"],
    ["a lower minimum", { type: "integer" }, { type: "integer", minimum: 0 }, " minimum"],
    ["a higher maximum", { type: "integer" }, { type: "integer", maximum: 0 }, " maximum"],
    ["no multipleOf", { type: "number" }, { type: "number", multipleOf: 0.1 }, " multipleOf"],
    ["an empty array", list, { ...list, minItems: 1 }, " minItems"],
    ["a longer array", list, { ...list, maxItems: 1 }, " maxItems"],
    ["an optional property", object({ a: string }), object({ a: string }, "a"), " required"],
    ["an unknown property", object({ a: string }), object({}), "/a additionalProperties"],
    ["a nested property", object({ a: string }), object({ a: list }), "/a type"],
    ["an item", list, { ...list, items: { ...string, maxLength: 1 } }, "/* maxLength"],
  ])("refuses %s", (_, narrow, wide, reason) => {
    expect(refusals(narrow, wide)).toEqual([reason]);
  });

  it("refuses a keyword it does not compare", () => {
    const pattern = { ...string, pattern: "^A" } as Schema;
    expect(() => refusals(string, pattern)).toThrow("unknown keyword pattern");
    expect(() => refusals({ type: "object" }, object({}))).toThrow("additionalProperties");
    expect(() => constrained(string, { pattern: "^A" } as RuleSchema)).toThrow("pattern");
    expect(() => constrained(object({}), { properties: { a: {} } })).toThrow("property a");
  });

  it("gives a verdict", () => {
    const short: Schema = { ...string, maxLength: 1 };
    expect(verdict(string, string)).toBe("same");
    expect(verdict(short, string)).toBe("subset");
    expect(verdict(string, short)).toBe("no");
    expect(verdict(string, undefined)).toBe("absent");
  });

  it("adds a rule to a schema", () => {
    const integer: Schema = { type: "integer" };
    const schema = object({ a: { ...string, maxLength: 5 }, b: integer, c: list });
    expect(
      constrained(schema, {
        properties: { a: { maxLength: 9 }, b: { minimum: 1 }, c: { items: { maxLength: 2 } } },
      }),
    ).toEqual(
      object({
        a: { ...string, maxLength: 5 },
        b: { ...integer, minimum: 1 },
        c: { ...list, items: { ...string, maxLength: 2 } },
      }),
    );
    expect(constrained(schema, { properties: { b: {} }, additionalProperties: false })).toEqual(
      object({ b: integer }),
    );
  });

  it("describes the fields that differ, in the versions that have their parent", () => {
    const plain = (schema: Schema): Field => ({ plain: schema, effective: schema });
    const status = (...members: string[]): Schema => ({ ...string, enum: members });
    const short: Schema = { ...string, maxLength: 5 };
    const narrow = object({ a: string, s: status("A", "B"), l: list, e: string }, "a", "e");
    const wide = object({
      a: short,
      s: status("B", "C", "D"),
      n: object({ x: string }),
      e: string,
    });
    const ruled = constrained(narrow, {
      properties: { a: { maxLength: 3 }, s: {}, l: { items: { maxLength: 2 } } },
      additionalProperties: false,
    });
    expect(
      differences([{ plain: narrow, effective: ruled }, undefined, plain(wide), plain(wide)]),
    ).toEqual([
      ["/a", "required string, max 3 (rule)", "—", ...Array(2).fill("optional string, max 5")],
      ["/s", "optional enum + A", "—", ...Array(2).fill("optional enum + C, D")],
      ["/l", "optional array", "—", "absent", "absent"],
      ["/e", "required string, refused (rule)", "—", ...Array(2).fill("optional string")],
      ["/n", "absent", "—", "optional object", "optional object"],
    ]);
  });
});

const doc = readText("docs/legacy-ocpp-json.md");

/** The cells of the Markdown table between the markers of `name`, header included. */
function documentedTable(name: string): string[][] {
  const [, text = ""] =
    new RegExp(`<!-- legacy-matrix:${name} -->([^]*?)<!-- /legacy-matrix:${name} -->`).exec(doc) ??
    [];
  return text
    .split("\n")
    .filter((line) => line.startsWith("|") && !/^[|\s:-]+$/.test(line))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim().replaceAll("`", "")),
    );
}

const directions = (version: Version, action: string): string => {
  const routes = catalog[version][action]?.CALL ?? [];
  if (routes.length === 2) return "both";
  return routes.map(({ sender, receiver }) => `${sender} → ${receiver}`).join() || "absent";
};
const { bindings } = readJson("packages/sdk/provenance/capabilities.json") as {
  readonly bindings: readonly {
    readonly version: string;
    readonly binding: string;
    readonly origins: Readonly<Record<string, readonly string[]>>;
  }[];
};
const origins = bindings.find(
  (entry) => entry.version === "1.6" && entry.binding === "json",
)?.origins;
const originOf = (action: string): string =>
  Object.entries(origins ?? {}).find(([, actions]) => actions.includes(action))?.[0] ?? "—";

const verdictOf = (narrow: Version, wide: Version, action: string, kind: Kind): string => {
  const schema = field(narrow, action, kind)?.effective;
  return schema ? verdict(schema, field(wide, action, kind)?.effective) : "—";
};
const pairNames = pairs.map(([narrow, wide]) => `${narrow} in ${wide}`);
const verdictRows = () =>
  legacyActions.map((action) => [
    action,
    ...pairs.flatMap(([narrow, wide]) =>
      kinds.map((kind) => verdictOf(narrow, wide, action, kind)),
    ),
  ]);

const sampledValue = (version: "1.5" | "1.6", ...path: readonly string[]): Field => {
  const start = sets[version].request["MeterValues"];
  const schema = path.reduce<Schema | undefined>(
    (node, name) => node?.properties?.[name]?.items,
    start,
  );
  if (schema === undefined) throw new Error(`no ${path.join()} in ${version}`);
  return { plain: schema, effective: schema };
};
const ruleKinds = [
  ["length", ({ schema }) => JSON.stringify(schema).includes('"maxLength"')],
  ["lower bound", ({ schema }) => JSON.stringify(schema).includes('"minimum"')],
  ["presence", ({ schema }) => schema.additionalProperties === false],
  ["all", () => true],
] as const satisfies readonly [string, (rule: (typeof rules)[number]) => boolean][];
const count = (matches: (rule: (typeof rules)[number]) => boolean, version: Version): string =>
  String(rules.filter((rule) => rule.version === version && matches(rule)).length);

/** Computes every checked table of the document. */
const tables: Readonly<Record<string, () => readonly (readonly string[])[]>> = {
  actions: () => [
    ["Action", ...versions, "Source of the 1.6 action"],
    ...[...new Set(versions.flatMap((version) => Object.keys(catalog[version])))]
      .sort()
      .map((action) => [
        action,
        ...versions.map((version) => directions(version, action)),
        originOf(action),
      ]),
  ],
  verdicts: () => [
    ["Action", ...pairNames.flatMap((name) => kinds.map((kind) => `${name}, ${kind}`))],
    ...verdictRows(),
  ],
  "verdict-counts": () => [
    ["Verdict", ...pairNames.flatMap((name) => kinds.map((kind) => `${name}, ${kind}`))],
    ...["same", "subset", "no", "absent"].map((name) => [
      name,
      ...[1, 2, 3, 4, 5, 6].map((column) =>
        String(verdictRows().filter((row) => row[column] === name).length),
      ),
    ]),
  ],
  fields: () => [
    ["Action", "Message", "Field", ...versions],
    ...legacyActions.flatMap((action) =>
      kinds.flatMap((kind) =>
        differences(versions.map((version) => field(version, action, kind))).map((row) => [
          action,
          kind,
          ...row,
        ]),
      ),
    ),
  ],
  "sampled-value": () => [
    ["Field", "1.5", "1.6"],
    ...differences([
      sampledValue("1.5", "values", "value"),
      sampledValue("1.6", "meterValue", "sampledValue"),
    ]),
  ],
  "error-codes": () => [
    ["Code", ...versions],
    ...[...new Set(versions.flatMap((version) => rpcErrorCodes[version]))].map((code) => [
      code,
      ...versions.map((version) =>
        (rpcErrorCodes[version] as readonly string[]).includes(code) ? "yes" : "no",
      ),
    ]),
  ],
  rules: () => [
    ["Constraint", "1.2", "1.5"],
    ...ruleKinds.map(([name, matches]) => [name, count(matches, "1.2"), count(matches, "1.5")]),
  ],
};

describe("docs/legacy-ocpp-json.md", () => {
  it.each(Object.keys(tables))("has the computed table %s", (name) => {
    const documented = documentedTable(name);
    expect(documented.length).toBeGreaterThan(1);
    const computed = tables[name]?.();
    expect(computed?.length).toBeGreaterThan(1);
    expect(documented).toEqual(computed);
  });

  it("has no marked table that nothing computes", () => {
    const marked = [...doc.matchAll(/<!-- legacy-matrix:(\S+) -->/g)].map(([, name]) => name);
    expect(marked.sort()).toEqual(Object.keys(tables).sort());
  });

  it("gives the directions of the reviewed direction rules", () => {
    const { bindings: reviewed } = readJson("normative/directions.json") as {
      readonly bindings: readonly {
        readonly version: string;
        readonly binding: string;
        readonly rules: readonly DirectionRule[];
      }[];
    };
    for (const version of versions) {
      const routes = reviewed
        .filter((entry) => entry.version === version && entry.binding === "json")
        .flatMap((entry) => entry.rules)
        .filter(({ type }) => type === "CALL")
        .flatMap(({ sender, receiver, actions }) =>
          actions.map((action) => `${action}: ${sender} → ${receiver}`),
        );
      const cataloged = Object.entries(catalog[version]).flatMap(([action, { CALL }]) =>
        CALL.map(({ sender, receiver }) => `${action}: ${sender} → ${receiver}`),
      );
      expect(routes.length).toBeGreaterThan(0);
      expect(cataloged.sort()).toEqual(routes.sort());
    }
  });
});

describe("verdicts against the validators", () => {
  /** Whether `wide` accepts the payloads at the bounds of `narrow`. */
  const included = (narrow: Version, wide: Version, action: string, kind: Kind): boolean => {
    const schema = field(narrow, action, kind)?.effective;
    const payloads = schema ? witnesses(schema) : [];
    expect(payloads.length).toBeGreaterThan(1);
    const refused = payloads.filter(
      (payload) => !validators[narrow].safeParse(action, kind, payload).ok,
    );
    expect(refused).toEqual([]);
    return payloads.every((payload) => validators[wide].safeParse(action, kind, payload).ok);
  };

  it.each(
    pairs.flatMap(([narrow, wide]) =>
      kinds.flatMap((kind) =>
        Object.keys(catalog[narrow]).map((action) => ({ narrow, wide, action, kind })),
      ),
    ),
  )("$narrow in $wide, $action $kind", ({ narrow, wide, action, kind }) => {
    const observed = !included(narrow, wide, action, kind)
      ? "no"
      : included(wide, narrow, action, kind)
        ? "same"
        : "subset";
    expect(verdictOf(narrow, wide, action, kind)).toBe(observed);
  });
});

describe("sample of docs/legacy-ocpp-json.md", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const { exports } = readJson("packages/sdk/package.json") as {
    readonly exports: Readonly<Record<string, { readonly import: string }>>;
  };
  /** Package entry points to the sources that the fixture imports. */
  const toSources = (code: string): string =>
    code.replace(/"@open-ocpp-stack\/ocpp-ts(\/[^"]*)?"/g, (specifier, path = "") => {
      const entry = exports[`.${path}`];
      if (entry === undefined) throw new Error(`no entry point ${specifier}`);
      return `"${entry.import.replace("./dist/", "../../src/")}"`;
    });

  it("is compiled, and prints what its comments say", async () => {
    const [, sample = ""] = /```ts\n([^]*?)```/.exec(doc) ?? [];
    expect(readText("packages/sdk/test/samples/legacy-ocpp-json.ts")).toBe(toSources(sample));

    const log = vi.spyOn(console, "log").mockReturnValue();
    await import("./samples/legacy-ocpp-json.js");
    const comments = [...sample.matchAll(/\/\/ (.*)\n\s*console\.log/g)].map(([, line]) => line);
    expect(comments.length).toBeGreaterThan(0);
    expect(log.mock.calls.map((fields) => fields.join(" "))).toEqual(comments);
  });
});
