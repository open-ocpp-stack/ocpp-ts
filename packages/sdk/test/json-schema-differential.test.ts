// Differential test of the in-house JSON Schema engine against Ajv standalone
// (ADR 0004, #74): both give the same valid or invalid verdict on every
// instance, except for the disagreements of differential/explained.ts.
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_MAX_DEPTH } from "../src/json-schema/index.js";
import { compileReference, declaredDraft } from "./differential/ajv-reference.js";
import type { Draft } from "./differential/ajv-reference.js";
import { disagreement } from "./differential/compare.js";
import type { Validator } from "./differential/compare.js";
import { EXPLAINED, RECURSIVE, isDecimalMultiple, nested } from "./differential/explained.js";
import { compare, compileEngine, files, readJson, run } from "./differential/harness.js";
import {
  DATE_TIMES,
  NUMBERS,
  URIS,
  inventory,
  mutations,
  validInstance,
} from "./differential/instances.js";
import type { SchemaNode } from "./differential/instances.js";
import { suiteFiles } from "./json-schema-suite-fixtures.js";

const drafts: readonly Draft[] = ["draft-04", "draft-06"];
const sizes = ["minimal", "maximal"] as const;

/** The tenths from 0 to 1000, as JSON text spells them and as `i * 0.1` computes them. */
const TENTHS = Array.from({ length: 10_001 }, (_, index) => index / 10);
const COMPUTED_TENTHS = TENTHS.map((_, index) => index * 0.1);

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/**
 * Vitest timeout of one OCPP schema comparison, in milliseconds. The largest
 * OCPP 2.1 schemas (SetChargingProfileRequest, ReportChargingProfilesRequest)
 * take under 1 s alone but up to 18 s inside a full run at a load average
 * near 40 (#220), well past the default of 5 s. Their cost is the mutations they
 * compare with Ajv, which this file keeps whole. It fails the test and never
 * shortens a run.
 */
const SCHEMA_COMPARISON_TIMEOUT = 60_000;

describe("vendored and derived OCPP schemas", () => {
  const totals = new Map<string, { schemas: number; valid: number; invalid: number }>();
  const explainedIds = new Set<string>();

  for (const { path, version } of files) {
    it(`agrees with Ajv on ${path}`, { timeout: SCHEMA_COMPARISON_TIMEOUT }, () => {
      const schema = readJson(path) as SchemaNode & { readonly $schema?: unknown };
      const draft = declaredDraft(schema);
      const engine = compileEngine(schema, draft);
      const ajv = compileReference(schema, draft);

      for (const size of sizes) {
        const instance = validInstance(schema, size);
        expect(engine(instance), `engine on the ${size} instance`).toEqual([]);
        expect(ajv(instance), `Ajv on the ${size} instance`).toEqual([]);
      }

      const violated = new Set<string>();
      const recording: Validator = (instance) => {
        const found = engine(instance);
        for (const { schemaPath } of found) violated.add(schemaPath);
        return found;
      };
      const result = run(recording, ajv, mutations(schema));
      expect(result.failures.slice(0, 5)).toEqual([]);
      const { pointers, depth } = inventory(schema);
      expect([...pointers].filter((pointer) => !violated.has(pointer))).toEqual([]);
      // The engine's depth bound cannot refuse a message these schemas describe.
      expect(depth).toBeLessThan(DEFAULT_MAX_DEPTH);

      const total = totals.get(version) ?? { schemas: 0, valid: 0, invalid: 0 };
      total.schemas += 1;
      total.valid += result.counts.valid + sizes.length;
      total.invalid += result.counts.invalid;
      totals.set(version, total);
      for (const id of result.explainedIds) explainedIds.add(id);
    });
  }

  it("covers every version with valid and invalid instances", () => {
    expect(files.length).toBeGreaterThan(0);
    expect([...totals.keys()].sort()).toEqual([...new Set(files.map((f) => f.version))].sort());
    // The derived schemas (ADR 0008): a request and a response per action.
    expect(totals.get("1.2")?.schemas).toBe(2 * 18);
    expect(totals.get("1.5")?.schemas).toBe(2 * 24);
    for (const { valid, invalid } of totals.values()) {
      expect(valid).toBeGreaterThan(0);
      expect(invalid).toBeGreaterThan(valid);
    }
  });

  it("meets these explained disagreements only", () => {
    expect([...explainedIds].sort()).toEqual([
      "date-time-fraction-rounding",
      "date-time-out-of-range-time",
      "date-time-short-offset",
      "date-time-whitespace-separator",
      "multiple-of-ajv-absolute-precision",
      "multiple-of-ajv-rounding",
      "multiple-of-engine-overflow",
      "multiple-of-engine-saturation",
      "uri-empty-path",
      "uri-invalid-authority",
      "uri-ipv4-leading-zero",
      "uri-single-slash-ip-literal",
    ]);
  });
});

describe("JSON-Schema-Test-Suite", () => {
  const compared = new Map<Draft, number>();

  for (const { file, draft, groups } of suiteFiles) {
    it(`agrees with Ajv on the supported groups of ${file}`, () => {
      for (const { description, schema, tests } of groups) {
        let engine: Validator;
        try {
          engine = compileEngine(schema as object, draft);
        } catch (error) {
          // Outside the subset: json-schema-suite.test.ts lists and checks these groups.
          expect(error).toBeInstanceOf(TypeError);
          continue;
        }
        const ajv = compileReference(schema as object, draft);
        const instances = tests.map(({ data }) => data);
        expect(run(engine, ajv, instances).failures, description).toEqual([]);
        compared.set(draft, (compared.get(draft) ?? 0) + instances.length);
      }
    });
  }

  it("compares cases of both drafts", () => {
    for (const draft of drafts) expect(compared.get(draft)).toBeGreaterThan(0);
  });
});

describe("recorded reference exchanges", () => {
  // The only payloads of the repository that other implementations produced (docs/interop).
  const record = (name: string) =>
    readJson(`docs/interop/evidence/${name}.json`) as {
      readonly operation: string;
      readonly request: unknown;
      readonly response: unknown;
    };

  it.each(["boot-notification", "reset"])("agrees with Ajv on %s", (name) => {
    const { operation, request, response } = record(name);
    for (const [file, payload] of [
      [operation, request],
      [`${operation}Response`, response],
    ] as const) {
      const schema = readJson(`packages/sdk/schemas/v16/${file}.json`) as object;
      expect(compare(schema, declaredDraft(schema), [payload]).verdicts).toEqual([
        "engine true, ajv true",
      ]);
    }
  });
});

/** Verdicts of the targeted cases, in order, to compare the drafts with each other. */
const targetedVerdicts = new Map<Draft, string[]>(drafts.map((draft) => [draft, []]));

describe.each(drafts)("targeted %s cases", (draft) => {
  const agrees = (schema: object, instances: readonly unknown[]) => {
    const { counts, failures, verdicts } = compare(schema, draft, instances);
    targetedVerdicts.get(draft)?.push(...verdicts);
    expect(failures).toEqual([]);
    // A case where every instance has the same verdict shows nothing.
    expect(counts.valid).toBeGreaterThan(0);
    expect(counts.invalid).toBeGreaterThan(0);
  };

  it("agrees on date-time", () => {
    agrees({ type: "string", format: "date-time" }, DATE_TIMES);
  });

  it("agrees on calendar days", () => {
    const days: string[] = [];
    for (const year of [0, 1900, 2000, 2024, 2026, 9999]) {
      for (let month = 0; month <= 13; month += 1) {
        for (let day = 0; day <= 32; day += 1) {
          days.push(`${pad(year, 4)}-${pad(month)}-${pad(day)}T00:00:00Z`);
        }
      }
    }
    agrees({ type: "string", format: "date-time" }, days);
  });

  it("agrees on leap seconds under every offset", () => {
    const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
    const times: string[] = [];
    for (let offset = -1439; offset <= 1439; offset += 1) {
      // 23:58, 23:59 and 00:00 UTC, as local times of this offset.
      for (const utc of [1438, 1439, 1440]) {
        const local = clock((((utc + offset) % 1440) + 1440) % 1440);
        const zone = (offset < 0 ? "-" : "+") + clock(Math.abs(offset));
        for (const second of ["59", "60", "60.5", "61"]) {
          times.push(`2026-12-31T${local}:${second}${zone}`);
        }
      }
    }
    agrees({ type: "string", format: "date-time" }, times);
  });

  it("agrees on uri", () => {
    agrees({ type: "string", format: "uri" }, URIS);
  });

  it("agrees on every ASCII character in every URI component", () => {
    const characters = [
      ...Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)),
      "\u00E9",
      "%41",
      "%4g",
    ];
    const components: readonly ((character: string) => string)[] = [
      (c) => `${c}b:c`,
      (c) => `a${c}:c`,
      (c) => `a:${c}`,
      (c) => `a:/${c}`,
      (c) => `a:/x${c}y`,
      (c) => `a:x${c}y`,
      (c) => `a://x${c}y`,
      (c) => `a://x${c}y/z`,
      (c) => `a://u${c}v@h`,
      (c) => `a://h:${c}`,
      (c) => `a://h:8${c}0/`,
      (c) => `a://[v${c}.x]`,
      (c) => `a://[v1.${c}]`,
      (c) => `a://[${c}::1]`,
      (c) => `a://[::1]${c}`,
      (c) => `a://h/x${c}y`,
      (c) => `a://h?x${c}y`,
      (c) => `a://h#x${c}y`,
    ];
    agrees(
      { type: "string", format: "uri" },
      components.flatMap((component) => characters.map(component)),
    );
  });

  it("agrees on maxLength in code points", () => {
    agrees({ type: "string", maxLength: 3 }, [
      "abc",
      "abcd",
      "\u{1F50C}\u{1F50C}\u{1F50C}",
      "\u{1F50C}\u{1F50C}\u{1F50C}\u{1F50C}",
      "\uD83D\uD83D\uD83D",
      "\uD83D\uD83D\uD83D\uD83D",
      "\uDD0C\u{1F50C}a",
      "\uDD0C\uD83Daa",
      "e\u0301e",
      "e\u0301e\u0301",
      "\u{1F468}\u200D\u{1F469}",
    ]);
  });

  it.each([0.1, 0.01, 0.0001, 1.5, 2, 1e-7])("agrees on multipleOf %d", (multipleOf) => {
    agrees({ type: "number", multipleOf }, [...NUMBERS, ...TENTHS, ...COMPUTED_TENTHS]);
  });

  it.each([10, 5])("agrees on multipleOf %d of integers beyond 2^53", (multipleOf) => {
    agrees({ type: "number", multipleOf }, [1e22, 1e23, -1e23, 2 ** 60, 2 ** 53, 20, 7]);
  });

  it("agrees on integers, including those only the JSON number grammar distinguishes", () => {
    agrees({ type: "integer" }, [0, -0, 1.0, 1.5, 1e21, 2 ** 53, 5e-324, "1", null, true, [1]]);
  });

  it("agrees on inherited and special property names", () => {
    const parse = (text: string): unknown => JSON.parse(text);
    agrees(
      {
        type: "object",
        properties: { valueOf: { type: "string" } },
        additionalProperties: false,
      },
      [{}, { valueOf: "x" }, { valueOf: 1 }, { toString: 1 }, parse('{"__proto__":1}')],
    );
    agrees({ type: "object", required: ["toString", "__proto__"] }, [
      {},
      parse('{"toString":1}'),
      parse('{"__proto__":1,"toString":1}'),
    ]);
  });

  it("agrees on local $ref: escapes, chains, and ignored siblings", () => {
    const definitions = {
      "a/b": { type: "string", maxLength: 1 },
      "c~d": { type: "integer", minimum: 1 },
      "e%f": { type: "boolean" },
      chain: { $ref: "#/definitions/a~1b" },
    };
    agrees(
      {
        type: "object",
        properties: {
          slash: { $ref: "#/definitions/a~1b" },
          tilde: { $ref: "#/definitions/c~0d" },
          percent: { $ref: "#/definitions/e%25f" },
          chain: { $ref: "#/definitions/chain" },
          sibling: { $ref: "#/definitions/a~1b", maxLength: 0 },
        },
        definitions,
      },
      [
        { slash: "x" },
        { slash: "xx" },
        { tilde: 1 },
        { tilde: 0 },
        { percent: true },
        { percent: "true" },
        { chain: "x" },
        { chain: "xx" },
        { sibling: "x" },
        { sibling: "xx" },
      ],
    );
  });

  it("agrees on recursive structures up to the depth bound", () => {
    const depths = [0, 1, 10, DEFAULT_MAX_DEPTH];
    agrees(RECURSIVE, [
      ...depths.map((depth) => nested(depth)),
      ...depths.map((depth) => nested(depth, { unknown: 1 })),
      ...depths.map((depth) => nested(depth, { name: "long" })),
    ]);
    expect(compare(RECURSIVE, draft, [nested(DEFAULT_MAX_DEPTH + 1)])).toEqual({
      counts: { valid: 0, invalid: 1 },
      verdicts: ["engine false, ajv true"],
      failures: [],
      explainedIds: ["engine-max-depth"],
    });
  });

  it("agrees when the issue bound stops the engine", () => {
    agrees({ type: "array", items: { type: "integer" } }, [
      Array.from({ length: 1000 }, () => 1),
      Array.from({ length: 1000 }, () => "x"),
      [...Array.from({ length: 1000 }, () => 1), "x"],
    ]);
  });

  it.each(EXPLAINED.map((entry) => [entry.id, entry] as const))(
    "reproduces the explained disagreement %s",
    (_id, { accepts, keyword, matches, reproductions }) => {
      expect(reproductions.length).toBeGreaterThan(0);
      for (const { schema, instance } of reproductions) {
        const found = disagreement(
          instance,
          compileEngine(schema, draft)(instance),
          compileReference(schema, draft)(instance),
        );
        expect(found?.accepts, JSON.stringify(instance)).toBe(accepts);
        expect(found?.objections.map((objection) => objection.keyword)).toEqual([keyword]);
        expect(found?.objections.every(matches)).toBe(true);
      }
    },
  );
});

describe("explained formats", () => {
  // Both validators agree on these values, or another entry explains them.
  it.each([
    [
      "uri-invalid-authority",
      "uri",
      [
        "http://u:x@h",
        "http://u:x@h:80",
        "http://u@h",
        "http://u@h:",
        "http://u@h:0",
        "http://u@h:80/a:b@c:d",
        "http://u%40v@h:80",
        "http://u%zz@h:80",
        "http://u%zz@h:x",
        "http://u@[::1]:x",
      ],
    ],
    [
      "uri-ipv4-leading-zero",
      "uri",
      [
        "http://u@[::1.1.1.1]",
        "http://u@[::1.1.1.0]",
        "http://u:x%40@[::1.1.1.1]",
        "http://u@v@[::01.1.1.1]",
        "http://u%zz@[::01.1.1.1]",
        "http://u/v@[::01.1.1.1]",
        "http://u@01.1.1.1",
        "http:/u@[::01.1.1.1]",
        // A hexadecimal group may start with 0: only the octets of a dotted quad may not.
        "http://[::012]",
        "http://u@[2001:db8::001]:80/",
        "http://[::01.1.1]",
        "http://[::01.1.1.1.1]",
      ],
    ],
    [
      "date-time-out-of-range-time",
      "date-time",
      [
        "2016-12-31T23:59:59+00:00",
        "2016-12-31T23:59:60+00:00",
        "2016-12-31T24:00:00Z",
        "2016-12-31T24:00:00+00:00",
        "2016-12-31T30:59:00+06:00",
        "2016-12-31T24:59:61+01:00",
        "2016-12-31T24:59:60.999999999999999+01:00",
        "2016-12-32T23:59:60+00:00",
        "2016-12-32T24:59:60+01:00",
        "2016-13-31T24:59:60+01:00",
        "2016-12-31T47:59:00+24:00",
        "2016-12-31T24:119:00+01:60",
        "2016-12-31T24:59:00+00:60",
        "2016-12-31 24:59:60+01:00",
        "2016-12-31T24:59:60+01",
        "2016-12-31T24:59:60+0100",
      ],
    ],
    [
      "date-time-fraction-rounding",
      "date-time",
      [
        "2026-01-01T10:00:58.999999999999999999Z",
        "2026-01-01T10:00:59.9999Z",
        "2026-01-01T10:00:59.99999999999999Z",
        // Just below the midpoint of 60 and the float before it, where rounding up starts.
        "2026-01-01T10:00:59.999999999999996447286321199499070644378662109374Z",
        "2016-12-31T23:59:60.9Z",
        "2016-12-31T23:59:60.999999999999996447286321199499070644378662109374Z",
        "2026-01-01T10:00:59.999999999999999+01",
        "2026-01-01 10:00:59.999999999999999Z",
        // Not a date-time, whatever its fraction.
        "2026-01-01T24:00:59.999999999999999Z",
        "2026-01-01T99:00:59.999999999999999Z",
        "2026-01-01T10:60:59.999999999999999Z",
        "2026-01-01T10:99:59.999999999999999Z",
        "2026-02-31T10:00:59.999999999999999Z",
        "2026-04-31T10:00:59.999999999999999Z",
        "2026-02-29T10:00:59.999999999999999Z",
        "1900-02-29T10:00:59.999999999999999Z",
        // Second 60 outside 23:59 UTC.
        "2026-01-01T10:00:60.999999999999999Z",
        "2016-12-31T22:59:60.999999999999999Z",
        "2016-12-31T23:58:60.999999999999999Z",
        "2016-12-31T23:59:60.999999999999999+01:00",
        "2017-01-01T00:59:60.999999999999999-01:00",
        "2016-12-31T24:59:60.999999999999999+01:00",
        "2016-02-31T23:59:60.999999999999999Z",
      ],
    ],
  ] as const)("%s explains its own rule only", (id, name, values) => {
    const entry = EXPLAINED.find((explained) => explained.id === id);
    const matched = values.filter((value) =>
      entry?.matches({ instancePath: "", keyword: "format", params: { format: name }, value }),
    );
    expect(entry?.keyword).toBe("format");
    expect(matched).toEqual([]);
    expect(compare({ type: "string", format: name }, "draft-06", values).failures).toEqual([]);
  });

  it.each([
    [
      "uri-ipv4-leading-zero",
      "uri",
      "engine false, ajv true",
      [
        "http://[::01.1.1.1]",
        "http://u@[::1.02.3.4]",
        "http://[::1.2.3.04]:80/a",
        "http://[::1.002.3.4]",
        "http://[1:2:3:4:5:6:01.1.1.1]",
        "http://u:x%40@[2001:DB8::1.2.3.00]",
      ],
    ],
    [
      "date-time-fraction-rounding",
      "date-time",
      "engine true, ajv false",
      [
        "2000-02-29T10:00:59.999999999999999Z",
        "2024-02-29T10:00:59.999999999999999Z",
        "2026-04-30T22:58:59.999999999999999-12:00",
        // Second 60 at 23:59 UTC, on the same day, the day after and the day before.
        "2016-12-31T18:59:60.999999999999999-05:00",
        "2017-01-01T00:59:60.999999999999999+01:00",
        "2017-01-01T05:29:60.999999999999999+05:30",
        "2016-12-31T20:29:60.999999999999999-03:30",
        "2016-12-31T00:00:60.999999999999999-23:59",
      ],
    ],
  ] as const)("%s explains every form of its rule", (id, name, verdict, values) => {
    for (const current of drafts) {
      for (const value of values) {
        const { verdicts, failures, explainedIds } = compare(
          { type: "string", format: name },
          current,
          [value],
        );
        expect({ value, verdicts, failures, explainedIds }).toEqual({
          value,
          verdicts: [verdict],
          failures: [],
          explainedIds: [id],
        });
      }
    }
  });

  it("date-time-fraction-rounding starts at the midpoint of two floats", () => {
    const schema = { type: "string", format: "date-time" };
    for (const [date, second] of [
      ["2026-01-01T10:00", 59],
      ["2016-12-31T23:59", 60],
    ] as const) {
      const last = `${date}:${second}.999999999999996447286321199499070644378662109374Z`;
      const first = `${date}:${second}.999999999999996447286321199499070644378662109375Z`;
      expect(compare(schema, "draft-06", [last, first])).toEqual({
        counts: { valid: 2, invalid: 0 },
        verdicts: ["engine true, ajv true", "engine true, ajv false"],
        failures: [],
        explainedIds: ["date-time-fraction-rounding"],
      });
    }
  });
});

describe("explained integers beyond 2^53", () => {
  const entry = EXPLAINED.find(({ id }) => id === "multiple-of-engine-unsafe-integer");
  const matches = (value: number, multipleOf: number) =>
    entry?.matches({ instancePath: "", keyword: "multipleOf", params: { multipleOf }, value });

  it.each(drafts)("are the decimal multiples that the engine refuses, under %s", (draft) => {
    for (const [value, multipleOf] of [
      [1e23, 10],
      [1e23, 5],
      [-1e23, 10],
      // 1152921504606847000 in JSON, and 1152921504606846976 in binary.
      [2 ** 60, 10],
    ] as const) {
      const found = compare({ type: "number", multipleOf }, draft, [value]);
      expect({ value, multipleOf, ...found }).toEqual({
        value,
        multipleOf,
        counts: { valid: 0, invalid: 1 },
        verdicts: ["engine false, ajv true"],
        failures: [],
        explainedIds: ["multiple-of-engine-unsafe-integer"],
      });
    }
  });

  // Both validators agree on these values, or another entry explains them.
  it.each([
    ["a safe integer", 20, 10],
    ["2^53 itself", 2 ** 53, 8],
    ["a multiple in decimal and in binary", 2 ** 60, 8],
    ["a multiple in neither", 2 ** 60, 7],
    ["a multiple of a fraction", 1.8e307, 0.1],
    ["a fraction", 450000.1, 0.1],
  ] as const)("leave out %s: %d under %d", (_name, value, multipleOf) => {
    expect(matches(value, multipleOf)).toBe(false);
    expect(compare({ type: "number", multipleOf }, "draft-06", [value]).failures).toEqual([]);
  });
});

describe("drafts", () => {
  it("give the same verdicts on every targeted case", () => {
    const [draft04 = [], draft06 = []] = drafts.map((draft) => targetedVerdicts.get(draft));
    expect(draft04.length).toBeGreaterThan(0);
    expect(draft04).toEqual(draft06);
  });
});

describe("reference configuration", () => {
  it("needs multipleOfPrecision: default Ajv refuses tenths", () => {
    const schema = { type: "number", multipleOf: 0.1 };
    const byDefault = compileReference(schema, "draft-06", { multipleOfPrecision: 0 });
    expect(TENTHS.every((value) => isDecimalMultiple(value, 0.1))).toBe(true);
    expect(TENTHS.filter((value) => byDefault(value).length > 0)).toHaveLength(3228);
  });

  it("refuses keywords and formats it does not know", () => {
    expect(() => compileReference({ unknownKeyword: 1 }, "draft-06")).toThrow(/unknownKeyword/);
    expect(() => compileReference({ type: "string", format: "nope" }, "draft-06")).toThrow(/nope/);
  });
});

describe("harness", () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string", maxLength: 2 } },
    required: ["name"],
    additionalProperties: false,
  } satisfies SchemaNode;
  const engine = compileEngine(schema, "draft-06");
  const ajv = compileReference(schema, "draft-06");

  it("passes the real engine", () => {
    expect(run(engine, ajv, mutations(schema)).failures).toEqual([]);
  });

  it("refuses a schema keyword the generator does not know", () => {
    const unknown: object = { properties: { name: { type: "string", minLength: 1 } } };
    expect(() => inventory(unknown)).toThrow(/minLength at #\/properties\/name/);
  });

  it("reports an engine that counts UTF-16 units", () => {
    const utf16: Validator = (instance) => {
      const name = (instance as { readonly name?: unknown } | null)?.name;
      return typeof name === "string" && name.length > 2
        ? [{ instancePath: "/name", keyword: "maxLength", params: { limit: 2 } }]
        : engine(instance);
    };
    expect(run(utf16, ajv, mutations(schema)).failures).toEqual([
      'only ajv accepts {"name":"\u{1F50C}\u{1F50C}"}: maxLength at "/name" on "\u{1F50C}\u{1F50C}"',
    ]);
  });

  it.each(["required", "additionalProperties", "type"])(
    "reports an engine that ignores %s",
    (ignored) => {
      const blind: Validator = (instance) =>
        engine(instance).filter(({ keyword }) => keyword !== ignored);
      const { failures } = run(blind, ajv, mutations(schema));
      expect(failures.length).toBeGreaterThan(0);
      expect(failures.every((failure) => failure.includes(`: ${ignored} at `))).toBe(true);
    },
  );
});
