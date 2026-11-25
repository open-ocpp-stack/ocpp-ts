// Keyword guard: every vendored schema stays inside the subset the internal
// JSON Schema engine supports, which refuses anything else at compile time.
// The derived OCPP 1.2 and 1.5 schemas stay inside a narrower one.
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

const compileFailures = (entries: readonly (readonly [string, JsonSchemaDocument])[]): string[] => {
  const compiler = createSchemaCompiler();
  return entries.flatMap(([label, schema]) => {
    try {
      compiler.compile(schema);
      return [];
    } catch (error) {
      return [`${label}: ${String(error)}`];
    }
  });
};

describe("vendored schema keyword guard", () => {
  it("covers every vendored schema", () => {
    expect(documents).toHaveLength(manifest.files.length);
    expect(documents).toHaveLength(387);
  });

  it("compiles every vendored schema with the internal engine", () => {
    expect(compileFailures(documents)).toEqual([]);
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

type SchemaNode = Readonly<Record<string, unknown>>;

const derivedManifest = JSON.parse(
  readFileSync(new URL("../derived-schemas/manifest.json", import.meta.url), "utf8"),
) as { readonly files: readonly { readonly path: string }[] };

const derived = derivedManifest.files.map(
  ({ path }) =>
    [
      path,
      JSON.parse(
        readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"),
      ) as JsonSchemaDocument,
    ] as const,
);

const derivedKeywords = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "maxLength",
  "format",
]);

/** Deviations of a schema from the derived subset, by JSON pointer. */
const derivedProblems = (schema: SchemaNode, pointer = "#"): string[] => {
  const problems = Object.keys(schema)
    .filter((key) => !derivedKeywords.has(key) && !(pointer === "#" && key === "$schema"))
    .map((key) => `${pointer}: ${key}`);
  const { type } = schema;
  if (typeof type !== "string") problems.push(`${pointer}: no type`);
  if (pointer === "#" && type !== "object") problems.push(`${pointer}: not an object`);
  if (type === "object") {
    if (!Object.hasOwn(schema, "properties")) problems.push(`${pointer}: no properties`);
    if (schema["additionalProperties"] !== false) problems.push(`${pointer}: open object`);
  } else if (Object.hasOwn(schema, "properties")) {
    problems.push(`${pointer}: properties outside an object`);
  }
  if ((type === "array") !== Object.hasOwn(schema, "items")) {
    problems.push(`${pointer}: ${type === "array" ? "no items" : "items outside an array"}`);
  }
  const properties = (schema["properties"] ?? {}) as Readonly<Record<string, SchemaNode>>;
  for (const [name, property] of Object.entries(properties)) {
    problems.push(...derivedProblems(property, `${pointer}/properties/${name}`));
  }
  if (Object.hasOwn(schema, "items")) {
    problems.push(...derivedProblems(schema["items"] as SchemaNode, `${pointer}/items`));
  }
  return problems;
};

describe("derived schema keyword guard", () => {
  it("covers every derived schema", () => {
    expect(derived).toHaveLength(36 + 48);
  });

  it("compiles every derived schema with the internal engine", () => {
    expect(compileFailures(derived)).toEqual([]);
  });

  it("uses closed objects and no annotation, definition or reference", () => {
    const problems = derived.flatMap(([path, schema]) =>
      derivedProblems(schema as SchemaNode).map((problem) => `${path} ${problem}`),
    );
    expect(problems).toEqual([]);
  });

  it.each(["description", "title", "id", "definitions", "$ref", "minItems", "$schema"])(
    "reports a nested %s keyword, but not a property of that name",
    (key) => {
      const closed = { type: "object", properties: {}, additionalProperties: false };
      const named = { ...closed, properties: { [key]: { type: "string" } } };
      const nested = { type: "array", items: { ...closed, [key]: "x" } };
      expect(derivedProblems(named)).toEqual([]);
      expect(derivedProblems({ ...closed, properties: { list: nested } })).toEqual([
        `#/properties/list/items: ${key}`,
      ]);
    },
  );

  it("reports an object that accepts additional properties", () => {
    expect(derivedProblems({ type: "object", properties: {} })).toEqual(["#: open object"]);
  });

  it.each([
    ["an empty schema", {}, ["no type", "not an object"]],
    [
      "properties without a type",
      { properties: {} },
      ["no type", "not an object", "properties outside an object"],
    ],
    ["a list of types", { type: ["object"] }, ["no type", "not an object"]],
    ["a primitive", { type: "string" }, ["not an object"]],
    [
      "an object without properties",
      { type: "object", additionalProperties: false },
      ["no properties"],
    ],
  ])("reports %s at the root", (_name, schema, problems) => {
    expect(derivedProblems(schema)).toEqual(problems.map((problem) => `#: ${problem}`));
  });

  it.each([
    ["an empty schema", {}, ["no type"]],
    ["properties without a type", { properties: {} }, ["no type", "properties outside an object"]],
    [
      "an object without properties",
      { type: "object", additionalProperties: false },
      ["no properties"],
    ],
    ["an open object", { type: "object", properties: {} }, ["open object"]],
    ["an array without items", { type: "array" }, ["no items"]],
    [
      "a primitive with items",
      { type: "string", items: { type: "string" } },
      ["items outside an array"],
    ],
  ])("reports %s below the root", (_name, schema, problems) => {
    const closed = { type: "object", additionalProperties: false };
    expect(derivedProblems({ ...closed, properties: { a: schema } })).toEqual(
      problems.map((problem) => `#/properties/a: ${problem}`),
    );
    expect(
      derivedProblems({ ...closed, properties: { a: { type: "array", items: schema } } }),
    ).toEqual(problems.map((problem) => `#/properties/a/items: ${problem}`));
  });
});

const { rules } = JSON.parse(
  readFileSync(new URL("../../../normative/legacy-divergences.json", import.meta.url), "utf8"),
) as {
  readonly rules: readonly { readonly id: string; readonly schema: JsonSchemaDocument }[];
};

describe("specification divergence keyword guard", () => {
  // The rules name no draft: OCPP 1.2 and 1.5 use the one of the derived schemas.
  const compiler = createSchemaCompiler({ defaultDraft: "draft-04" });

  it("covers every rule", () => {
    expect(rules).toHaveLength(25 + 21);
  });

  it("compiles every rule with the internal engine", () => {
    const failures = rules.flatMap(({ id, schema }) => {
      try {
        compiler.compile(schema);
        return [];
      } catch (error) {
        return [`${id}: ${String(error)}`];
      }
    });
    expect(failures).toEqual([]);
  });

  it("refuses a rule carrying an unsupported keyword", () => {
    const schema = { properties: { idTag: { minLength: 1 } } };
    expect(() => compiler.compile(schema)).toThrow(/minLength.*#\/properties\/idTag/);
  });
});
