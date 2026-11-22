/**
 * Internal JSON Schema subset engine.
 *
 * Interprets a closed subset of JSON Schema draft-04 and draft-06 without
 * `eval` or `new Function`: each schema compiles to a tree of closures. The
 * module imports nothing outside its own folder so that it can later be
 * extracted into a package of its own.
 *
 * @packageDocumentation
 */
import { compileDocument } from "./compile.js";
import type { SchemaIssue, SchemaResult, SchemaValidator } from "./compile.js";

export type { SchemaIssue, SchemaResult, SchemaValidator };

/** JSON Schema drafts accepted by the compiler. */
type SchemaDraft = "draft-04" | "draft-06";

export interface SchemaCompilerOptions {
  /** Draft assumed for a schema document without `$schema`. */
  readonly defaultDraft?: SchemaDraft;
}

export interface SchemaCompiler {
  /**
   * Compiles a schema document into a validator.
   *
   * The whole document is checked up front, unreferenced `definitions`
   * included: any keyword or keyword value outside the supported subset is a
   * programmer error and throws a `TypeError`. Validators never throw on an
   * invalid instance; they collect every issue instead.
   *
   * The draft comes from the document's `$schema`
   * (`http://json-schema.org/draft-04/schema` or
   * `http://json-schema.org/draft-06/schema`, with or without a trailing `#`),
   * else from {@link SchemaCompilerOptions.defaultDraft}. Both drafts behave
   * identically within this subset: it has no boolean schemas and no
   * exclusive bounds, the two places where they differ.
   *
   * Validators are cached by schema object identity, per compiler.
   */
  compile(schema: unknown): SchemaValidator;
}

const DRAFTS: Readonly<Record<string, SchemaDraft>> = {
  "http://json-schema.org/draft-04/schema": "draft-04",
  "http://json-schema.org/draft-04/schema#": "draft-04",
  "http://json-schema.org/draft-06/schema": "draft-06",
  "http://json-schema.org/draft-06/schema#": "draft-06",
};

function selectDraft(schema: object, defaultDraft: SchemaDraft | undefined): SchemaDraft {
  if (!Object.hasOwn(schema, "$schema")) {
    if (defaultDraft === undefined) {
      throw new TypeError("Schema has no $schema and the compiler has no defaultDraft");
    }
    return defaultDraft;
  }
  const declared: unknown = (schema as Record<string, unknown>)["$schema"];
  const draft =
    typeof declared === "string" && Object.hasOwn(DRAFTS, declared) ? DRAFTS[declared] : undefined;
  if (draft === undefined) {
    throw new TypeError(`Unsupported $schema ${JSON.stringify(declared)} at #/$schema`);
  }
  return draft;
}

/** Creates a compiler with its own cache; compilers share no state. */
export function createSchemaCompiler(options: SchemaCompilerOptions = {}): SchemaCompiler {
  const cache = new WeakMap<object, SchemaValidator>();
  return {
    compile(schema) {
      if (typeof schema === "object" && schema !== null) {
        const cached = cache.get(schema);
        if (cached !== undefined) {
          return cached;
        }
      }
      const validator = compileDocument(schema, (root) => selectDraft(root, options.defaultDraft));
      cache.set(schema as object, validator);
      return validator;
    },
  };
}
