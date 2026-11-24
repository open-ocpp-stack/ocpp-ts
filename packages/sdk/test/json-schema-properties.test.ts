// Property test of the in-house JSON Schema engine against Ajv standalone
// (#97): the same comparison as json-schema-differential.test.ts, which stays
// the exhaustive one, on random and combined mutations.
import fc from "fast-check";
import { describe, expect, it, vi } from "vite-plus/test";

import { DEFAULT_MAX_ISSUES } from "../src/json-schema/index.js";
import { compileReference, declaredDraft } from "./differential/ajv-reference.js";
import { instances } from "./differential/generator.js";
import { compileEngine, files, readJson, run } from "./differential/harness.js";
import type { SchemaNode } from "./differential/instances.js";
import { PROPERTY_TEST_TIMEOUT, assertProperty, propertySettings } from "./property-settings.js";

vi.setConfig({ testTimeout: PROPERTY_TEST_TIMEOUT });

/** Runs per schema, on average: each run picks a schema of the version. */
const RUNS_PER_SCHEMA = 40;

const families = ["valid", "mutated", "arbitrary"] as const;

/** Both validators and the generators of one schema, compiled when a run first needs them. */
function subject(path: string) {
  const schema = readJson(path) as SchemaNode & { readonly $schema?: unknown };
  const draft = declaredDraft(schema);
  return {
    engine: compileEngine(schema, draft),
    ajv: compileReference(schema, draft),
    generators: instances(schema),
  };
}
const subjects = new Map<string, ReturnType<typeof subject>>();
function subjectOf(path: string) {
  const known = subjects.get(path) ?? subject(path);
  subjects.set(path, known);
  return known;
}

const family = fc.oneof(
  { arbitrary: fc.constant(families[0]), weight: 3 },
  { arbitrary: fc.constant(families[1]), weight: 6 },
  { arbitrary: fc.constant(families[2]), weight: 1 },
);

describe("engine and Ajv verdicts", () => {
  for (const version of new Set(files.map((file) => file.version))) {
    const paths = files.filter((file) => file.version === version).map(({ path }) => path);

    it(`agree on random OCPP ${version} payloads`, () => {
      const seen = new Set<string>();
      const counts = { valid: 0, invalid: 0 };
      const property = fc.property(
        fc.tuple(fc.constantFrom(...paths), family).chain(([path, kind]) =>
          fc.record({
            schema: fc.constant(path),
            instance: subjectOf(path).generators[kind],
          }),
        ),
        ({ schema, instance }) => {
          const { engine, ajv } = subjectOf(schema);
          const result = run(engine, ajv, [instance]);
          if (result.failures.length > 0) throw new Error(result.failures.join("\n"));
          // Near the engine bounds, the verdicts would compare a bound instead of the schema.
          const bounded = engine(instance).length < DEFAULT_MAX_ISSUES;
          if (!bounded) throw new Error("The generator reaches the engine bounds");
          seen.add(schema);
          counts.valid += result.counts.valid;
          counts.invalid += result.counts.invalid;
        },
      );
      const settings = propertySettings();
      assertProperty(property, RUNS_PER_SCHEMA * paths.length, settings);

      // A replay runs a few instances on purpose, so it cannot cover everything.
      if (settings.path !== undefined || settings.numRuns !== undefined) return;
      expect([...seen].sort()).toEqual([...paths].sort());
      expect(counts.valid).toBeGreaterThan(paths.length);
      expect(counts.invalid).toBeGreaterThan(paths.length);
    });
  }
});

describe("generator", () => {
  it("refuses a schema it does not support", () => {
    expect(() => instances({ minLength: 1 } as SchemaNode)).toThrow(/minLength at #/);
    expect(() => instances({ type: "string", format: "email" })).toThrow(/email/);
    expect(() => instances({ type: "null" })).toThrow(/null/);
  });

  it("reaches the length limit in code points, with astral characters and lone surrogates", () => {
    const { valid, mutated } = instances({ type: "string", maxLength: 2500 });
    const sample = (arbitrary: fc.Arbitrary<unknown>) =>
      fc
        .sample(arbitrary, { seed: 97, numRuns: 2000 })
        .filter((value) => typeof value === "string")
        .map((value) => ({ value, length: [...value].length }));
    const atLimit = sample(valid).filter(({ length }) => length === 2500);
    expect(atLimit.some(({ value }) => value.length >= 2 * 2490)).toBe(true);
    expect(atLimit.some(({ value }) => /\p{Surrogate}/u.test(value))).toBe(true);
    const lengths = new Set(sample(mutated).map(({ length }) => length));
    for (const length of [2499, 2500, 2501]) expect(lengths).toContain(length);
  });
});
