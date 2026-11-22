import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaCompiler } from "../src/json-schema/index.js";

/*
 * Runs the vendored subset of the official JSON-Schema-Test-Suite
 * (fixtures/json-schema-test-suite, see its manifest.json) against the engine.
 * Every group compiles and every case matches its `valid` flag, except the
 * groups and cases listed in EXCLUSIONS.
 */

const suiteRoot = fileURLToPath(new URL("./fixtures/json-schema-test-suite/", import.meta.url));

interface Manifest {
  readonly repository: string;
  readonly commit: string;
  readonly license: string;
  readonly files: Readonly<Record<string, string>>;
}

interface SuiteCase {
  readonly description: string;
  readonly data: unknown;
  readonly valid: boolean;
}

interface SuiteGroup {
  readonly description: string;
  readonly schema: unknown;
  readonly tests: readonly SuiteCase[];
}

/**
 * - `unsupported:` (group level): the schema uses a keyword or form outside
 *   the subset, so `compile` must throw a `TypeError`.
 * - `divergent:` (case level): the engine deliberately reads the case
 *   differently; the case is skipped with the reason as its title.
 * - `engine-bug:` (group or case level): a known engine defect, skipped until
 *   it is fixed.
 */
interface Exclusion {
  readonly file: string;
  readonly group: string;
  readonly test?: string;
  readonly reason: `unsupported: ${string}` | `divergent: ${string}` | `engine-bug: ${string}`;
}

const unsupported = (
  file: string,
  reason: `unsupported: ${string}`,
  ...groups: readonly string[]
): readonly Exclusion[] => groups.map((group) => ({ file, group, reason }));

const D4 = "tests/draft4/";
const D6 = "tests/draft6/";

const EXCLUSIONS: readonly Exclusion[] = [
  ...unsupported(
    D4 + "additionalProperties.json",
    "unsupported: patternProperties",
    "additionalProperties being false does not allow other properties",
    "non-ASCII pattern with additionalProperties",
  ),
  ...unsupported(
    D4 + "additionalProperties.json",
    "unsupported: additionalProperties as a schema",
    "additionalProperties with schema",
    "additionalProperties can exist by itself",
    "additionalProperties with null valued instance properties",
  ),
  ...unsupported(
    D4 + "additionalProperties.json",
    "unsupported: allOf",
    "additionalProperties does not look in applicators",
  ),
  ...unsupported(
    D4 + "definitions.json",
    "unsupported: remote $ref",
    "validate definition against metaschema",
  ),
  ...unsupported(
    D4 + "enum.json",
    "unsupported: $comment",
    "characters with the same visual representation but different codepoint",
    "characters with the same visual representation, but different number of codepoints",
  ),
  ...unsupported(
    D4 + "items.json",
    "unsupported: array items",
    "an array of schemas for items",
    "items and subitems",
    "array-form items with null instance elements",
  ),
  ...unsupported(D4 + "items.json", "unsupported: type null", "items with null instance elements"),
  ...unsupported(
    D4 + "maximum.json",
    "unsupported: exclusiveMaximum",
    "maximum validation (explicit false exclusivity)",
    "exclusiveMaximum validation",
  ),
  ...unsupported(
    D4 + "minimum.json",
    "unsupported: exclusiveMinimum",
    "minimum validation (explicit false exclusivity)",
    "exclusiveMinimum validation",
  ),
  ...unsupported(
    D4 + "properties.json",
    "unsupported: patternProperties",
    "properties, patternProperties, additionalProperties interaction",
  ),
  ...unsupported(
    D4 + "properties.json",
    "unsupported: type null",
    "properties with null valued instance properties",
  ),
  ...unsupported(
    D4 + "ref.json",
    "unsupported: $ref other than #/definitions/<name>",
    "root pointer ref",
    "relative pointer ref to object",
  ),
  ...unsupported(D4 + "ref.json", "unsupported: array items", "relative pointer ref to array"),
  ...unsupported(
    D4 + "ref.json",
    "unsupported: allOf",
    "nested refs",
    "$ref prevents a sibling id from changing the base uri",
    "Location-independent identifier",
    "Location-independent identifier with base URI change in subschema",
    "id must be resolved against nearest parent, not just immediate parent",
    "id with file URI still resolves pointers - *nix",
    "id with file URI still resolves pointers - windows",
    "empty tokens in $ref json-pointer",
  ),
  ...unsupported(D4 + "ref.json", "unsupported: remote $ref", "remote ref, containing refs itself"),
  ...unsupported(
    D4 + "ref.json",
    "unsupported: $ref resolved against id",
    "Recursive references between schemas",
  ),
  ...unsupported(
    D4 + "type.json",
    "unsupported: type null",
    "null type matches only the null object",
  ),
  ...unsupported(
    D4 + "type.json",
    "unsupported: type as an array",
    "multiple types can be specified in an array",
    "type as array with one item",
    "type: array or object",
    "type: array, object or null",
  ),

  ...unsupported(
    D6 + "additionalProperties.json",
    "unsupported: patternProperties",
    "additionalProperties being false does not allow other properties",
    "non-ASCII pattern with additionalProperties",
  ),
  ...unsupported(
    D6 + "additionalProperties.json",
    "unsupported: additionalProperties as a schema",
    "additionalProperties with schema",
    "additionalProperties can exist by itself",
    "additionalProperties with null valued instance properties",
  ),
  ...unsupported(
    D6 + "additionalProperties.json",
    "unsupported: allOf",
    "additionalProperties does not look in applicators",
  ),
  ...unsupported(
    D6 + "definitions.json",
    "unsupported: remote $ref",
    "validate definition against metaschema",
  ),
  ...unsupported(
    D6 + "enum.json",
    "unsupported: $comment",
    "characters with the same visual representation, but different number of codepoints",
  ),
  ...unsupported(
    D6 + "items.json",
    "unsupported: array items",
    "an array of schemas for items",
    "items and subitems",
    "array-form items with null instance elements",
  ),
  ...unsupported(
    D6 + "items.json",
    "unsupported: boolean schemas",
    "items with boolean schema (true)",
    "items with boolean schema (false)",
    "items with boolean schemas",
  ),
  ...unsupported(
    D6 + "items.json",
    "unsupported: type null",
    "single-form items with null instance elements",
  ),
  ...unsupported(
    D6 + "properties.json",
    "unsupported: patternProperties",
    "properties, patternProperties, additionalProperties interaction",
  ),
  ...unsupported(
    D6 + "properties.json",
    "unsupported: boolean schemas",
    "properties with boolean schema",
  ),
  ...unsupported(
    D6 + "properties.json",
    "unsupported: type null",
    "properties with null valued instance properties",
  ),
  ...unsupported(
    D6 + "ref.json",
    "unsupported: $ref other than #/definitions/<name>",
    "root pointer ref",
    "relative pointer ref to object",
    "URN base URI with URN and JSON pointer ref",
    "URN base URI with URN and anchor ref",
  ),
  ...unsupported(D6 + "ref.json", "unsupported: array items", "relative pointer ref to array"),
  ...unsupported(
    D6 + "ref.json",
    "unsupported: allOf",
    "nested refs",
    "$ref prevents a sibling $id from changing the base uri",
    "$ref to boolean schema true",
    "$ref to boolean schema false",
    "Location-independent identifier",
    "Reference an anchor with a non-relative URI",
    "Location-independent identifier with base URI change in subschema",
    "refs with relative uris and defs",
    "relative refs with absolute uris and defs",
    "ref with absolute-path-reference",
    "$id with file URI still resolves pointers - *nix",
    "$id with file URI still resolves pointers - windows",
    "empty tokens in $ref json-pointer",
  ),
  ...unsupported(D6 + "ref.json", "unsupported: remote $ref", "remote ref, containing refs itself"),
  ...unsupported(
    D6 + "ref.json",
    "unsupported: $ref resolved against $id",
    "Recursive references between schemas",
  ),
  ...unsupported(
    D6 + "ref.json",
    "unsupported: $comment",
    "simple URN base URI with $ref via the URN",
    "simple URN base URI with JSON pointer",
    "URN base URI with NSS",
    "URN base URI with r-component",
    "URN base URI with q-component",
  ),
  ...unsupported(
    D6 + "type.json",
    "unsupported: type null",
    "null type matches only the null object",
  ),
  ...unsupported(
    D6 + "type.json",
    "unsupported: type as an array",
    "multiple types can be specified in an array",
    "type as array with one item",
    "type: array or object",
    "type: array, object or null",
  ),
];

const DRAFTS = {
  "tests/draft4/": "draft-04",
  "tests/draft6/": "draft-06",
} as const;

const read = (path: string): Buffer => readFileSync(join(suiteRoot, path));
const manifest = JSON.parse(read("manifest.json").toString("utf8")) as Manifest;
const vendored = readdirSync(suiteRoot, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(suiteRoot, join(entry.parentPath, entry.name)).split(sep).join("/"))
  .filter((path) => path !== "manifest.json")
  .sort();

describe("vendored JSON-Schema-Test-Suite", () => {
  it("pins an MIT-licensed commit", () => {
    expect(manifest.repository).toBe("https://github.com/json-schema-org/JSON-Schema-Test-Suite");
    expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.license).toBe("MIT");
  });

  it("lists exactly the vendored files", () => {
    expect(Object.keys(manifest.files).sort()).toEqual(vendored);
  });

  it.each(vendored)("keeps %s byte-for-byte", (path) => {
    expect(createHash("sha256").update(read(path)).digest("hex")).toBe(manifest.files[path]);
  });
});

const used = new Set<Exclusion>();
const compilers = new Map<string, SchemaCompiler>();

for (const file of vendored.filter((path) => path.endsWith(".json"))) {
  const directory = Object.keys(DRAFTS).find((prefix) => file.startsWith(prefix));
  if (directory === undefined) {
    throw new Error(`No draft for vendored file ${file}`);
  }
  let compiler = compilers.get(directory);
  if (compiler === undefined) {
    compiler = createSchemaCompiler({ defaultDraft: DRAFTS[directory as keyof typeof DRAFTS] });
    compilers.set(directory, compiler);
  }
  const suiteCompiler = compiler;
  const groups = JSON.parse(read(file).toString("utf8")) as readonly SuiteGroup[];

  describe(file, () => {
    for (const group of groups) {
      const excluded = EXCLUSIONS.filter(
        (entry) => entry.file === file && entry.group === group.description,
      );
      const groupLevel = excluded.find((entry) => entry.test === undefined);
      describe(group.description, () => {
        if (groupLevel !== undefined) {
          used.add(groupLevel);
          if (groupLevel.reason.startsWith("unsupported: ")) {
            it(`rejects the schema at compile time (${groupLevel.reason})`, () => {
              expect(() => suiteCompiler.compile(group.schema)).toThrow(TypeError);
            });
          } else {
            it.skip(groupLevel.reason, () => {});
          }
          return;
        }
        for (const suiteCase of group.tests) {
          const caseLevel = excluded.find((entry) => entry.test === suiteCase.description);
          if (caseLevel !== undefined) {
            used.add(caseLevel);
            it.skip(`${suiteCase.description} (${caseLevel.reason})`, () => {});
            continue;
          }
          it(suiteCase.description, () => {
            expect(suiteCompiler.compile(group.schema)(suiteCase.data).ok).toBe(suiteCase.valid);
          });
        }
      });
    }
  });
}

describe("exclusion table", () => {
  it("matches a vendored group or case with every entry", () => {
    expect(EXCLUSIONS.filter((entry) => !used.has(entry))).toEqual([]);
  });

  it("keeps unsupported entries at group level and divergent entries at case level", () => {
    for (const entry of EXCLUSIONS) {
      if (entry.reason.startsWith("unsupported: ")) {
        expect(entry.test).toBeUndefined();
      }
      if (entry.reason.startsWith("divergent: ")) {
        expect(entry.test).toBeDefined();
      }
    }
  });
});
