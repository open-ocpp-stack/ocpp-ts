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
  /**
   * `"ignore"` leaves every `format` keyword unevaluated; an unknown format is
   * still refused at compile time. Default `"check"`.
   */
  readonly formats?: FormatPolicy;
  /**
   * Deepest instance nesting level that is validated, the root being level 0.
   * An object or array nested deeper is not descended into and yields one
   * `maxDepth` issue at its pointer. Positive integer, default
   * 64; the precise threshold is revisited by a later
   * hardening issue.
   */
  readonly maxDepth?: number;
  /**
   * Number of issues after which validation stops; the issue list then ends
   * with one extra `maxIssues` issue at the root. Positive integer, default
   * 100; the precise threshold is revisited by a later
   * hardening issue.
   */
  readonly maxIssues?: number;
}

/** Whether `format` keywords are evaluated. */
type FormatPolicy = "check" | "ignore";

/** Default {@link SchemaCompilerOptions.maxDepth}. */
export const DEFAULT_MAX_DEPTH = 64;
/** Default {@link SchemaCompilerOptions.maxIssues}. */
export const DEFAULT_MAX_ISSUES = 100;

function positiveInteger(name: string, value: number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError(`Option ${name} must be a positive integer, got ${String(value)}`);
  }
  return value;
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

/**
 * Creates a compiler with its own cache; compilers share no state.
 *
 * @throws TypeError when `maxDepth` or `maxIssues` is not a positive integer,
 * or `formats` is neither `"check"` nor `"ignore"`.
 */
export function createSchemaCompiler(options: SchemaCompilerOptions = {}): SchemaCompiler {
  const limits = {
    maxDepth: positiveInteger("maxDepth", options.maxDepth, DEFAULT_MAX_DEPTH),
    maxIssues: positiveInteger("maxIssues", options.maxIssues, DEFAULT_MAX_ISSUES),
  };
  const formats = options.formats === undefined ? "check" : options.formats;
  if (formats !== "check" && formats !== "ignore") {
    throw new TypeError(`formats must be "check" or "ignore", got ${JSON.stringify(formats)}`);
  }
  const cache = new WeakMap<object, SchemaValidator>();
  return {
    compile(schema) {
      if (typeof schema === "object" && schema !== null) {
        const cached = cache.get(schema);
        if (cached !== undefined) {
          return cached;
        }
      }
      const validator = compileDocument(
        schema,
        (root) => selectDraft(root, options.defaultDraft),
        limits,
        formats === "check",
      );
      cache.set(schema as object, validator);
      return validator;
    },
  };
}
