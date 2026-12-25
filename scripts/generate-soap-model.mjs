// Generates the OCPP-S payload types of the SDK model, for each version with a
// SOAP dialect, from the committed dialect of packages/soap, against the JSON
// schemas of the version (ADR 0020, D2): those OCA publishes for 1.6, the ones
// this project derives from the same WSDLs for 1.2 and 1.5.
//
//   node scripts/generate-soap-model.mjs --write
//   node scripts/generate-soap-model.mjs --check
//
// It reads no WSDL: the dialect is the WSDLs' structure, generated from them by
// generate-soap-dialects.mjs. What it writes is types only, with no import of
// the SOAP package: a message whose OCPP-S shape is its OCPP-J one is the OCPP-J
// type itself, and the others are built from it, by omitting and overriding the
// members that differ, nested ones included. A type says what a type can say: an
// optional member, a required list as a non-empty tuple, an enumeration. XSD
// primitives and facets stay with the check, as `format` and `maxLength` stay
// with the OCPP-J validator. A difference no type rule covers (a member of one
// binding only, a list on one side) throws: the generator never guesses.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// `jsonOnly` lists, by message path, each optional OCPP-J member that the
// version's WSDL cannot carry, which its OCPP-S type omits. Any other member
// of OCPP-J only is refused, and so is an entry that matches nothing: the list
// is the exception, never a rule that hides a drift of the schemas.
export const targets = [
  {
    version: "1.2",
    folder: "v12",
    schemas: "packages/sdk/derived-schemas/v12",
    // The derivation adds it from §6.22 of the 1.2 specification (ADR 0008).
    jsonOnly: ["RemoteStartTransaction.request/connectorId"],
  },
  { version: "1.5", folder: "v15", schemas: "packages/sdk/derived-schemas/v15", jsonOnly: [] },
  { version: "1.6", folder: "v16", schemas: "packages/sdk/schemas/v16", jsonOnly: [] },
].map((target) => ({
  ...target,
  dialect: `packages/soap/src/generated/${target.folder}.ts`,
  output: `packages/sdk/src/model/generated/${target.folder}-soap.ts`,
}));
const headerOf = ({ version, dialect }) => [
  "// This file is generated, do not edit.",
  "// Regenerate with: node scripts/generate-soap-model.mjs --write",
  "// formatVersion: 1",
  `// From ${dialect} and the ${version} JSON schemas: types only, no SOAP or XML code.`,
];
// The JSON type of each XSD primitive of the dialect.
const primitives = {
  string: "string",
  anyURI: "string",
  integer: "integer",
  decimal: "number",
  boolean: "boolean",
  dateTime: "string",
};

const quote = (value) => JSON.stringify(value);

const capitalized = (name) => name[0].toUpperCase() + name.slice(1);

/**
 * The name of the type of a complex type of `service` whose OCPP-J type is
 * `base`, a type expression, or undefined when it is `base` itself. Its
 * declaration, and those of its members, go to `declarations`, innermost first:
 * a nested type is named after its path, `name`, and the OCPP-J type it
 * overrides gets a local alias, `Json<name>`.
 */
function shapeOf(target, service, type, schema, rootSchema, base, path, name, declarations) {
  const { version } = target;
  const resolveRef = (node) => {
    if (node.$ref === undefined) return node;
    const name = node.$ref.split("/").pop();
    const found = rootSchema.definitions?.[name];
    assert(found, `${path}: unresolved ${node.$ref}`);
    return found;
  };
  const node = resolveRef(schema);
  const fields = service.types[type];
  assert(fields, `${path}: no type ${type} in the dialect`);
  const required = new Set(node.required ?? []);
  // A member of OCPP-J only is omitted where the target lists it, optional;
  // anywhere else it is refused.
  const removed = [];
  for (const name of Object.keys(node.properties ?? {})) {
    if (fields.some((field) => field.name === name)) continue;
    const at = `${path}/${name}`;
    assert(
      target.jsonOnly.includes(at),
      `${at}: a member of OCPP-J only, which no type rule covers`,
    );
    assert(!required.has(name), `${at}: a required member of OCPP-J only`);
    target.omitted?.add(at);
    removed.push(name);
  }
  const overrides = [];
  for (const field of fields) {
    const at = `${path}/${field.name}`;
    const property = node.properties?.[field.name];
    assert(property, `${at}: a member of OCPP-S only, which no type rule covers`);
    const resolved = resolveRef(property);
    const list = resolved.type === "array";
    assert.equal(field.list === true, list, `${at}: a list on one binding only`);
    const optional = field.optional === true;
    let changed = optional === required.has(field.name);
    const member = `NonNullable<${base}[${quote(field.name)}]>`;
    const itemBase = list ? `${member}[number]` : member;
    const item = resolveRef(list ? resolved.items : resolved);
    let itemType = itemBase;
    if (Object.hasOwn(service.types, field.type)) {
      assert.equal(item.type, "object", `${at}: complex in OCPP-S only`);
      const nested = `${name}${capitalized(field.name)}`;
      const inner = [];
      const shape = shapeOf(
        target,
        service,
        field.type,
        item,
        rootSchema,
        `Json${nested}`,
        at,
        nested,
        inner,
      );
      if (shape !== undefined) {
        declarations.push(
          `/** The OCPP-J type that ${nested} overrides. */`,
          `type Json${nested} = ${itemBase};`,
          "",
          ...inner,
        );
        itemType = shape;
        changed = true;
      }
    } else {
      assert.equal(primitives[field.type], item.type, `${at}: another JSON type`);
      const soapOnly = (field.enumeration ?? []).filter((value) => !item.enum?.includes(value));
      const jsonOnly = (item.enum ?? []).filter((value) => !field.enumeration?.includes(value));
      assert(
        field.enumeration !== undefined || item.enum === undefined,
        `${at}: an enumeration of OCPP-J only`,
      );
      if (jsonOnly.length > 0) {
        itemType = `Exclude<${itemType}, ${jsonOnly.map(quote).join(" | ")}>`;
        changed = true;
      }
      if (soapOnly.length > 0) {
        itemType = [itemType, ...soapOnly.map(quote)].join(" | ");
        changed = true;
      }
    }
    // A required list has an item at least in XSD (minOccurs 1); JSON says so
    // with minItems, which its types carry too.
    const nonEmpty = list && (!optional || resolved.minItems === 1);
    if (nonEmpty && resolved.minItems !== 1) changed = true;
    if (!changed) continue;
    const value = !list
      ? itemType
      : nonEmpty
        ? `NonEmpty<${itemType}>`
        : `readonly (${itemType})[]`;
    overrides.push({
      name: field.name,
      line: `readonly ${field.name}${optional ? "?" : ""}: ${value};`,
    });
  }
  if (overrides.length === 0 && removed.length === 0) return undefined;
  const omitted = [...removed, ...overrides.map((override) => override.name)]
    .map(quote)
    .join(" | ");
  const lines = overrides.map(({ line }) => line).join(" ");
  declarations.push(
    `/** ${path} as OCPP-S ${version} has it. */`,
    overrides.length === 0
      ? `export type ${name} = Omit<${base}, ${omitted}>;`
      : `export type ${name} = Omit<${base}, ${omitted}> & { ${lines} };`,
    "",
  );
  return name;
}

/** The module of the SOAP payload types of `target`, a version of `targets`, unformatted. */
export async function emitSoapModel(target = targets.at(-1), directory = root) {
  const { services } = await import(pathToFileURL(join(directory, target.dialect)).href);
  const schemas = {};
  for (const receiver of ["csms", "station"]) {
    for (const action of Object.keys(services[receiver].operations)) {
      for (const kind of ["request", "response"]) {
        const file = `${action}${kind === "response" ? "Response" : ""}.json`;
        schemas[`${action}.${kind}`] = JSON.parse(
          await readFile(join(directory, target.schemas, file), "utf8"),
        );
      }
    }
  }
  return emitSoapTypes(services, (action, kind) => schemas[`${action}.${kind}`], target);
}

/**
 * The module of the payload types of SOAP `services`, a dialect's, unformatted;
 * `schemaOf(action, kind)` gives the OCPP-J schema of each message, and
 * `target` the version of `targets` they are of, 1.6 by default.
 */
export function emitSoapTypes(services, schemaOf, given = targets.at(-1)) {
  const target = { ...given, omitted: new Set() };
  const { version } = target;
  const named = [];
  const maps = { request: [], response: [] };
  // The service of the receiver holds the operations its peer sends.
  const operations = ["csms", "station"].flatMap((receiver) =>
    Object.entries(services[receiver].operations).map(([action, operation]) => ({
      service: services[receiver],
      action,
      operation,
    })),
  );
  operations.sort((left, right) => (left.action < right.action ? -1 : 1));
  for (const { service, action, operation } of operations) {
    for (const kind of ["request", "response"]) {
      const json = `json.Call${kind === "request" ? "Requests" : "Responses"}[${quote(action)}]`;
      const { type } = operation[kind];
      const schema = schemaOf(action, kind);
      const declarations = [];
      const shape = shapeOf(
        target,
        service,
        type,
        schema,
        schema,
        json,
        `${action}.${kind}`,
        type,
        declarations,
      );
      const line = `  readonly ${action}: ${shape ?? json};`;
      // DataTransfer is an operation of both services: one entry, if they agree.
      const twin = maps[kind].find((entry) => entry.action === action);
      if (twin !== undefined) {
        assert.equal(twin.line, line, `${action}.${kind}: the two services disagree`);
        assert.equal(declarations.length, 0, `${action}.${kind}: a SOAP type in both services`);
        continue;
      }
      named.push(...declarations);
      maps[kind].push({ action, line });
    }
  }
  for (const at of target.jsonOnly) {
    assert(target.omitted.has(at), `${at}: listed as a member of OCPP-J only, and is none`);
  }
  return [
    ...headerOf(target),
    "",
    `import type * as json from "./${target.folder}.js";`,
    "",
    // Declared where a type uses it: the 1.2 types have no required list.
    ...(named.some((line) => line.includes("NonEmpty<"))
      ? [
          "/** A list of `minOccurs` 1 and `maxOccurs` unbounded. */",
          "type NonEmpty<T> = readonly [T, ...T[]];",
          "",
        ]
      : []),
    ...named,
    `/** The request of each CALL of OCPP-S ${version}, by action. */`,
    "export interface CallRequests {",
    ...maps.request.map(({ line }) => line),
    "}",
    "",
    `/** The response of each CALL of OCPP-S ${version}, by action. */`,
    "export interface CallResponses {",
    ...maps.response.map(({ line }) => line),
    "}",
    "",
  ].join("\n");
}

/** Formats a module as `vp fmt` formats the repository. */
async function format(module) {
  const scratch = await mkdtemp(join(tmpdir(), "soap-model-"));
  try {
    const file = join(scratch, "module.ts");
    await writeFile(file, module);
    execFileSync(join(root, "node_modules/.bin/vp"), ["fmt", file], { cwd: root, stdio: "pipe" });
    return await readFile(file, "utf8");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  assert(mode === "--write" || mode === "--check", "Pass --write or --check");
  for (const target of targets) {
    const module = await format(await emitSoapModel(target));
    const { output } = target;
    if (mode === "--write") await writeFile(join(root, output), module);
    else {
      const current = await readFile(join(root, output), "utf8").catch(() => "");
      assert(current === module, `${output} is stale. Regenerate it with --write.`);
    }
  }
}
