// Emits TypeScript payload types from already parsed OCPP JSON schemas.
// Only the keyword subset used by the OCA schemas is accepted; anything else
// fails with the file and JSON pointer, so a new schema shape cannot be
// silently mistyped. Prose (description, title, comment, $comment, javaType) is never
// copied into the output.

const annotations = [
  "$schema",
  "$id",
  "id",
  "title",
  "description",
  "comment",
  "$comment",
  "javaType",
  "default",
];
const validationOnly = [
  "maxLength",
  "minimum",
  "maximum",
  "multipleOf",
  "maxItems",
  "format",
  "additionalItems",
];
const structural = [
  "$ref",
  "definitions",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "enum",
  "items",
  "minItems",
];
/** The type of a list of `minItems` 1, declared where a type uses it. */
const nonEmptyList = "NonEmpty";
const keywords = new Set([...annotations, ...validationOnly, ...structural]);
const projectionStripped = new Set(annotations);
const identifier = /^[A-Za-z_$][\w$]*$/;

function fail(location, message) {
  throw new Error(`${message} at ${location.source}#${location.pointer}`);
}

function at(location, ...segments) {
  const escaped = segments.map((segment) =>
    String(segment).replace(/~/g, "~0").replace(/\//g, "~1"),
  );
  return { ...location, pointer: [location.pointer, ...escaped].join("/") };
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// Canonical form used to decide whether two same-name definitions are the
// same type: annotations stripped, object keys sorted, enum order kept.
function project(schema) {
  if (Array.isArray(schema)) return schema.map(project);
  if (schema === null || typeof schema !== "object") return schema;
  const entries = Object.entries(schema)
    .filter(([key]) => !projectionStripped.has(key))
    .map(([key, value]) => {
      if (key === "properties" || key === "definitions") {
        const members = Object.entries(value).map(([name, member]) => [name, project(member)]);
        return [key, Object.fromEntries(members.sort(([a], [b]) => compare(a, b)))];
      }
      return [key, project(value)];
    });
  return Object.fromEntries(entries.sort(([a], [b]) => compare(a, b)));
}

function checkKeywords(schema, location) {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) {
    fail(location, "Expected a schema object");
  }
  for (const key of Object.keys(schema)) {
    if (!keywords.has(key)) fail(location, `Unsupported keyword ${key}`);
  }
}

function typeOf(schema, location, definitions) {
  checkKeywords(schema, location);
  if (schema.$ref !== undefined) {
    const match = /^#\/definitions\/([^/]+)$/.exec(schema.$ref);
    if (!match) fail(location, `Unsupported $ref ${schema.$ref}`);
    if (!Object.hasOwn(definitions, match[1])) fail(location, `Unknown definition ${match[1]}`);
    const siblings = Object.keys(schema).filter(
      (key) => key !== "$ref" && !projectionStripped.has(key),
    );
    if (siblings.length > 0) fail(location, `Unsupported keywords beside $ref: ${siblings}`);
    return match[1];
  }
  if (schema.enum !== undefined) {
    if (
      schema.type !== "string" ||
      !Array.isArray(schema.enum) ||
      schema.enum.length === 0 ||
      !schema.enum.every((value) => typeof value === "string")
    ) {
      fail(location, "Expected a non-empty string enum");
    }
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  }
  // A schema without any assertion accepts every JSON value (DataTransfer data).
  if (Object.keys(schema).every((key) => projectionStripped.has(key))) return "unknown";
  switch (schema.type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "array": {
      if (
        schema.items === null ||
        typeof schema.items !== "object" ||
        Array.isArray(schema.items)
      ) {
        fail(location, "Expected array items to be a single schema");
      }
      const item = typeOf(schema.items, at(location, "items"), definitions);
      const { minItems = 0 } = schema;
      if (minItems === 1) return `${nonEmptyList}<${item}>`;
      if (minItems !== 0) fail(location, `Unsupported minItems ${JSON.stringify(minItems)}`);
      // Only an inline enum yields a union, which needs parentheses here.
      return `readonly ${schema.items.enum === undefined ? item : `(${item})`}[]`;
    }
    case "object":
      return objectBody(schema, location, definitions);
    default:
      return fail(location, `Unsupported type ${JSON.stringify(schema.type)}`);
  }
}

function objectBody(schema, location, definitions) {
  const { properties = {}, required = [], additionalProperties } = schema;
  if (additionalProperties !== undefined && typeof additionalProperties !== "boolean") {
    fail(location, "Expected additionalProperties to be a boolean");
  }
  const names = Object.keys(properties);
  for (const name of required) {
    if (!names.includes(name)) fail(location, `Required property ${name} is not declared`);
  }
  const members = names.map((name) => {
    const key = identifier.test(name) ? name : JSON.stringify(name);
    const optional = required.includes(name) ? "" : "?";
    const type = typeOf(properties[name], at(location, "properties", name), definitions);
    return `readonly ${key}${optional}: ${type};`;
  });
  if (additionalProperties !== false) members.push("readonly [key: string]: unknown;");
  else if (members.length === 0) members.push("readonly [key: string]: never;");
  return `{\n${members.join("\n")}\n}`;
}

// Type aliases, not interfaces: only an alias has the implicit index signature
// that lets a payload into the frames of `encodeFrame` (ADR 0003).
function declare(name, schema, location, definitions) {
  return `export type ${name} = ${typeOf(schema, location, definitions)};`;
}

function checkMapName(name, declarations) {
  if (declarations.has(name)) throw new Error(`Map ${name} clashes with a schema type`);
}

// Interface mapping each action, sorted, to the root type `rootOf` names.
function actionMap(name, actions, kind, rootOf, declarations) {
  const members = [...actions].sort(compare).map((action) => {
    const type = rootOf(action);
    if (!declarations.has(type)) {
      throw new Error(`No ${type} root type for ${kind} action ${action}`);
    }
    return `${action}: ${type};`;
  });
  return `export interface ${name} {\n${members.join("\n")}\n}`;
}

// CALL maps keyed by action. SEND actions are not passed, so their payloads
// stay out of the CALL maps.
function callMaps(callActions, declarations) {
  return [
    ["CallRequests", "Request"],
    ["CallResponses", "Response"],
  ].map(([name, suffix]) => {
    checkMapName(name, declarations);
    return actionMap(name, callActions, "CALL", (action) => action + suffix, declarations);
  });
}

// SEND map keyed by action. A SEND payload has a single root type, named
// after its action; a version without SEND gets an empty map.
function sendMap(sendActions, declarations) {
  const name = "SendPayloads";
  checkMapName(name, declarations);
  if (sendActions.length === 0) return `export type ${name} = Record<never, never>;`;
  return actionMap(name, sendActions, "SEND", (action) => action, declarations);
}

/**
 * @param {readonly { typeName: string, schema: object, source: string }[]} entries
 *   Root schemas of one OCPP version, each named by its root type.
 * @param {readonly string[]} [callActions] CALL actions of that version; when
 *   given, `CallRequests` and `CallResponses` maps follow the declarations.
 * @param {readonly string[]} [sendActions] SEND actions of that version; when
 *   given, even empty, a `SendPayloads` map follows the CALL maps.
 * @returns {string} Unformatted TypeScript declarations, sorted by name.
 */
export function emitPayloadTypes(entries, callActions = [], sendActions) {
  const roots = new Map(entries.map((entry) => [entry.typeName, entry]));
  const declarations = new Map();
  const seen = new Map();
  for (const { typeName, schema, source } of entries) {
    const location = { source, pointer: "" };
    checkKeywords(schema, location);
    const definitions = schema.definitions ?? {};
    for (const [name, definition] of Object.entries(definitions)) {
      const where = at(location, "definitions", name);
      if (roots.has(name)) fail(where, `Definition ${name} clashes with a root type`);
      const projection = JSON.stringify(project(definition));
      const known = seen.get(name);
      if (known) {
        if (known.projection !== projection) {
          fail(where, `Definition ${name} differs between ${known.source} and ${source}`);
        }
        continue;
      }
      seen.set(name, { projection, source });
      declarations.set(name, declare(name, definition, where, definitions));
    }
    declarations.set(typeName, declare(typeName, schema, location, definitions));
  }
  const maps = callActions.length > 0 ? callMaps(callActions, declarations) : [];
  if (sendActions !== undefined) maps.push(sendMap(sendActions, declarations));
  if (declarations.has(nonEmptyList)) throw new Error(`${nonEmptyList} is a schema type`);
  const helpers = [...declarations.values()].some((line) => line.includes(`${nonEmptyList}<`))
    ? [`/** A list of \`minItems\` 1. */\ntype ${nonEmptyList}<T> = readonly [T, ...T[]];`]
    : [];
  return [...declarations.keys()]
    .sort(compare)
    .map((name) => declarations.get(name))
    .concat(maps, helpers)
    .join("\n\n")
    .concat("\n");
}
