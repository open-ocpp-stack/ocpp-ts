import { describe, expect, it } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaIssue } from "../src/json-schema/index.js";
import { isDecimalMultiple } from "./differential/explained.js";
import { issues, refusesWithTypeError, validate } from "./json-schema-helpers.js";

const rootIssue = (keyword: string, params: SchemaIssue["params"]): SchemaIssue => ({
  instancePath: "",
  schemaPath: `#/${keyword}`,
  keyword,
  params,
});

describe("string and number keywords", () => {
  it("checks maxLength in Unicode code points", () => {
    const schema = { maxLength: 2 };
    for (const instance of [
      "",
      "ab",
      "\u{1F600}\u{1F600}",
      "a\uD800",
      123,
      null,
      ["a", "b", "c"],
    ]) {
      expect(validate(schema, instance).ok).toBe(true);
    }
    for (const instance of ["abc", "\u{1F600}\u{1F600}\u{1F600}", "𐀀\uDC00\uD800"]) {
      expect(issues(schema, instance)).toEqual([rootIssue("maxLength", { limit: 2 })]);
    }
    expect(validate({ maxLength: 0 }, "").ok).toBe(true);
    expect(issues({ maxLength: 0 }, "a")).toEqual([rootIssue("maxLength", { limit: 0 })]);
  });

  it("checks inclusive minimum and maximum", () => {
    const schema = { minimum: -1.5, maximum: 10 };
    for (const instance of [-1.5, 0, 10, "100", null, [100]]) {
      expect(validate(schema, instance).ok).toBe(true);
    }
    expect(issues(schema, -1.6)).toEqual([rootIssue("minimum", { limit: -1.5 })]);
    expect(issues(schema, 10.000001)).toEqual([rootIssue("maximum", { limit: 10 })]);
  });

  it("checks multipleOf exactly on integers", () => {
    const schema = { multipleOf: 2 };
    for (const instance of [0, 10, -4, 2 ** 60, "7", true]) {
      expect(validate(schema, instance).ok).toBe(true);
    }
    for (const instance of [7, -3, 2 ** 53 - 1]) {
      expect(issues(schema, instance)).toEqual([rootIssue("multipleOf", { multipleOf: 2 })]);
    }
  });

  it("checks multipleOf on decimals within a quotient-relative tolerance", () => {
    const accepted: ReadonlyArray<readonly [number, number]> = [
      [0.3, 0.1],
      [0.7, 0.1],
      [-0.3, 0.1],
      [4.5, 1.5],
      [0.0075, 0.0001],
      [19.99, 0.01],
      [0, 0.1],
    ];
    for (const [instance, multipleOf] of accepted) {
      expect(validate({ multipleOf }, instance).ok).toBe(true);
    }
    const refused: ReadonlyArray<readonly [number, number]> = [
      [0.31, 0.1],
      [35, 1.5],
      [0.00751, 0.0001],
      [100000000000.05, 0.1],
      [1e-20, 0.1],
    ];
    for (const [instance, multipleOf] of refused) {
      expect(issues({ multipleOf }, instance)).toEqual([rootIssue("multipleOf", { multipleOf })]);
    }
  });

  it("reports a multipleOf quotient that overflows to Infinity as invalid", () => {
    const schema = { type: "integer", multipleOf: 0.123456789 };
    expect(issues(schema, 1e308)).toEqual([rootIssue("multipleOf", { multipleOf: 0.123456789 })]);
    // Known limit: an exact multiple is refused too when its quotient overflows.
    expect(issues({ multipleOf: 0.1 }, Number.MAX_VALUE)).toEqual([
      rootIssue("multipleOf", { multipleOf: 0.1 }),
    ]);
  });

  it("accepts any finite multipleOf quotient from 2^49, where the tolerance reaches 0.5", () => {
    const schema = { multipleOf: 0.5 };
    expect(validate(schema, 2 ** 48 + 0.25).ok).toBe(true);
    expect(issues(schema, 2 ** 47 + 0.25)).toEqual([rootIssue("multipleOf", { multipleOf: 0.5 })]);
  });

  describe("multipleOf tolerance (deliberate, ADR 0004)", () => {
    it.each([
      [1000000.0000000002, 0.1],
      [44228.99999999999, 0.1],
      [56000000000000.05, 0.1],
      [56000000.00000005, 1e-7],
    ])("accepts %d under %d, not a multiple", (instance, multipleOf) => {
      expect(isDecimalMultiple(instance, multipleOf)).toBe(false);
      expect(instance / multipleOf).toBeLessThan(2 ** 49);
      expect(validate({ multipleOf }, instance).ok).toBe(true);
    });

    it("accepts every power computed as A * 230 * phases, the reason for the tolerance", () => {
      // 0 to 80 A in steps of 0.1 A, on one and three phases.
      const powers = [1, 3].flatMap((phases) =>
        Array.from({ length: 801 }, (_, index) => (index / 10) * 230 * phases),
      );
      expect(powers).toHaveLength(1602);
      expect(powers.filter((power) => !isDecimalMultiple(power, 0.1))).toHaveLength(116);
      expect(powers.filter((power) => !validate({ multipleOf: 0.1 }, power).ok)).toEqual([]);
    });
  });

  describe("multipleOf numeric limits (not part of the tolerance, #146)", () => {
    it.each([
      ["saturation", 56294995342131.25, 0.1],
      ["saturation", 56294995.35000001, 1e-7],
    ])("%s: accepts %d under %d, not a multiple", (_limit, instance, multipleOf) => {
      expect(isDecimalMultiple(instance, multipleOf)).toBe(false);
      expect(instance / multipleOf).toBeGreaterThanOrEqual(2 ** 49);
      expect(validate({ multipleOf }, instance).ok).toBe(true);
    });

    it.each([
      ["overflow", 1.8e307, 0.1],
      ["overflow", 1e308, 0.1],
      ["overflow", 1e308, 1e-8],
      ["unsafe integer", 1e23, 10],
      ["unsafe integer", 1e23, 5],
    ])("%s: refuses %d under %d, a multiple", (_limit, instance, multipleOf) => {
      expect(isDecimalMultiple(instance, multipleOf)).toBe(true);
      expect(issues({ multipleOf }, instance)).toEqual([rootIssue("multipleOf", { multipleOf })]);
    });

    it("unsafe integer: accepts 2^60 under 16, not a multiple as 1152921504606847000", () => {
      expect(JSON.stringify(2 ** 60)).toBe("1152921504606847000");
      expect(isDecimalMultiple(2 ** 60, 16)).toBe(false);
      expect(validate({ multipleOf: 16 }, 2 ** 60).ok).toBe(true);
    });
  });

  it("refuses invalid string and number keyword values", () => {
    const cases: ReadonlyArray<readonly [object, RegExp]> = [
      [{ maxLength: -1 }, /maxLength/],
      [{ maxLength: 1.5 }, /maxLength/],
      [{ maxLength: "2" }, /maxLength/],
      [{ minimum: "0" }, /minimum/],
      [{ minimum: Number.NaN }, /minimum/],
      [{ minimum: Number.NEGATIVE_INFINITY }, /minimum/],
      [{ maximum: null }, /maximum/],
      [{ maximum: Number.POSITIVE_INFINITY }, /maximum/],
      [{ multipleOf: 0 }, /multipleOf/],
      [{ multipleOf: -2 }, /multipleOf/],
      [{ multipleOf: Number.POSITIVE_INFINITY }, /multipleOf/],
      [{ multipleOf: "2" }, /multipleOf/],
    ];
    for (const [schema, message] of cases) {
      refusesWithTypeError(schema, message);
    }
  });

  it("keeps exclusive bounds unsupported in both forms", () => {
    for (const schema of [
      { minimum: 0, exclusiveMinimum: true },
      { maximum: 0, exclusiveMaximum: false },
      { exclusiveMinimum: 0 },
      { exclusiveMaximum: 0 },
    ]) {
      refusesWithTypeError(schema, /exclusiveM/);
    }
  });
});

const formatIssue = (format: string): SchemaIssue => rootIssue("format", { format });
const expectFormat = (
  format: string,
  valid: readonly string[],
  invalid: readonly string[],
): void => {
  for (const instance of valid) {
    expect(validate({ format }, instance), instance).toEqual({ ok: true, value: instance });
  }
  for (const instance of invalid) {
    expect(validate({ format }, instance), instance).toEqual({
      ok: false,
      error: [formatIssue(format)],
    });
  }
};

describe("format", () => {
  it("refuses unknown formats and non-string values", () => {
    for (const format of ["email", "date", "uri-reference", "DATE-TIME", 1, null]) {
      refusesWithTypeError({ format }, /format/);
    }
  });

  it("ignores non-string instances", () => {
    for (const format of ["date-time", "uri"]) {
      for (const instance of [1, null, true, ["x"], { a: "x" }]) {
        expect(validate({ format }, instance).ok).toBe(true);
      }
    }
  });

  it("checks date-time per RFC 3339 section 5.6 grammar", () => {
    expectFormat(
      "date-time",
      [
        "1985-04-12T23:20:50.52Z",
        "1996-12-19T16:39:57-08:00",
        "1990-12-31T15:59:59+23:59",
        "2026-01-01t00:00:00z",
        "0000-01-01T00:00:00.000000001Z",
      ],
      [
        "",
        "1985-04-12",
        "1985-04-12 23:20:50Z",
        "1985-04-12T23:20:50",
        "1985-04-12T23:20:50.Z",
        "1985-04-12T23:20:50.52Z ",
        "1985-04-12T23:20:50+01:00Z",
        "1985-04-12T23:20:50+0100",
        "1985-04-12T23:20Z",
        "85-04-12T23:20:50Z",
        "1985-4-12T23:20:50Z",
        "+1985-04-12T23:20:50Z",
        "1985-04-12T23:20:50.5\u0661Z",
        "\u0661985-04-12T23:20:50Z",
      ],
    );
  });

  it("checks date-time field ranges per RFC 3339 section 5.6", () => {
    expectFormat(
      "date-time",
      ["2026-12-31T23:59:59Z", "2026-04-30T00:00:00+23:59"],
      [
        "2026-00-10T00:00:00Z",
        "2026-13-10T00:00:00Z",
        "2026-01-00T00:00:00Z",
        "2026-01-32T00:00:00Z",
        "2026-04-31T00:00:00Z",
        "2026-01-01T24:00:00Z",
        "2026-01-01T00:60:00Z",
        "2026-01-01T00:00:61Z",
        "2026-01-01T00:00:00+24:00",
        "2026-01-01T00:00:00-00:60",
      ],
    );
  });

  it("checks February 29 per RFC 3339 appendix C leap years", () => {
    expectFormat(
      "date-time",
      ["2024-02-29T00:00:00Z", "2000-02-29T00:00:00Z", "0000-02-29T00:00:00Z"],
      ["2023-02-29T00:00:00Z", "1900-02-29T00:00:00Z", "2024-02-30T00:00:00Z"],
    );
  });

  it("accepts a leap second only at 23:59 UTC per RFC 3339 section 5.7", () => {
    expectFormat(
      "date-time",
      [
        "1998-12-31T23:59:60Z",
        "1998-12-31T15:59:60.123-08:00",
        "1999-01-01T00:29:60+00:30",
        "1998-12-31T23:59:60.5z",
      ],
      [
        "1998-12-31T22:59:60Z",
        "1998-12-31T23:58:60Z",
        "1998-12-31T23:59:60+01:00",
        "1998-12-31T15:59:60-07:00",
      ],
    );
  });

  it("checks uri scheme and absolute form per RFC 3986 sections 3.1 and 4.3", () => {
    expectFormat(
      "uri",
      [
        "http://foo.bar/?baz=qux#quux",
        "mailto:John.Doe@example.com",
        "urn:oasis:names:specification:docbook:dtd:xml:4.1.2",
        "tel:+1-816-555-1212",
        "news:comp.infosystems.www.servers.unix",
        "a+b-c.d1:x",
        "HTTP://EXAMPLE.COM",
        "x:",
        "x:/",
      ],
      ["", "//foo.bar/x", "/abc", "abc", ":x", "1x:y", "bar,baz:foo", "-x:y", "\u00e9:x"],
    );
  });

  it("checks uri characters per RFC 3986 sections 2.1, 3.3, 3.4 and 3.5", () => {
    expectFormat(
      "uri",
      [
        "http://foo.bar/?q=Test%20URL-encoded%20stuff",
        "http://foo.com/blah_(wiki)#cite-1",
        "x:a/b:c@d!$&'()*+,;=-._~%aF",
        "x:?q/?#f/?:@",
        "x:#",
        "x:?",
      ],
      [
        "http://foo.bar/a b",
        "http://foo.bar/\u00e9",
        "http://foo.bar/%",
        "http://foo.bar/%2",
        "http://foo.bar/%zz",
        "http://a/b[c]",
        "http://a/#x#y",
        "x:a\\b",
        'x:"',
        "x:<a>",
        "x:a^b",
        "x:a`b",
        "x:a{b}",
        "x:a|b",
        "x:a\u0000",
      ],
    );
  });

  it("checks uri authority per RFC 3986 section 3.2", () => {
    expectFormat(
      "uri",
      [
        "http://-.~_!$&'()*+,;=:%40:80%2f::::::@example.com",
        "http://223.255.255.254",
        "http://256.256.256.256",
        "http://xn--nw2a.xn--j6w193g/",
        "http://a:8080/",
        "http://a:/",
        "file:///etc/hosts",
        "http://user@:1",
      ],
      [
        "http://a:b/",
        "http://a:80:80/",
        "http://a@b@c/",
        "http://u%zz@h/",
        "http://u[@h/",
        "http://a b/",
        "http://[::1/",
        "http://[::1]x/",
        "http://a]/",
      ],
    );
  });

  it("checks uri IP-literal hosts per RFC 3986 section 3.2.2", () => {
    const literal = (host: string) => `ldap://[${host}]/c=GB?objectClass?one`;
    expectFormat(
      "uri",
      [
        "2001:db8::7",
        "::",
        "::1",
        "1::",
        "1:2:3:4:5:6:7::",
        "1:2:3:4:5:6:7:8",
        "::ffff:1.2.3.4",
        "1:2:3:4:5:6:1.2.3.4",
        "ABCD:ef01::",
        "v1.x",
        "VF.a:b!",
      ].map(literal),
      [
        "1::2::3",
        "1:2:3:4:5:6:7:8:9",
        "1:2:3:4:5:6:7",
        "1:2:3:4:5:6:7:8::",
        "12345::",
        "::1.2.3.04",
        "::256.1.1.1",
        "::1.2.3",
        "1.2.3.4::",
        "::1%25eth0",
        ":1::",
        "1::2:",
        "g::",
        "",
        "v.x",
        "v1.",
        "vx.y",
        "v1.%41",
      ].map(literal),
    );
  });

  it("checks long format inputs in linear time", () => {
    const long = 100_000;
    const started = performance.now();
    expectFormat(
      "date-time",
      [`2026-01-01T00:00:00.${"1".repeat(long)}Z`],
      [`2026-01-01T00:00:00.${"1".repeat(long)}`, `2026-01-01T00:00:00.${"1".repeat(long)}x`],
    );
    expectFormat(
      "uri",
      [`http://a/${"a/".repeat(long / 2)}?${"%20".repeat(long / 3)}`],
      [`http://${"a".repeat(long)}:1x`, `x:${"a".repeat(long)} `, `x:${":".repeat(long)}%`],
    );
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

const nestedArrays = (depth: number): unknown => {
  let value: unknown = [];
  for (let level = 0; level < depth; level += 1) value = [value];
  return value;
};

describe("resource bounds", () => {
  const recursive = {
    $ref: "#/definitions/List",
    definitions: { List: { type: "array", items: { $ref: "#/definitions/List" } } },
  };

  it("refuses options that are not positive integers", () => {
    for (const option of ["maxDepth", "maxIssues"]) {
      for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "1"]) {
        const create = () => createSchemaCompiler({ defaultDraft: "draft-04", [option]: limit });
        expect(create).toThrow(TypeError);
        expect(create).toThrow(new RegExp(option));
      }
    }
  });

  it("stops descending below maxDepth with one issue at the schema node", () => {
    const shallow = createSchemaCompiler({ defaultDraft: "draft-04", maxDepth: 1 });
    expect(shallow.compile(recursive)([[]])).toEqual({ ok: true, value: [[]] });
    expect(shallow.compile({ items: { items: { type: "string" } } })([[1]])).toEqual({
      ok: false,
      error: [
        {
          instancePath: "/0/0",
          schemaPath: "#/items/items/type",
          keyword: "type",
          params: { type: "string" },
        },
      ],
    });
    expect(shallow.compile(recursive)([[[1]], []])).toEqual({
      ok: false,
      error: [
        {
          instancePath: "/0/0",
          schemaPath: "#/definitions/List",
          keyword: "maxDepth",
          params: { limit: 1 },
        },
      ],
    });
    expect(
      shallow.compile({ properties: { a: { properties: { b: {} } } } })({ a: { b: {} } }),
    ).toEqual({
      ok: false,
      error: [
        {
          instancePath: "/a/b",
          schemaPath: "#/properties/a/properties/b",
          keyword: "maxDepth",
          params: { limit: 1 },
        },
      ],
    });
  });

  it("validates a 10,000-level nested array without overflowing the stack", () => {
    const deep = nestedArrays(10_000);
    expect(validate(recursive, deep)).toEqual({
      ok: false,
      error: [
        {
          instancePath: "/0".repeat(65),
          schemaPath: "#/definitions/List",
          keyword: "maxDepth",
          params: { limit: 64 },
        },
      ],
    });
    expect(validate({ type: "array" }, deep).ok).toBe(true);
    expect(validate(recursive, nestedArrays(64)).ok).toBe(true);
  });

  it("appends the maxIssues issue only when an issue is actually dropped", () => {
    const limited = createSchemaCompiler({ defaultDraft: "draft-04", maxIssues: 2 });
    const missing = (missingProperty: string): SchemaIssue => ({
      instancePath: "",
      schemaPath: "#/required",
      keyword: "required",
      params: { missingProperty },
    });
    expect(limited.compile({ required: ["a", "b"] })({})).toEqual({
      ok: false,
      error: [missing("a"), missing("b")],
    });
    expect(limited.compile({ required: ["a", "b", "c"] })({})).toEqual({
      ok: false,
      error: [
        missing("a"),
        missing("b"),
        { instancePath: "", schemaPath: "#", keyword: "maxIssues", params: { limit: 2 } },
      ],
    });
  });

  it("stops at maxIssues and appends one maxIssues issue", () => {
    const limited = createSchemaCompiler({ defaultDraft: "draft-04", maxIssues: 3 });
    const validator = limited.compile({ items: { type: "string" } });
    const typeIssue = (index: number): SchemaIssue => ({
      instancePath: `/${index}`,
      schemaPath: "#/items/type",
      keyword: "type",
      params: { type: "string" },
    });
    const sentinel = {
      instancePath: "",
      schemaPath: "#",
      keyword: "maxIssues",
      params: { limit: 3 },
    };
    expect(validator([1, 2])).toEqual({ ok: false, error: [typeIssue(0), typeIssue(1)] });
    expect(validator([1, 2, 3])).toEqual({
      ok: false,
      error: [typeIssue(0), typeIssue(1), typeIssue(2)],
    });
    expect(validator([1, 2, 3, 4])).toEqual({
      ok: false,
      error: [typeIssue(0), typeIssue(1), typeIssue(2), sentinel],
    });
    expect(validator([1, 2, 3, 4, 5, 6])).toEqual({
      ok: false,
      error: [typeIssue(0), typeIssue(1), typeIssue(2), sentinel],
    });
  });

  it("bounds the issues of a large instance by the default maxIssues of 100", () => {
    const result = validate(
      { items: { type: "string" } },
      Array.from({ length: 10_000 }, () => 0),
    );
    expect(result.ok).toBe(false);
    const error = result.ok ? [] : result.error;
    expect(error).toHaveLength(101);
    expect(error[100]).toEqual({
      instancePath: "",
      schemaPath: "#",
      keyword: "maxIssues",
      params: { limit: 100 },
    });
  });

  it("counts depth issues toward maxIssues", () => {
    const limited = createSchemaCompiler({ defaultDraft: "draft-04", maxDepth: 1, maxIssues: 1 });
    expect(limited.compile(recursive)([[[]], [[]]])).toEqual({
      ok: false,
      error: [
        {
          instancePath: "/0/0",
          schemaPath: "#/definitions/List",
          keyword: "maxDepth",
          params: { limit: 1 },
        },
        { instancePath: "", schemaPath: "#", keyword: "maxIssues", params: { limit: 1 } },
      ],
    });
  });
});
