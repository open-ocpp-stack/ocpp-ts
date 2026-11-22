import { expect } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaIssue } from "../src/json-schema/index.js";

/** Draft-04 compiler shared by the json-schema tests of one test file. */
export const compiler = createSchemaCompiler({ defaultDraft: "draft-04" });

/** Compiles `schema` with the draft-04 compiler and validates `instance`. */
export const validate = (schema: object, instance: unknown) => compiler.compile(schema)(instance);

/** Validates `instance` and returns its issues; throws when validation passes. */
export const issues = (schema: object, instance: unknown): readonly SchemaIssue[] => {
  const result = validate(schema, instance);
  if (result.ok) {
    throw Error("expected validation to fail");
  }
  return result.error;
};

/** Asserts that compiling `schema` as draft-06 throws a TypeError matching `message`. */
export const refusesWithTypeError = (schema: unknown, message: RegExp) => {
  const compile = () => createSchemaCompiler({ defaultDraft: "draft-06" }).compile(schema);
  expect(compile).toThrow(TypeError);
  expect(compile).toThrow(message);
};
