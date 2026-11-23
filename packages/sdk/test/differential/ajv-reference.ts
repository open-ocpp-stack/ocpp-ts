// Reference validator of the differential test: Ajv standalone code, compiled
// per document. Development only, never imported by the SDK. This module has
// no relative import, so that scripts/benchmark-json-schema.mjs can load it.
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";

import ajvModule from "ajv";
import type { ErrorObject, Options, ValidateFunction } from "ajv";
import ajvDraft04Module from "ajv-draft-04";
import ajvFormatsModule from "ajv-formats";
import standaloneModule from "ajv/dist/standalone/index.js";

export type Draft = "draft-04" | "draft-06";

const require = createRequire(import.meta.url);
const draft06MetaSchema = require("ajv/dist/refs/json-schema-draft-06.json") as object;

/** Notices Ajv logs on purpose; any other one fails the compilation. */
const EXPECTED_NOTICES: readonly RegExp[] = [
  // The OCA schemas set `additionalItems` next to an object `items`, where JSON Schema ignores it.
  /^strict mode: "additionalItems" is ignored when "items" is not an array of schemas$/,
  // Deprecated since draft-2019-09, required by the two drafts compared here.
  /^DEPRECATED: option ignoreKeywordsWithRef\./,
  /^\$ref: keywords ignored in schema at path /,
];

function options(overrides: Options): Options {
  return {
    code: { source: true },
    // Report unknown keywords and formats instead of skipping them...
    strict: true,
    // ...with two style rules off: OCA schemas put `additionalProperties` next
    // to `type: string`, and the targeted cases assert without a `type`.
    strictTypes: false,
    strictRequired: false,
    // `log` hands notices to the logger below, which throws on an unexpected one.
    strictSchema: "log",
    logger: {
      log: () => {},
      warn: (message: unknown) => {
        if (!EXPECTED_NOTICES.some((notice) => notice.test(String(message))))
          throw new Error(String(message));
      },
      error: (message: unknown) => {
        throw new Error(String(message));
      },
    },
    // The engine collects every issue; a disagreement must explain all of them.
    allErrors: true,
    // Ajv's default compares the binary quotient with an integer, which refuses
    // 3228 of the 10001 tenths between 0 and 1000 (0.3, 0.7...).
    multipleOfPrecision: 10,
    // Draft-04 and draft-06 ignore the siblings of $ref; Ajv 8 does not by default.
    ignoreKeywordsWithRef: true,
    // JSON objects have own properties only: `toString` is not a present property.
    ownProperties: true,
    ...overrides,
  };
}

/** The draft a vendored document declares; Ajv is picked accordingly. */
export function declaredDraft(schema: { readonly $schema?: unknown }): Draft {
  const declared = String(schema.$schema);
  const match = /^http:\/\/json-schema\.org\/(draft-0[46])\/schema#?$/.exec(declared);
  if (match === null) throw new Error(`Unsupported $schema ${declared}`);
  return match[1] as Draft;
}

/** Standalone CommonJS source, from a new Ajv instance so that documents share no state. */
export function standaloneCode(schema: object, draft: Draft, overrides: Options = {}): string {
  const Ajv = draft === "draft-04" ? ajvDraft04Module.default : ajvModule.default;
  const ajv = new Ajv(options(overrides));
  if (draft === "draft-06") ajv.addMetaSchema(draft06MetaSchema);
  ajvFormatsModule.default(ajv, { mode: "full" });
  // Annotations of the 2.x schemas.
  ajv.addVocabulary(["javaType", "comment"]);
  const document = { ...schema, $schema: `http://json-schema.org/${draft}/schema#` };
  return standaloneModule.default(ajv, ajv.compile(document));
}

/** Evaluates standalone code; its `require` calls reach Ajv's runtime helpers and formats. */
export function loadStandalone(code: string): ValidateFunction {
  const module = { exports: {} as unknown };
  compileFunction(code, ["module", "exports", "require"])(module, module.exports, require);
  return module.exports as ValidateFunction;
}

/** A validator returning every error Ajv reports, `[]` when the instance is valid. */
export function compileReference(
  schema: object,
  draft: Draft,
  overrides: Options = {},
): (instance: unknown) => readonly ErrorObject[] {
  const validate = loadStandalone(standaloneCode(schema, draft, overrides));
  return (instance) => (validate(instance) ? [] : (validate.errors ?? []));
}
