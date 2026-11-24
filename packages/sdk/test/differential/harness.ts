// What the differential tests share: the schema files, both validators and the
// comparison of their verdicts.
import { readFileSync } from "node:fs";

import { createSchemaCompiler } from "../../src/json-schema/index.js";
import type { SchemaIssue } from "../../src/json-schema/index.js";
import { compileReference } from "./ajv-reference.js";
import type { Draft } from "./ajv-reference.js";
import { describeDisagreement, disagreement, explanationsOf } from "./compare.js";
import type { Objection, Validator } from "./compare.js";
import { EXPLAINED } from "./explained.js";

interface SchemaFile {
  readonly path: string;
  readonly version: string;
}

const repository = new URL("../../../../", import.meta.url);
export const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, repository), "utf8"));
/** Every vendored and derived schema, as the manifests list them. */
export const files = ["schemas", "derived-schemas"].flatMap(
  (directory) =>
    (
      readJson(`packages/sdk/${directory}/manifest.json`) as {
        readonly files: readonly SchemaFile[];
      }
    ).files,
);

export const compileEngine = (schema: object, draft: Draft) => {
  const validate = createSchemaCompiler({ defaultDraft: draft }).compile(schema);
  return (instance: unknown): readonly SchemaIssue[] => {
    const result = validate(instance);
    return result.ok ? [] : result.error;
  };
};

/** Verdict counts and unexplained disagreements of both validators over `instances`. */
export function run(engine: Validator, ajv: Validator, instances: Iterable<unknown>) {
  const counts = { valid: 0, invalid: 0 };
  const failures: string[] = [];
  const explainedIds = new Set<string>();
  const verdicts: string[] = [];
  for (const instance of instances) {
    const engineIssues = engine(instance);
    const ajvIssues = ajv(instance);
    counts[engineIssues.length === 0 ? "valid" : "invalid"] += 1;
    verdicts.push(`engine ${engineIssues.length === 0}, ajv ${ajvIssues.length === 0}`);
    const found = disagreement(instance, engineIssues, ajvIssues);
    if (found === undefined) continue;
    const unexplained: Objection[] = [];
    for (const objection of found.objections) {
      const entries = explanationsOf(found.accepts, objection, EXPLAINED);
      if (entries.length === 0) unexplained.push(objection);
      for (const { id } of entries) explainedIds.add(id);
    }
    if (unexplained.length > 0) failures.push(describeDisagreement(found, unexplained));
  }
  return { counts, failures, verdicts, explainedIds: [...explainedIds].sort() };
}

export const compare = (schema: object, draft: Draft, instances: Iterable<unknown>) =>
  run(compileEngine(schema, draft), compileReference(schema, draft), instances);
