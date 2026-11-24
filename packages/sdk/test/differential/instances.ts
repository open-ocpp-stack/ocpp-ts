// Deterministic, schema-driven instances: valid ones, then one mutation at a
// time. This module has no relative import, so that
// scripts/benchmark-json-schema.mjs can load it.

export interface SchemaNode {
  readonly $ref?: string;
  readonly type?: string;
  readonly enum?: readonly unknown[];
  readonly format?: string;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly multipleOf?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly items?: SchemaNode;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, SchemaNode>>;
  readonly additionalProperties?: boolean;
  readonly definitions?: Readonly<Record<string, SchemaNode>>;
}

type Path = readonly (string | number)[];
type JsonObject = Readonly<Record<string, unknown>>;

const DEFINITIONS = "#/definitions/";
/** Deeper than any vendored schema; a recursive one needs its own generator. */
const MAX_SCHEMA_DEPTH = 32;

const ASTRAL = "\u{1F50C}";
const LONE_SURROGATE = "\uD83D";

/** Accepted and refused RFC 3339 date-times, around every field boundary. */
export const DATE_TIMES: readonly string[] = [
  "2026-11-23T10:00:00Z",
  "2026-11-23t10:00:00z",
  "2026-11-23T10:00:00.123456789Z",
  "2026-11-23T10:00:00+01:00",
  "2026-11-23T10:00:00-00:00",
  "2026-11-23T10:00:00+23:59",
  "2026-11-23T10:00:00+24:00",
  "2026-11-23T10:00:00+01:60",
  "2026-11-23T10:00:00+0100",
  "2026-11-23T10:00:00+01",
  "2026-11-23T10:00:00",
  "2026-11-23 10:00:00Z",
  "2026-11-23\t10:00:00Z",
  "2026-11-23\u00A010:00:00Z",
  "2026-11-23T10:00:00.Z",
  "2026-11-23T10:00:00,5Z",
  "2026-11-23T10:00:00Z\n",
  " 2026-11-23T10:00:00Z",
  "2026-11-23T10:00Z",
  "2026-11-23",
  "2026-11-23T24:00:00Z",
  "2026-11-23T23:60:00Z",
  "2026-12-31T23:59:60Z",
  "2026-12-31T23:59:60.5Z",
  "2026-12-31T22:59:60-01:00",
  "2027-01-01T00:29:60+00:30",
  "2027-01-01T05:29:60+05:30",
  "2026-12-31T22:59:60Z",
  "2026-12-31T22:58:60-01:01",
  "2026-12-31T23:59:61Z",
  "2016-12-31T24:59:60+01:00",
  "1985-04-12T23:60:00+00:01",
  "1985-04-12T00:59:59.999999999999999Z",
  "2000-02-29T00:00:00Z",
  "2024-02-29T00:00:00Z",
  "1900-02-29T00:00:00Z",
  "2026-02-29T00:00:00Z",
  "2026-04-31T00:00:00Z",
  "2026-00-10T00:00:00Z",
  "2026-13-01T00:00:00Z",
  "2026-01-00T00:00:00Z",
  "0000-01-01T00:00:00Z",
  "26-11-23T10:00:00Z",
  "\u0662\u0660\u0662\u0666-11-23T10:00:00Z",
  "",
];

/** Accepted and refused RFC 3986 URIs, around every component. */
export const URIS: readonly string[] = [
  "http://a",
  "http://a/b?c#d",
  "HTTP://A/",
  "urn:ocpp:1",
  "mailto:a@b",
  "h+t.p-s:b",
  "h_t:b",
  "1a:b",
  "a:b",
  "a:/",
  "a://",
  "a:",
  "a:?q",
  "a:#f",
  "http:",
  "http:///a",
  "http:/[::1]",
  "//a",
  "/a",
  "a",
  "",
  "http://a b",
  "http://a/\n",
  "http://a/\u0000",
  'http://a/"',
  "http://a/<b>",
  "http://a/{b}",
  "http://a/|",
  "http://a/^",
  "http://a/`",
  "http://a/\\",
  "http://a/[b]",
  "http://a?[b]",
  "http://a#[b]",
  "http://a#b#c",
  "http://a/%41",
  "http://a/%4",
  "http://a/%zz",
  "http://\u00E9",
  "http://a/\u00E9",
  "http://u:p@h:80/",
  "http://u@v@h",
  "http://a:80a/",
  "http://a:b",
  "http://a:/",
  "http://1.2.3.4",
  "http://256.1.1.1",
  "http://[::1]:80/",
  "http://[::1",
  "http://[1:2:3:4:5:6:7:8]",
  "http://[1:2:3:4:5:6:7:8:9]",
  "http://[1:2:3:4:5:6:7::]",
  "http://[1:2:3:4:5:6:7]",
  "http://[1::2::3]",
  "http://[12345::]",
  "http://[::1.2.3.4]",
  "http://[::256.1.1.1]",
  "http://[::01.1.1.1]",
  "http://[v1.a:b]",
  "http://[v1.]",
  "http://[vg.a]",
];

/** Numbers around binary rounding, precision and range limits. */
export const NUMBERS: readonly number[] = [
  0,
  -0,
  0.1,
  0.3,
  0.7,
  -0.3,
  0.35,
  2.3,
  16.1,
  4.35,
  0.1 + 0.2,
  450000.1,
  123456789012.3,
  100000000000.05,
  56294995342131.25,
  2 ** 53,
  1e21,
  1e300,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  1e-7,
];

const JSON_TYPES: readonly unknown[] = [null, true, 0, 1.5, "x", [], {}];

export function resolve(node: SchemaNode, root: SchemaNode): SchemaNode {
  let resolved = node;
  while (resolved.$ref !== undefined) {
    const target = root.definitions?.[resolved.$ref.slice(DEFINITIONS.length)];
    if (target === undefined) throw new Error(`Unresolved ${resolved.$ref}`);
    resolved = target;
  }
  return resolved;
}

function checkDepth(depth: number): void {
  if (depth > MAX_SCHEMA_DEPTH) throw new Error("The generator does not support this depth");
}

function validScalar(node: SchemaNode): unknown {
  if (node.enum !== undefined) return node.enum[0];
  switch (node.type) {
    case "string":
      if (node.format === "date-time") return DATE_TIMES[0];
      if (node.format === "uri") return URIS[0];
      return "x".slice(0, node.maxLength);
    case "integer":
    case "number":
      return node.minimum ?? Math.min(0, node.maximum ?? 0);
    case "boolean":
      return true;
    default:
      // An unconstrained node, such as the `data` of a 2.x DataTransfer.
      return { free: ["form", 1, null] };
  }
}

/** A valid instance: required properties only, or every property and two items per array. */
export function validInstance(
  node: SchemaNode,
  size: "minimal" | "maximal",
  root: SchemaNode = node,
  depth = 0,
): unknown {
  checkDepth(depth);
  const schema = resolve(node, root);
  if (schema.type === "object") {
    const required = new Set(schema.required);
    return Object.fromEntries(
      Object.entries(schema.properties ?? {})
        .filter(([name]) => size === "maximal" || required.has(name))
        .map(([name, child]) => [name, validInstance(child, size, root, depth + 1)]),
    );
  }
  if (schema.type === "array") {
    const wanted = size === "maximal" ? 2 : 0;
    const length = Math.max(schema.minItems ?? 0, Math.min(wanted, schema.maxItems ?? wanted));
    return Array.from({ length }, () => validInstance(schema.items ?? {}, size, root, depth + 1));
  }
  return validScalar(schema);
}

/** Values to put in place of a valid value of `node`; some of them are valid too. */
export function replacements(node: SchemaNode, valid: unknown): readonly unknown[] {
  const values: unknown[] = [...JSON_TYPES];
  if (node.enum !== undefined) {
    values.push(...node.enum, "");
    for (const allowed of node.enum) {
      if (typeof allowed === "string") values.push(allowed.toLowerCase(), `${allowed} `);
    }
  }
  if (node.maxLength !== undefined) {
    for (const char of ["x", ASTRAL, LONE_SURROGATE]) {
      values.push(char.repeat(node.maxLength), char.repeat(node.maxLength + 1));
    }
  }
  if (node.format === "date-time") values.push(...DATE_TIMES);
  if (node.format === "uri") values.push(...URIS);
  if (node.type === "integer" || node.type === "number") {
    values.push(...NUMBERS);
    for (const bound of [node.minimum, node.maximum]) {
      if (bound !== undefined) values.push(bound - 1, bound - 0.1, bound, bound + 0.1, bound + 1);
    }
  }
  if (node.type === "array" && Array.isArray(valid)) {
    for (const bound of [node.minItems, node.maxItems]) {
      if (bound === undefined) continue;
      for (const length of [bound - 1, bound, bound + 1]) {
        if (length >= 0) values.push(Array.from({ length }, () => valid[0]));
      }
    }
  }
  if (node.type === "object" || node.additionalProperties === false) {
    const base = typeof valid === "object" ? (valid as JsonObject) : {};
    for (const name of ["unknown", "toString", "__proto__", "a/b~c", ""]) {
      values.push({ ...base, [name]: 1 });
    }
    for (const removed of Object.keys(base)) {
      values.push(Object.fromEntries(Object.entries(base).filter(([name]) => name !== removed)));
    }
  }
  return values;
}

function withValue(instance: unknown, path: Path, value: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (Array.isArray(instance)) {
    return instance.map((item, index) => (index === key ? withValue(item, rest, value) : item));
  }
  const object = instance as JsonObject;
  return { ...object, [key]: withValue(object[key], rest, value) };
}

/** Every single-location mutation of the maximal instance, in a stable order. */
export function* mutations(root: SchemaNode): Generator<unknown> {
  const base = validInstance(root, "maximal");
  function* visit(node: SchemaNode, value: unknown, path: Path): Generator<unknown> {
    const schema = resolve(node, root);
    for (const replacement of replacements(schema, value)) {
      yield withValue(base, path, replacement);
    }
    for (const [name, child] of Object.entries(schema.properties ?? {})) {
      yield* visit(child, (value as JsonObject)[name], [...path, name]);
    }
    if (schema.items !== undefined && Array.isArray(value) && value.length > 0) {
      const last = value.length - 1;
      yield* visit(schema.items, value[last], [...path, last]);
    }
  }
  yield* visit(root, base, []);
}

/** The keywords `replacements` violates. */
const ASSERTIONS: ReadonlySet<string> = new Set([
  "type",
  "enum",
  "required",
  "additionalProperties",
  "minItems",
  "maxItems",
  "maxLength",
  "minimum",
  "maximum",
  "multipleOf",
  "format",
]);

/** The keywords that refuse nothing by themselves; `inventory` throws on any other one. */
const NEUTRAL: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "id",
  "title",
  "description",
  "comment",
  "javaType",
  "default",
  "definitions",
  "properties",
  "items",
  // Next to an object `items`, as in the OCA schemas, JSON Schema ignores it.
  "additionalItems",
]);

export interface AssertionInventory {
  /** Pointers of every assertion reachable from the root, after `$ref` resolution. */
  readonly pointers: ReadonlySet<string>;
  /** Deepest instance nesting level the schema describes, 0 for the root. */
  readonly depth: number;
}

export function inventory(root: SchemaNode): AssertionInventory {
  const pointers = new Set<string>();
  let deepest = 0;
  const visit = (node: SchemaNode, pointer: string, depth: number): void => {
    checkDepth(depth);
    deepest = Math.max(deepest, depth);
    if (node.$ref !== undefined) {
      visit(resolve(node, root), node.$ref, depth);
      return;
    }
    for (const keyword of Object.keys(node)) {
      if (ASSERTIONS.has(keyword)) pointers.add(`${pointer}/${keyword}`);
      else if (!NEUTRAL.has(keyword)) {
        throw new Error(`The generator does not support ${keyword} at ${pointer}`);
      }
    }
    for (const [name, child] of Object.entries(node.properties ?? {})) {
      visit(child, `${pointer}/properties/${name}`, depth + 1);
    }
    if (node.items !== undefined) visit(node.items, `${pointer}/items`, depth + 1);
  };
  visit(root, "#", 0);
  return { pointers, depth: deepest };
}
