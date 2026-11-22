import { describe, expect, it } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaIssue } from "../src/json-schema/index.js";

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
