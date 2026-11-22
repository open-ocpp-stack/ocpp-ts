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

type Check = (instance: unknown, instancePath: string, issues: SchemaIssue[]) => void;
type SchemaObject = Readonly<Record<string, unknown>>;

interface DocumentContext {
  readonly root: SchemaObject;
  readonly definitions: Map<string, Check>;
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
const DEFINITIONS_PREFIX = "#/definitions/";

const isObjectValue = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const TYPES: Readonly<Record<string, (value: unknown) => boolean>> = {
  object: isObjectValue,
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

function definitionName(ref: unknown, pointer: string): string {
  const token =
    typeof ref === "string" && ref.startsWith(DEFINITIONS_PREFIX)
      ? ref.slice(DEFINITIONS_PREFIX.length)
      : undefined;
  if (token === undefined || !/^(?:[^/~]|~[01])*$/.test(token)) {
    throw new TypeError(
      `Unsupported $ref ${JSON.stringify(ref)} at ${pointer}: only #/definitions/<name> is allowed`,
    );
  }
  try {
    return decodeURIComponent(token.replaceAll("~1", "/").replaceAll("~0", "~"));
  } catch {
    throw new TypeError(`Malformed $ref ${JSON.stringify(ref)} at ${pointer}`);
  }
}

const fail = (
  issues: SchemaIssue[],
  instancePath: string,
  schemaPath: string,
  keyword: string,
  params: SchemaIssue["params"],
) => issues.push({ instancePath, schemaPath, keyword, params });

function compileNode(schema: unknown, pointer: string, context: DocumentContext): Check {
  if (!isPlainObject(schema)) {
    throw new TypeError(`Schema at ${pointer} must be a plain object`);
  }
  const isRoot = schema === context.root;
  for (const key of Object.keys(schema)) {
    if (key === "$schema" && !isRoot) {
      throw new TypeError(`Keyword "$schema" is only allowed at the root, found at ${pointer}`);
    }
    if (
      !KEYWORDS.has(key) &&
      !ANNOTATIONS.has(key) &&
      key !== "$schema" &&
      key !== "additionalItems"
    ) {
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
    checks.push((value, path, issues) => {
      if (!test(value)) fail(issues, path, schemaPath, "type", { type });
    });
  }

  if (has("enum")) {
    const allowedValues = schema["enum"];
    if (!Array.isArray(allowedValues) || allowedValues.length === 0) {
      throw invalid("enum", "a non-empty array");
    }
    const schemaPath = at("enum");
    checks.push((value, path, issues) => {
      if (!allowedValues.some((allowed) => jsonEqual(allowed, value))) {
        fail(issues, path, schemaPath, "enum", { allowedValues });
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
    checks.push((value, path, issues) => {
      if (!isObjectValue(value)) return;
      for (const missingProperty of required as readonly string[]) {
        if (!Object.hasOwn(value, missingProperty))
          fail(issues, path, schemaPath, "required", { missingProperty });
      }
    });
  }

  const properties = has("properties") ? schema["properties"] : {};
  if (!isPlainObject(properties)) {
    throw invalid("properties", "an object of schemas");
  }
  const propertyChecks = Object.keys(properties).map(
    (name) =>
      [
        name,
        compileNode(properties[name], `${at("properties")}/${escapeToken(name)}`, context),
      ] as const,
  );
  if (propertyChecks.length > 0) {
    checks.push((value, path, issues) => {
      if (!isObjectValue(value)) return;
      for (const [name, check] of propertyChecks) {
        if (Object.hasOwn(value, name)) check(value[name], `${path}/${escapeToken(name)}`, issues);
      }
    });
  }

  if (has("additionalProperties")) {
    if (schema["additionalProperties"] !== false) {
      throw invalid("additionalProperties", "false");
    }
    const known = new Set(Object.keys(properties));
    const schemaPath = at("additionalProperties");
    checks.push((value, path, issues) => {
      if (!isObjectValue(value)) return;
      for (const additionalProperty of Object.keys(value)) {
        if (!known.has(additionalProperty)) {
          fail(issues, path, schemaPath, "additionalProperties", { additionalProperty });
        }
      }
    });
  }

  if (has("items")) {
    const itemCheck = compileNode(schema["items"], at("items"), context);
    checks.push((value, path, issues) => {
      if (!Array.isArray(value)) return;
      value.forEach((item: unknown, index) => itemCheck(item, `${path}/${index}`, issues));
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
    checks.push((value, path, issues) => {
      if (Array.isArray(value) && (tooShort ? value.length < limit : value.length > limit)) {
        fail(issues, path, schemaPath, keyword, { limit });
      }
    });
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
    return (value, path, issues) => context.definitions.get(name)?.(value, path, issues);
  }

  return (value, path, issues) => {
    for (const check of checks) check(value, path, issues);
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
): SchemaValidator {
  if (!isPlainObject(root)) {
    throw new TypeError("Schema at # must be a plain object");
  }
  selectDraft(root);
  const context: DocumentContext = { root, definitions: new Map() };
  const check = compileNode(root, "#", context);
  rejectReferenceCycles(root);
  return (instance) => {
    const issues: SchemaIssue[] = [];
    check(instance, "", issues);
    return issues.length === 0 ? { ok: true, value: instance } : { ok: false, error: issues };
  };
}
