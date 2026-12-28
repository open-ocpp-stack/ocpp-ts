import { FORMATS } from "./formats.js";

/** One validation failure, located in both the instance and the schema. */
export interface SchemaIssue {
  /** RFC 6901 JSON Pointer to the failing instance node, `""` for the root. */
  readonly instancePath: string;
  /** `#` followed by an RFC 6901 pointer to the failing keyword, after `$ref` resolution. */
  readonly schemaPath: string;
  readonly keyword: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** Same shape as the SDK's `Result<unknown, readonly SchemaIssue[]>`, kept local to stay standalone. */
export type SchemaResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: readonly SchemaIssue[] };

export type SchemaValidator = (instance: unknown) => SchemaResult;

/** Resource bounds of one compiled document, validated by the caller. */
export interface ValidationLimits {
  readonly maxDepth: number;
  readonly maxIssues: number;
}

/** Mutable state of one validation run; `stopped` is set once an issue past `maxIssues` arrives. */
interface ValidationState {
  readonly issues: SchemaIssue[];
  readonly maxIssues: number;
  stopped: boolean;
  /** The reference tokens from the root to the node being checked, joined for an issue only. */
  readonly path: (string | number)[];
}

/** `depth` is the nesting level of `instance`, 0 for the root. */
type Check = (instance: unknown, state: ValidationState, depth: number) => void;
type SchemaObject = Readonly<Record<string, unknown>>;

interface DocumentContext {
  readonly root: SchemaObject;
  readonly definitions: Map<string, Check>;
  readonly maxDepth: number;
  /** Whether a `format` keyword is evaluated; it is still checked as a keyword. */
  readonly checkFormats: boolean;
}

const KEYWORDS = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "enum",
  "items",
  "minItems",
  "maxItems",
  "maxLength",
  "minimum",
  "maximum",
  "multipleOf",
  "format",
  "$ref",
  "definitions",
]);
// Annotations accepted and ignored in both drafts; `javaType` and `comment`
// appear in schemas produced by common code generators.
const ANNOTATIONS = new Set([
  "id",
  "$id",
  "title",
  "description",
  "comment",
  "javaType",
  "default",
]);
const KNOWN = new Set([...KEYWORDS, ...ANNOTATIONS, "$schema", "additionalItems"]);
const ROOT_ONLY = new Set(["$schema", "id", "$id"]);
const DEFINITIONS_PREFIX = "#/definitions/";

const isObjectValue = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isReference = (value: unknown): boolean => typeof value === "object" && value !== null;

const TYPES: Readonly<Record<string, (value: unknown) => boolean>> = {
  object: (value) => isPlainObject(value),
  string: (value) => typeof value === "string",
  integer: (value) => Number.isInteger(value),
  number: (value) => typeof value === "number" && Number.isFinite(value),
  array: (value) => Array.isArray(value),
  boolean: (value) => typeof value === "boolean",
};

const escapeToken = (token: string): string => token.replaceAll("~", "~0").replaceAll("/", "~1");

function isPlainObject(value: unknown): value is SchemaObject {
  if (!isObjectValue(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/** Length in Unicode code points; a lone surrogate counts as one. */
function codePointLength(value: string): number {
  let length = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) index += 1;
    }
    length += 1;
  }
  return length;
}

/**
 * `multipleOf` rule. Two integers are compared with `%` on their binary values,
 * which beyond 2^53 may differ from the JSON text: `1e23` is refused under 10.
 * Otherwise the quotient `q = value / divisor` must be finite and
 * `|q - round(q)| <= 4 * Number.EPSILON * |q|`, a deliberate tolerance that
 * absorbs binary rounding (`0.3 / 0.1`). It refuses `100000000000.05 / 0.1`,
 * but a non-multiple within the tolerance passes (`1000000.0000000002 / 0.1`).
 * Two limits of the quotient: from 2^49 the tolerance reaches 0.5, so every
 * finite quotient passes; and a quotient that overflows to `Infinity` is
 * refused, exact multiple or not. ADR 0004 gives the reason for the tolerance;
 * the limits have none of their own, and #146 decides on them.
 */
function isMultipleOf(value: number, divisor: number): boolean {
  if (Number.isInteger(value) && Number.isInteger(divisor)) {
    return value % divisor === 0;
  }
  const quotient = value / divisor;
  return (
    Number.isFinite(quotient) &&
    Math.abs(quotient - Math.round(quotient)) <= 4 * Number.EPSILON * Math.abs(quotient)
  );
}

function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => jsonEqual(item, right[index]))
    );
  }
  if (!isObjectValue(left) || !isObjectValue(right)) {
    return false;
  }
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]))
  );
}

/**
 * Name of the definition a `$ref` points at. Per RFC 6901 §6 the URI fragment
 * is percent-decoded first, then split on `/` and unescaped (`~1` then `~0`),
 * so `%2F` separates tokens and `%7E1` means `/`.
 */
function definitionName(ref: unknown, pointer: string): string {
  const encoded =
    typeof ref === "string" && ref.startsWith(DEFINITIONS_PREFIX)
      ? ref.slice(DEFINITIONS_PREFIX.length)
      : undefined;
  let token: string | undefined;
  try {
    token = encoded === undefined ? undefined : decodeURIComponent(encoded);
  } catch {
    throw new TypeError(`Malformed $ref ${JSON.stringify(ref)} at ${pointer}`);
  }
  if (token === undefined || !/^(?:[^/~]|~[01])*$/.test(token)) {
    throw new TypeError(
      `Unsupported $ref ${JSON.stringify(ref)} at ${pointer}: only #/definitions/<name> is allowed`,
    );
  }
  return token.replaceAll("~1", "/").replaceAll("~0", "~");
}

/** Deep copy of a JSON value, frozen so issue params cannot alter the compiled schema. */
function frozenCopy(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(value.map(frozenCopy));
  }
  if (isObjectValue(value)) {
    return Object.freeze(
      Object.fromEntries(Object.entries(value).map(([key, item]) => [key, frozenCopy(item)])),
    );
  }
  return value;
}

/**
 * Records an issue. An issue arriving once `maxIssues` are recorded is dropped,
 * replaced by one `maxIssues` issue at the root, and stops the run.
 */
function fail(
  state: ValidationState,
  schemaPath: string,
  keyword: string,
  params: SchemaIssue["params"],
): void {
  if (state.stopped) return;
  if (state.issues.length >= state.maxIssues) {
    state.issues.push({
      instancePath: "",
      schemaPath: "#",
      keyword: "maxIssues",
      params: { limit: state.maxIssues },
    });
    state.stopped = true;
    return;
  }
  const instancePath = state.path.map((token) => `/${escapeToken(String(token))}`).join("");
  state.issues.push({ instancePath, schemaPath, keyword, params });
}

function compileNode(schema: unknown, pointer: string, context: DocumentContext): Check {
  if (!isPlainObject(schema)) {
    throw new TypeError(`Schema at ${pointer} must be a plain object`);
  }
  const isRoot = schema === context.root;
  for (const key of Object.keys(schema)) {
    // A nested `id` / `$id` would change the base URI `$ref` resolves against;
    // only the root one is accepted, as an annotation.
    if (ROOT_ONLY.has(key) && !isRoot) {
      throw new TypeError(`Keyword "${key}" is only allowed at the root, found at ${pointer}`);
    }
    if (!KNOWN.has(key)) {
      throw new TypeError(`Unsupported keyword "${key}" at ${pointer}`);
    }
  }
  const has = (keyword: string) => Object.hasOwn(schema, keyword);
  const at = (keyword: string) => `${pointer}/${escapeToken(keyword)}`;
  const invalid = (keyword: string, expected: string) =>
    new TypeError(`Keyword "${keyword}" at ${at(keyword)} must be ${expected}`);
  const checks: Check[] = [];

  if (has("type")) {
    const type = schema["type"];
    const test = typeof type === "string" && Object.hasOwn(TYPES, type) ? TYPES[type] : undefined;
    if (test === undefined) {
      throw invalid("type", `one of ${Object.keys(TYPES).join(", ")}`);
    }
    const schemaPath = at("type");
    checks.push((value, state) => {
      if (!test(value)) fail(state, schemaPath, "type", { type });
    });
  }

  if (has("enum")) {
    const declared = schema["enum"];
    if (!Array.isArray(declared) || declared.length === 0) {
      throw invalid("enum", "a non-empty array");
    }
    const allowedValues = frozenCopy(declared) as readonly unknown[];
    const schemaPath = at("enum");
    // `jsonEqual` compares these with `===`, which a set does for all but NaN.
    const scalars = new Set(
      allowedValues.filter((allowed) => !isReference(allowed) && !Number.isNaN(allowed)),
    );
    checks.push((value, state) => {
      const isAllowed = isReference(value)
        ? allowedValues.some((allowed) => jsonEqual(allowed, value))
        : scalars.has(value);
      if (!isAllowed) {
        fail(state, schemaPath, "enum", { allowedValues });
      }
    });
  }

  if (has("required")) {
    const required = schema["required"];
    if (
      !Array.isArray(required) ||
      !required.every((name) => typeof name === "string") ||
      new Set(required).size !== required.length
    ) {
      throw invalid("required", "an array of unique strings");
    }
    const schemaPath = at("required");
    checks.push((value, state) => {
      if (!isObjectValue(value)) return;
      for (const missingProperty of required as readonly string[]) {
        if (!Object.hasOwn(value, missingProperty))
          fail(state, schemaPath, "required", { missingProperty });
      }
    });
  }

  const properties = has("properties") ? schema["properties"] : {};
  if (!isPlainObject(properties)) {
    throw invalid("properties", "an object of schemas");
  }
  const propertyChecks = Object.keys(properties).map((name) => {
    const pointerOfName = `${at("properties")}/${escapeToken(name)}`;
    return [name, compileNode(properties[name], pointerOfName, context)] as const;
  });
  if (propertyChecks.length > 0) {
    checks.push((value, state, depth) => {
      if (!isObjectValue(value)) return;
      for (const [name, check] of propertyChecks) {
        if (state.stopped) return;
        if (Object.hasOwn(value, name)) {
          state.path.push(name);
          check(value[name], state, depth + 1);
          state.path.pop();
        }
      }
    });
  }

  if (has("additionalProperties")) {
    if (schema["additionalProperties"] !== false) {
      throw invalid("additionalProperties", "false");
    }
    const known = new Set(Object.keys(properties));
    const schemaPath = at("additionalProperties");
    checks.push((value, state) => {
      if (!isObjectValue(value)) return;
      for (const additionalProperty of Object.keys(value)) {
        if (state.stopped) return;
        if (!known.has(additionalProperty)) {
          fail(state, schemaPath, "additionalProperties", { additionalProperty });
        }
      }
    });
  }

  if (has("items")) {
    const itemCheck = compileNode(schema["items"], at("items"), context);
    checks.push((value, state, depth) => {
      if (!Array.isArray(value)) return;
      for (let index = 0; index < value.length && !state.stopped; index += 1) {
        state.path.push(index);
        itemCheck(value[index], state, depth + 1);
        state.path.pop();
      }
    });
  }

  for (const [keyword, tooShort] of [
    ["minItems", true],
    ["maxItems", false],
  ] as const) {
    if (!has(keyword)) continue;
    const limit = schema[keyword];
    if (!isCount(limit)) {
      throw invalid(keyword, "a non-negative integer");
    }
    const schemaPath = at(keyword);
    checks.push((value, state) => {
      if (Array.isArray(value) && (tooShort ? value.length < limit : value.length > limit)) {
        fail(state, schemaPath, keyword, { limit });
      }
    });
  }

  if (has("maxLength")) {
    const limit = schema["maxLength"];
    if (!isCount(limit)) {
      throw invalid("maxLength", "a non-negative integer");
    }
    const schemaPath = at("maxLength");
    checks.push((value, state) => {
      // A string has at least length / 2 code points: skip the count when it cannot exceed.
      if (typeof value === "string" && value.length > limit && codePointLength(value) > limit) {
        fail(state, schemaPath, "maxLength", { limit });
      }
    });
  }

  for (const [keyword, tooSmall] of [
    ["minimum", true],
    ["maximum", false],
  ] as const) {
    if (!has(keyword)) continue;
    const limit = schema[keyword];
    if (typeof limit !== "number" || !Number.isFinite(limit)) {
      throw invalid(keyword, "a finite number");
    }
    const schemaPath = at(keyword);
    checks.push((value, state) => {
      if (typeof value === "number" && (tooSmall ? value < limit : value > limit)) {
        fail(state, schemaPath, keyword, { limit });
      }
    });
  }

  if (has("multipleOf")) {
    const multipleOf = schema["multipleOf"];
    if (typeof multipleOf !== "number" || !Number.isFinite(multipleOf) || multipleOf <= 0) {
      throw invalid("multipleOf", "a positive finite number");
    }
    const schemaPath = at("multipleOf");
    checks.push((value, state) => {
      if (typeof value === "number" && !isMultipleOf(value, multipleOf)) {
        fail(state, schemaPath, "multipleOf", { multipleOf });
      }
    });
  }

  if (has("format")) {
    const format = schema["format"];
    const test =
      typeof format === "string" && Object.hasOwn(FORMATS, format) ? FORMATS[format] : undefined;
    if (test === undefined) {
      throw invalid("format", `one of ${Object.keys(FORMATS).join(", ")}`);
    }
    const schemaPath = at("format");
    if (context.checkFormats) {
      checks.push((value, state) => {
        if (typeof value === "string" && !test(value)) {
          fail(state, schemaPath, "format", { format });
        }
      });
    }
  }

  if (has("definitions")) {
    const definitions = schema["definitions"];
    if (!isPlainObject(definitions)) {
      throw invalid("definitions", "an object of schemas");
    }
    for (const name of Object.keys(definitions)) {
      const check = compileNode(
        definitions[name],
        `${at("definitions")}/${escapeToken(name)}`,
        context,
      );
      if (isRoot) context.definitions.set(name, check);
    }
  }

  if (has("$ref")) {
    // Draft-04/06 semantics: siblings of $ref are checked above but ignored for validation.
    const name = definitionName(schema["$ref"], at("$ref"));
    const definitions = context.root["definitions"];
    if (!isPlainObject(definitions) || !Object.hasOwn(definitions, name)) {
      throw new TypeError(`Unresolved $ref ${JSON.stringify(schema["$ref"])} at ${at("$ref")}`);
    }
    // Resolved on first use: the root registers its definitions only once each is compiled.
    let target: Check | undefined;
    return (value, state, depth) =>
      (target ??= context.definitions.get(name))?.(value, state, depth);
  }

  const { maxDepth } = context;
  return (value, state, depth) => {
    // Bound recursion: an object or array nested too deep is reported, not descended into.
    if (depth > maxDepth && typeof value === "object" && value !== null) {
      fail(state, pointer, "maxDepth", { limit: maxDepth });
      return;
    }
    for (const check of checks) {
      if (state.stopped) return;
      check(value, state, depth);
    }
  };
}

/**
 * Rejects definitions that only reference each other (`a → a`, `a → b → a`):
 * validating them would never reach an assertion. Recursion through
 * `properties` or `items` stays allowed. Runs after the walk, so every `$ref`
 * is already known to be well-formed and resolvable.
 */
function rejectReferenceCycles(root: SchemaObject): void {
  const definitions = (root["definitions"] ?? {}) as Readonly<Record<string, SchemaObject>>;
  for (const start of Object.keys(definitions)) {
    const seen = new Set<string>();
    for (let name = start; Object.hasOwn(definitions[name] ?? {}, "$ref");) {
      if (seen.has(name)) {
        throw new TypeError(
          `$ref cycle without assertions through ${DEFINITIONS_PREFIX}${escapeToken(start)}`,
        );
      }
      seen.add(name);
      name = definitionName(definitions[name]?.["$ref"], "");
    }
  }
}

/** Compiles a whole schema document; `selectDraft` runs on the root before the walk. */
export function compileDocument(
  root: unknown,
  selectDraft: (root: SchemaObject) => unknown,
  limits: ValidationLimits,
  checkFormats = true,
): SchemaValidator {
  if (!isPlainObject(root)) {
    throw new TypeError("Schema at # must be a plain object");
  }
  selectDraft(root);
  const context: DocumentContext = {
    root,
    definitions: new Map(),
    maxDepth: limits.maxDepth,
    checkFormats,
  };
  const check = compileNode(root, "#", context);
  rejectReferenceCycles(root);
  return (instance) => {
    const { maxIssues } = limits;
    const state: ValidationState = { issues: [], maxIssues, stopped: false, path: [] };
    check(instance, state, 0);
    return state.issues.length === 0
      ? { ok: true, value: instance }
      : { ok: false, error: state.issues };
  };
}
