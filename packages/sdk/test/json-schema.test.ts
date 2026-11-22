import { describe, expect, it } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaIssue } from "../src/json-schema/index.js";

const DRAFT4 = "http://json-schema.org/draft-04/schema#";
const DRAFT6 = "http://json-schema.org/draft-06/schema#";

const compiler = createSchemaCompiler({ defaultDraft: "draft-04" });
const validate = (schema: object, instance: unknown) => compiler.compile(schema)(instance);
const issues = (schema: object, instance: unknown): readonly SchemaIssue[] => {
  const result = validate(schema, instance);
  if (result.ok) {
    throw Error("expected validation to fail");
  }
  return result.error;
};
const refusesWithTypeError = (schema: unknown, message: RegExp) => {
  const compile = () => createSchemaCompiler({ defaultDraft: "draft-06" }).compile(schema);
  expect(compile).toThrow(TypeError);
  expect(compile).toThrow(message);
};

describe("schema compiler API", () => {
  it("returns the instance unchanged on success", () => {
    const instance = { a: [1, 2] };
    const result = validate({ type: "object" }, instance);
    expect(result).toEqual({ ok: true, value: instance });
    expect(result.ok && result.value).toBe(instance);
  });

  it("accepts only plain objects for type object, as JSON.parse produces", () => {
    expect(validate({ type: "object" }, Object.create(null)).ok).toBe(true);
    for (const instance of [new Date(0), new Map()]) {
      expect(issues({ type: "object" }, instance)).toEqual([
        { instancePath: "", schemaPath: "#/type", keyword: "type", params: { type: "object" } },
      ]);
    }
  });

  it("caches validators per schema object and per compiler", () => {
    const schema = { type: "string" };
    const other = createSchemaCompiler({ defaultDraft: "draft-04" });
    expect(compiler.compile(schema)).toBe(compiler.compile(schema));
    expect(other.compile(schema)).not.toBe(compiler.compile(schema));
    expect(compiler.compile({ type: "string" })).not.toBe(compiler.compile(schema));
  });

  it("selects the draft from $schema with or without a trailing hash", () => {
    const strict = createSchemaCompiler();
    for (const draft of [DRAFT4, DRAFT6, DRAFT4.slice(0, -1), DRAFT6.slice(0, -1)]) {
      expect(strict.compile({ $schema: draft, type: "integer" })(1)).toEqual({
        ok: true,
        value: 1,
      });
    }
    expect(
      createSchemaCompiler({ defaultDraft: "draft-06" }).compile({ type: "integer" })(2),
    ).toEqual({ ok: true, value: 2 });
  });

  it("refuses unknown drafts and a missing draft without default", () => {
    expect(() => createSchemaCompiler().compile({ type: "string" })).toThrow(TypeError);
    for (const $schema of [
      "http://json-schema.org/draft-07/schema#",
      "https://json-schema.org/draft-04/schema#",
      "http://json-schema.org/schema#",
      4,
    ]) {
      refusesWithTypeError({ $schema }, /\$schema/);
    }
  });

  it("refuses $schema below the root", () => {
    refusesWithTypeError({ properties: { a: { $schema: DRAFT4 } } }, /\$schema.*#\/properties\/a/);
  });
});

describe("compile-time refusals", () => {
  it("refuses schemas that are not plain objects", () => {
    for (const schema of [true, false, null, [], "x", 1]) {
      refusesWithTypeError(schema, /plain object/);
    }
    refusesWithTypeError({ properties: { a: true } }, /#\/properties\/a/);
    refusesWithTypeError({ items: [] }, /items/);
  });

  it("refuses unsupported keywords anywhere in the document", () => {
    refusesWithTypeError({ oneOf: [] }, /oneOf.*#/);
    refusesWithTypeError({ properties: { a: { pattern: "x" } } }, /pattern.*#\/properties\/a/);
    refusesWithTypeError({ items: { anyOf: [] } }, /anyOf.*#\/items/);
    refusesWithTypeError({ definitions: { Unused: { not: {} } } }, /not.*#\/definitions\/Unused/);
    refusesWithTypeError({ properties: { "a/b~c": { allOf: [] } } }, /#\/properties\/a~1b~0c/);
  });

  it("accepts annotations in both drafts", () => {
    const annotated = {
      id: "urn:x",
      $id: "urn:y",
      title: "t",
      description: "d",
      comment: "c",
      javaType: "J",
      default: {},
      type: "array",
      items: { type: "string", title: "inner" },
      additionalItems: false,
    };
    for (const $schema of [DRAFT4, DRAFT6]) {
      expect(createSchemaCompiler().compile({ ...annotated, $schema })(["a"]).ok).toBe(true);
    }
    expect(validate({ additionalItems: false }, [1]).ok).toBe(true);
  });

  it("refuses id and $id below the root, where they would change the $ref base URI", () => {
    refusesWithTypeError(
      { properties: { foo: { $id: "urn:foo", type: "string" } } },
      /"\$id".*#\/properties\/foo/,
    );
    refusesWithTypeError(
      { definitions: { x: { id: "urn:x", type: "string" } } },
      /"id".*#\/definitions\/x/,
    );
    refusesWithTypeError({ items: { id: "urn:i" } }, /"id".*#\/items/);
    expect(validate({ properties: { id: { type: "string" } } }, { id: "a" }).ok).toBe(true);
  });

  it("refuses unsupported keyword values", () => {
    const cases: ReadonlyArray<readonly [object, RegExp]> = [
      [{ type: ["string", "null"] }, /type/],
      [{ type: "null" }, /type/],
      [{ type: "any" }, /type/],
      [{ additionalProperties: true }, /additionalProperties/],
      [{ additionalProperties: { type: "string" } }, /additionalProperties/],
      [{ required: "a" }, /required/],
      [{ required: ["a", "a"] }, /required/],
      [{ required: [1] }, /required/],
      [{ enum: [] }, /enum/],
      [{ enum: "a" }, /enum/],
      [{ minItems: -1 }, /minItems/],
      [{ minItems: 1.5 }, /minItems/],
      [{ maxItems: "1" }, /maxItems/],
      [{ properties: [] }, /properties/],
      [{ properties: null }, /properties/],
      [{ definitions: "x" }, /definitions/],
    ];
    for (const [schema, message] of cases) {
      refusesWithTypeError(schema, message);
    }
  });
});

describe("validation keywords", () => {
  it("checks type", () => {
    const accepted: ReadonlyArray<readonly [string, unknown]> = [
      ["object", {}],
      ["string", ""],
      ["integer", 3],
      ["integer", 3.0],
      ["number", 3.5],
      ["array", []],
      ["boolean", false],
    ];
    for (const [type, instance] of accepted) {
      expect(validate({ type }, instance).ok).toBe(true);
    }
    const refused: ReadonlyArray<readonly [string, unknown]> = [
      ["object", null],
      ["object", []],
      ["string", 1],
      ["integer", 3.5],
      ["integer", "3"],
      ["number", Number.NaN],
      ["number", Number.POSITIVE_INFINITY],
      ["array", {}],
      ["boolean", 0],
    ];
    for (const [type, instance] of refused) {
      expect(issues({ type }, instance)).toEqual([
        { instancePath: "", schemaPath: "#/type", keyword: "type", params: { type } },
      ]);
    }
  });

  it("checks properties and escapes instance pointers", () => {
    const schema = { properties: { "a/b": { type: "string" }, "c~d": { type: "integer" } } };
    expect(validate(schema, { "a/b": "x", "c~d": 1 }).ok).toBe(true);
    expect(validate(schema, {}).ok).toBe(true);
    expect(validate(schema, "not an object").ok).toBe(true);
    expect(issues(schema, { "a/b": 1, "c~d": "x" })).toEqual([
      {
        instancePath: "/a~1b",
        schemaPath: "#/properties/a~1b/type",
        keyword: "type",
        params: { type: "string" },
      },
      {
        instancePath: "/c~0d",
        schemaPath: "#/properties/c~0d/type",
        keyword: "type",
        params: { type: "integer" },
      },
    ]);
  });

  it("checks required", () => {
    const schema = { required: ["a", "b"] };
    expect(validate(schema, { a: 1, b: null }).ok).toBe(true);
    expect(validate(schema, [1]).ok).toBe(true);
    expect(issues(schema, { b: 1 })).toEqual([
      {
        instancePath: "",
        schemaPath: "#/required",
        keyword: "required",
        params: { missingProperty: "a" },
      },
    ]);
  });

  it("checks additionalProperties false with one issue per extra key", () => {
    const schema = { properties: { a: {} }, additionalProperties: false };
    expect(validate(schema, { a: 1 }).ok).toBe(true);
    expect(issues(schema, { x: 1, a: 1, "y/z": 2 })).toEqual([
      {
        instancePath: "",
        schemaPath: "#/additionalProperties",
        keyword: "additionalProperties",
        params: { additionalProperty: "x" },
      },
      {
        instancePath: "",
        schemaPath: "#/additionalProperties",
        keyword: "additionalProperties",
        params: { additionalProperty: "y/z" },
      },
    ]);
  });

  it("checks enum with deep JSON equality", () => {
    const allowedValues = ["a", 1, null, { k: [1, { z: true }] }, [1, 2]];
    const schema = { enum: allowedValues };
    for (const instance of ["a", 1, null, { k: [1, { z: true }] }, [1, 2]]) {
      expect(validate(schema, instance).ok).toBe(true);
    }
    for (const instance of [
      "b",
      "1",
      { k: [1, { z: false }] },
      { k: [1, { z: true }], extra: 1 },
      [2, 1],
      [1],
    ]) {
      expect(issues(schema, instance)).toEqual([
        { instancePath: "", schemaPath: "#/enum", keyword: "enum", params: { allowedValues } },
      ]);
    }
  });

  it("exposes enum values that cannot corrupt the compiled validator", () => {
    const validator = compiler.compile({ enum: [1, 2, { k: [1] }] });
    const first = validator(3);
    const params = (first.ok ? {} : first.error[0]?.params) as {
      allowedValues: [number, number, { k: number[] }];
    };
    expect(() => (params.allowedValues as unknown as number[]).push(3)).toThrow(TypeError);
    expect(() => params.allowedValues[2].k.push(2)).toThrow(TypeError);
    expect(validator(3).ok).toBe(false);
    expect(validator({ k: [1, 2] }).ok).toBe(false);
  });

  it("checks items, minItems and maxItems", () => {
    const schema = { items: { type: "integer" }, minItems: 1, maxItems: 2 };
    expect(validate(schema, [1, 2]).ok).toBe(true);
    expect(validate(schema, { length: 0 }).ok).toBe(true);
    expect(issues(schema, [])).toEqual([
      { instancePath: "", schemaPath: "#/minItems", keyword: "minItems", params: { limit: 1 } },
    ]);
    expect(issues(schema, ["a", 2, "c"])).toEqual([
      {
        instancePath: "/0",
        schemaPath: "#/items/type",
        keyword: "type",
        params: { type: "integer" },
      },
      {
        instancePath: "/2",
        schemaPath: "#/items/type",
        keyword: "type",
        params: { type: "integer" },
      },
      { instancePath: "", schemaPath: "#/maxItems", keyword: "maxItems", params: { limit: 2 } },
    ]);
  });

  it("collects every issue in a deterministic order", () => {
    const schema = {
      type: "object",
      required: ["id", "tags"],
      properties: {
        id: { type: "string" },
        nested: { type: "object", properties: { n: { enum: [1] } }, additionalProperties: false },
      },
      additionalProperties: false,
    };
    const instance = { id: 1, nested: { n: 2, extra: true }, other: 0 };
    const expected = [
      {
        instancePath: "",
        schemaPath: "#/required",
        keyword: "required",
        params: { missingProperty: "tags" },
      },
      {
        instancePath: "/id",
        schemaPath: "#/properties/id/type",
        keyword: "type",
        params: { type: "string" },
      },
      {
        instancePath: "/nested/n",
        schemaPath: "#/properties/nested/properties/n/enum",
        keyword: "enum",
        params: { allowedValues: [1] },
      },
      {
        instancePath: "/nested",
        schemaPath: "#/properties/nested/additionalProperties",
        keyword: "additionalProperties",
        params: { additionalProperty: "extra" },
      },
      {
        instancePath: "",
        schemaPath: "#/additionalProperties",
        keyword: "additionalProperties",
        params: { additionalProperty: "other" },
      },
    ];
    expect(issues(schema, instance)).toEqual(expected);
    expect(issues(schema, instance)).toEqual(expected);
  });

  it("reads own keys only and is safe with __proto__ and constructor keys", () => {
    const schema = JSON.parse(
      `{"required": ["constructor", "toString"], "additionalProperties": false,
        "properties": {"__proto__": {"type": "string"}, "constructor": {"type": "string"}}}`,
    ) as object;
    const fromJson = JSON.parse('{"__proto__": 1, "constructor": "c", "toString": 2}') as unknown;
    expect(issues(schema, fromJson)).toEqual([
      {
        instancePath: "/__proto__",
        schemaPath: "#/properties/__proto__/type",
        keyword: "type",
        params: { type: "string" },
      },
      {
        instancePath: "",
        schemaPath: "#/additionalProperties",
        keyword: "additionalProperties",
        params: { additionalProperty: "toString" },
      },
    ]);
    expect(issues({ required: ["constructor"] }, {})).toEqual([
      {
        instancePath: "",
        schemaPath: "#/required",
        keyword: "required",
        params: { missingProperty: "constructor" },
      },
    ]);
    expect(Object.prototype).not.toHaveProperty("type");
  });
});

describe("$ref and definitions", () => {
  const address = {
    definitions: {
      Address: { type: "object", properties: { zip: { type: "string" } } },
      "a/b~c%25": { type: "integer" },
    },
    properties: {
      home: { $ref: "#/definitions/Address", description: "ignored sibling", type: "string" },
      code: { $ref: "#/definitions/a~1b~0c%2525" },
    },
  };

  it("resolves local definitions and reports the target schema path", () => {
    expect(validate(address, { home: { zip: "1" }, code: 1 }).ok).toBe(true);
    expect(issues(address, { home: { zip: 1 }, code: "x" })).toEqual([
      {
        instancePath: "/home/zip",
        schemaPath: "#/definitions/Address/properties/zip/type",
        keyword: "type",
        params: { type: "string" },
      },
      {
        instancePath: "/code",
        schemaPath: "#/definitions/a~1b~0c%25/type",
        keyword: "type",
        params: { type: "integer" },
      },
    ]);
  });

  it("percent-decodes the $ref fragment before splitting and unescaping (RFC 6901 §6)", () => {
    const tilde = {
      definitions: { "~1": { type: "string" }, "/": { type: "integer" } },
      $ref: "#/definitions/%7E1",
    };
    expect(validate(tilde, 1).ok).toBe(true);
    expect(validate(tilde, "x").ok).toBe(false);
    const tildeZero = {
      definitions: { "~1": { type: "string" }, "/": { type: "integer" } },
      $ref: "#/definitions/%7E01",
    };
    expect(validate(tildeZero, "x").ok).toBe(true);
    refusesWithTypeError(
      { definitions: { "a/b": { type: "integer" } }, $ref: "#/definitions/a%2Fb" },
      /Unsupported \$ref "#\/definitions\/a%2Fb" at #\/\$ref/,
    );
  });

  it("validates recursive schemas", () => {
    const tree = {
      $ref: "#/definitions/Node",
      definitions: {
        Node: {
          type: "object",
          required: ["value"],
          properties: {
            value: { type: "integer" },
            children: { type: "array", items: { $ref: "#/definitions/Node" } },
          },
        },
      },
    };
    expect(
      validate(tree, { value: 1, children: [{ value: 2, children: [{ value: 3 }] }] }).ok,
    ).toBe(true);
    expect(issues(tree, { value: 1, children: [{ value: 2, children: [{}] }] })).toEqual([
      {
        instancePath: "/children/0/children/0",
        schemaPath: "#/definitions/Node/required",
        keyword: "required",
        params: { missingProperty: "value" },
      },
    ]);
  });

  it("refuses reference-only cycles", () => {
    refusesWithTypeError({ definitions: { a: { $ref: "#/definitions/a" } } }, /cycle/);
    refusesWithTypeError(
      {
        definitions: { a: { $ref: "#/definitions/b" }, b: { $ref: "#/definitions/a", title: "t" } },
      },
      /cycle/,
    );
  });

  it("refuses unsupported references", () => {
    for (const $ref of [
      "#",
      "#/definitions/Missing",
      "#/definitions/",
      "#/definitions/a/b",
      "#/properties/a",
      "http://example.com/schema#/definitions/a",
      "other.json#/definitions/a",
      "#/definitions/%E0%A4%A",
      1,
    ]) {
      refusesWithTypeError({ definitions: { a: {} }, properties: { p: { $ref } } }, /\$ref/);
    }
  });

  it("still checks keywords next to $ref", () => {
    refusesWithTypeError({ definitions: { a: {} }, $ref: "#/definitions/a", oneOf: [] }, /oneOf/);
  });
});
