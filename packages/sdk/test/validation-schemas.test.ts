// Keyword guard: every vendored schema stays inside the subset the internal
// JSON Schema engine supports, which refuses anything else at compile time.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { JsonSchemaDocument, VersionSchemas } from "../src/validation/schemas.js";
import type { Version } from "../src/model/index.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

const manifest = JSON.parse(
  readFileSync(new URL("../schemas/manifest.json", import.meta.url), "utf8"),
) as { readonly files: readonly unknown[] };

const documentsOf = <V extends Version>(
  set: VersionSchemas<V>,
): (readonly [string, JsonSchemaDocument])[] =>
  (["request", "response", "send"] as const).flatMap((kind) =>
    Object.entries<JsonSchemaDocument>(set[kind]).map(
      ([action, schema]) => [`${set.version} ${action} ${kind}`, schema] as const,
    ),
  );

const documents = [...documentsOf(v16), ...documentsOf(v201), ...documentsOf(v21)];

describe("vendored schema keyword guard", () => {
  it("covers every vendored schema", () => {
    expect(documents).toHaveLength(manifest.files.length);
    expect(documents).toHaveLength(387);
  });

  it("compiles every vendored schema with the internal engine", () => {
    const compiler = createSchemaCompiler();
    const failures = documents.flatMap(([name, schema]) => {
      try {
        compiler.compile(schema);
        return [];
      } catch (error) {
        return [`${name}: ${String(error)}`];
      }
    });
    expect(failures).toEqual([]);
  });

  it("refuses a vendored schema carrying an unsupported keyword", () => {
    const schema = structuredClone(v201.request.Authorize) as {
      properties: { idToken: Record<string, unknown> };
    };
    schema.properties.idToken["oneOf"] = [];
    expect(() => createSchemaCompiler().compile(schema)).toThrow(/oneOf.*#\/properties\/idToken/);
  });

  it("refuses a vendored schema carrying a nested id", () => {
    const schema = structuredClone(v16.request.Authorize) as {
      properties: { idTag: Record<string, unknown> };
    };
    schema.properties.idTag["id"] = "urn:nested";
    expect(() => createSchemaCompiler().compile(schema)).toThrow(/"id".*#\/properties\/idTag/);
  });
});
