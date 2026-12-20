// Generates the OCPP-S operation tables of packages/soap from the pinned WSDLs.
//
//   node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --write
//   node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --check
//   node scripts/generate-soap-dialects.mjs --check
//
// <dir> holds the WSDL files of packages/sdk/provenance/sources.json, under
// their base names. Each one is checked against its pinned digest before it is
// read. The WSDLs stay out of the repository: without --wsdl-dir, --check only
// verifies that each generated module names the digests sources.json pins.
//
// What a module keeps of a WSDL is structural: the target namespace and port
// type name of each service, the WS-Addressing actions and body elements of each operation, and
// for each complex type the sequence of its elements with their XSD type and
// occurrence, and the facets of its simple type (maxLength, enumeration,
// fractionDigits, the only ones the 1.6 WSDLs use) beside its base type. No
// documentation text is copied.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";

const root = fileURLToPath(new URL("../", import.meta.url));
const sources = "packages/sdk/provenance/sources.json";
const targets = [
  { version: "1.2", output: "packages/soap/src/generated/v12.ts" },
  { version: "1.5", output: "packages/soap/src/generated/v15.ts" },
  { version: "1.6", output: "packages/soap/src/generated/v16.ts" },
];
const header = [
  "// This file is generated, do not edit.",
  "// Regenerate with: node scripts/generate-soap-dialects.mjs --wsdl-dir <dir> --write",
  "// formatVersion: 3",
];
const XSD = "http://www.w3.org/2001/XMLSchema";
const WSDL = "http://schemas.xmlsoap.org/wsdl/";
const WSAW = "http://www.w3.org/2006/05/addressing/wsdl";
const primitives = new Map([
  ["string", "string"],
  ["anyURI", "anyURI"],
  ["int", "integer"],
  ["decimal", "decimal"],
  ["boolean", "boolean"],
  ["dateTime", "dateTime"],
]);

// The facets a simple type may restrict its base with, and the bases each one applies to.
const facets = new Map([
  ["maxLength", "string"],
  ["enumeration", "string"],
  ["fractionDigits", "decimal"],
]);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const list = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** Parses a WSDL with every namespace prefix resolved, as `{uri}local` keys. */
export function parseWsdl(text) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    processEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    commentPropName: false,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
  });
  const document = parser.parse(text);
  return resolveNames(document, new Map());
}

function scopeOf(node, scope) {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return scope;
  const inner = new Map(scope);
  for (const [key, value] of Object.entries(node)) {
    if (key === "@xmlns") inner.set("", value);
    else if (key.startsWith("@xmlns:")) inner.set(key.slice(7), value);
  }
  return inner;
}

// `node` is an element whose own declarations are already in `scope`.
function resolveNames(node, scope) {
  if (node === null || typeof node !== "object") return node;
  const resolved = { "#scope": scope };
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("@")) {
      resolved[key] = value;
      continue;
    }
    const items = Array.isArray(value) ? value : [value];
    const scopes = items.map((item) => scopeOf(item, scope));
    const names = new Set(scopes.map((inner) => qualify(key, inner)));
    assert.equal(names.size, 1, `${key} names elements of several namespaces`);
    const children = items.map((item, index) => resolveNames(item, scopes[index]));
    resolved[[...names][0]] = Array.isArray(value) ? children : children[0];
  }
  return resolved;
}

function qualify(name, scope) {
  const colon = name.indexOf(":");
  const prefix = colon < 0 ? "" : name.slice(0, colon);
  const local = colon < 0 ? name : name.slice(colon + 1);
  const uri = scope.get(prefix);
  return uri === undefined ? local : `{${uri}}${local}`;
}

function qname(value, scope) {
  const name = qualify(value, scope);
  const match = /^\{([^}]*)\}(.+)$/.exec(name);
  assert.ok(match, `Unqualified type name ${value}`);
  return { uri: match[1], local: match[2] };
}

/** The operation table of one service. */
export function readService(text) {
  const definitions = parseWsdl(text)[`{${WSDL}}definitions`];
  assert.ok(definitions, "No wsdl:definitions");
  const namespace = definitions["@targetNamespace"];
  const schemas = list(definitions[`{${WSDL}}types`]?.[`{${XSD}}schema`]);
  assert.equal(schemas.length, 1, "One schema per WSDL");
  const [schema] = schemas;
  assert.equal(schema["@targetNamespace"], namespace);
  assert.equal(schema["@elementFormDefault"], "qualified");

  const simple = new Map();
  for (const type of list(schema[`{${XSD}}simpleType`])) {
    const name = type["@name"];
    const restriction = type[`{${XSD}}restriction`];
    const base = qname(restriction["@base"], type["#scope"]);
    assert.equal(base.uri, XSD, `${name} restricts a type of another schema`);
    assert.ok(primitives.has(base.local), `${name}: base ${base.local}`);
    const primitive = primitives.get(base.local);
    simple.set(name, { type: primitive, ...restrictionOf(name, primitive, restriction) });
  }
  const typeOf = (element) => {
    const { uri, local } = qname(element["@type"], element["#scope"]);
    if (uri === XSD) {
      assert.ok(primitives.has(local), `Primitive ${local}`);
      return { type: primitives.get(local) };
    }
    assert.equal(uri, namespace, `${element["@name"]}: type of another namespace`);
    return simple.get(local) ?? { type: local };
  };

  const types = {};
  // An element whose type is declared inline, as character content with
  // attributes (the 1.5 MeterValue value): an anonymous type, named after the
  // complex type and the element with a "/", which no XSD name contains. Its
  // character content is the field `value`, as the OCPP-J derivation names it.
  const simpleContentOf = (parent, element) => {
    const name = `${parent}/${element["@name"]}`;
    const keys = Object.keys(element).filter((key) => !key.startsWith("@") && key !== "#scope");
    assert.deepEqual(keys, [`{${XSD}}complexType`], `${name}: no type`);
    const inline = element[`{${XSD}}complexType`];
    const content = Object.keys(inline).filter((key) => !key.startsWith("@") && key !== "#scope");
    assert.deepEqual(content, [`{${XSD}}simpleContent`], `${name}: ${content}`);
    const extension = inline[`{${XSD}}simpleContent`][`{${XSD}}extension`];
    assert.ok(extension, `${name}: no extension`);
    const base = qname(extension["@base"], extension["#scope"]);
    assert.ok(base.uri === XSD && base.local === "string", `${name}: base ${base.local}`);
    const fields = [{ name: "value", type: "string", text: true }];
    for (const attribute of list(extension[`{${XSD}}attribute`])) {
      const use = attribute["@use"] ?? "optional";
      assert.ok(["optional", "required"].includes(use), `${name}: use ${use}`);
      const { type: of, ...restriction } = typeOf(attribute);
      assert.ok([...primitives.values()].includes(of), `${name}: attribute of type ${of}`);
      assert.ok(
        !fields.some((field) => field.name === attribute["@name"]),
        `${name}: ${attribute["@name"]} twice`,
      );
      fields.push({
        name: attribute["@name"],
        type: of,
        attribute: true,
        ...(use === "optional" ? { optional: true } : {}),
        ...restriction,
      });
    }
    types[name] = fields;
    return name;
  };
  for (const type of list(schema[`{${XSD}}complexType`])) {
    const keys = Object.keys(type).filter((key) => !key.startsWith("@") && key !== "#scope");
    for (const key of keys) {
      assert.ok(
        [`{${XSD}}sequence`, `{${XSD}}annotation`].includes(key),
        `${type["@name"]}: ${key}`,
      );
    }
    const elements = list(type[`{${XSD}}sequence`]?.[`{${XSD}}element`]);
    types[type["@name"]] = elements.map((element) => {
      const min = element["@minOccurs"] ?? "1";
      const max = element["@maxOccurs"] ?? "1";
      assert.ok(["0", "1"].includes(min), `${element["@name"]}: minOccurs ${min}`);
      assert.ok(["1", "unbounded"].includes(max), `${element["@name"]}: maxOccurs ${max}`);
      const { type: of, ...restriction } =
        element["@type"] === undefined
          ? { type: simpleContentOf(type["@name"], element) }
          : typeOf(element);
      return {
        name: element["@name"],
        type: of,
        ...(min === "0" ? { optional: true } : {}),
        ...(max === "unbounded" ? { list: true } : {}),
        ...restriction,
      };
    });
  }
  for (const fields of Object.values(types)) {
    for (const { name, type } of fields) {
      assert.ok(
        [...primitives.values()].includes(type) || type in types,
        `${name}: unknown type ${type}`,
      );
    }
  }

  const elements = new Map();
  let header;
  for (const element of list(schema[`{${XSD}}element`])) {
    const { type } = typeOf(element);
    if (element["@name"] === "chargeBoxIdentity") {
      assert.equal(type, "string");
      header = element["@name"];
      continue;
    }
    assert.ok(type in types, `${element["@name"]}: ${type}`);
    elements.set(element["@name"], type);
  }
  assert.equal(header, "chargeBoxIdentity", "No chargeBoxIdentity header element");

  const messages = new Map();
  for (const message of list(definitions[`{${WSDL}}message`])) {
    const parts = list(message[`{${WSDL}}part`]);
    assert.equal(parts.length, 1, `${message["@name"]}: one part`);
    const element = qname(parts[0]["@element"], parts[0]["#scope"]);
    assert.equal(element.uri, namespace);
    messages.set(message["@name"], element.local);
  }
  const portTypes = list(definitions[`{${WSDL}}portType`]);
  assert.equal(portTypes.length, 1, "One port type");
  const operations = {};
  for (const operation of list(portTypes[0][`{${WSDL}}operation`])) {
    const io = (key) => {
      const node = operation[`{${WSDL}}${key}`];
      const message = qname(node["@message"], node["#scope"]);
      const element = messages.get(message.local);
      assert.ok(elements.has(element), `${operation["@name"]}: ${key} element ${element}`);
      const declared = node[`@${prefixOf(node["#scope"], WSAW)}:Action`];
      if (declared !== undefined) {
        assert.ok(typeof declared === "string", `${operation["@name"]}: ${key} action`);
        return { element, type: elements.get(element), action: declared };
      }
      // Only a response may go undeclared: a request's action is never derived.
      assert.equal(key, "output", `${operation["@name"]}: an undeclared ${key} action`);
      const portType = portTypes[0]["@name"];
      const action = defaultAction(namespace, portType, operation, key, wsdlDelimiter(namespace));
      const alternate = defaultAction(namespace, portType, operation, key, "/");
      return {
        element,
        type: elements.get(element),
        action,
        ...(alternate !== action && { alternateActions: [alternate] }),
      };
    };
    operations[operation["@name"]] = { request: io("input"), response: io("output") };
  }
  // Named for the WS-Addressing default actions a peer may derive from it,
  // such as Apache CXF's for an undeclared Fault (#341).
  const portType = portTypes[0]["@name"];
  assert.ok(typeof portType === "string" && portType.length > 0, "A named port type");
  return { namespace, portType, operations, types };
}

/** The facets of a simple type: each one of `facets`, on a base it applies to. */
function restrictionOf(name, primitive, restriction) {
  const keys = Object.keys(restriction).filter((key) => !key.startsWith("@") && key !== "#scope");
  const found = {};
  for (const key of keys) {
    const facet = /^\{([^}]*)\}(.+)$/.exec(key);
    assert.ok(facet?.[1] === XSD && facets.has(facet[2]), `${name}: ${key}`);
    const local = facet[2];
    assert.equal(facets.get(local), primitive, `${name}: ${local} on ${primitive}`);
    const values = list(restriction[key]).map((item) => {
      const keysOf = Object.keys(item).filter((other) => other !== "#scope");
      assert.deepEqual(keysOf, ["@value"], `${name}: ${local} ${keysOf}`);
      return item["@value"];
    });
    if (local === "enumeration") {
      assert.equal(new Set(values).size, values.length, `${name}: repeated enumeration`);
      found.enumeration = values;
      continue;
    }
    assert.equal(values.length, 1, `${name}: ${local} repeated`);
    assert.match(values[0], /^(?:0|[1-9][0-9]*)$/, `${name}: ${local} ${values[0]}`);
    found[local] = Number(values[0]);
  }
  return found;
}

/**
 * The action of a message whose WSDL declares none, by the default action
 * pattern [target namespace][delimiter][port type name][delimiter][message
 * name], the delimiter not doubled where the namespace already ends with it. A
 * message name the WSDL leaves out is the operation's name followed by
 * "Request" or "Response". Only the OCPP 1.2 responses need it: every other
 * action is declared.
 *
 * The WS-Addressing WSDL binding the WSDLs use (wsaw, 2006/05) gives the
 * delimiter of `wsdlDelimiter`, the canonical action, which CXF with the WSDL
 * and Metro write. JAX-WS stacks publishing generated classes without the WSDL
 * write "/" whatever the scheme: SteVe 3.15.0 and CXF 4.2.5 do
 * (packages/soap/test/golden/legacy/README.md). That one becomes the response's
 * only alternate action.
 */
function defaultAction(namespace, portType, operation, key, delimiter) {
  const node = operation[`{${WSDL}}${key}`];
  const name = node["@name"] ?? `${operation["@name"]}${key === "input" ? "Request" : "Response"}`;
  const join = (base, path) =>
    base.endsWith(delimiter) || path.startsWith(delimiter)
      ? `${base}${path}`
      : `${base}${delimiter}${path}`;
  return join(join(namespace, portType), name);
}

/** The delimiter of the WSDL binding's default actions: ":" for the "urn" scheme, else "/". */
const wsdlDelimiter = (namespace) => (namespace.startsWith("urn:") ? ":" : "/");

function prefixOf(scope, uri) {
  for (const [prefix, value] of scope) if (value === uri && prefix !== "") return prefix;
  throw new Error(`No prefix for ${uri}`);
}

const pinnedServices = (manifest, version) => {
  const entry = manifest.releases.find((candidate) => candidate.version === version);
  assert.ok(entry?.soapServices, `No SOAP services pinned for ${version}`);
  return entry.soapServices;
};

/** The module of one version, from the text of its two pinned services. */
export function emitModule(version, services, texts) {
  const lines = [
    ...header,
    ...["csms", "station"].map(
      (role) => `// ${role}: ${basename(services[role].path)} sha256 ${services[role].sha256}`,
    ),
    "",
    `// OCPP ${version} SOAP services: the CSMS's (CentralSystemService) and the`,
    "// station's (ChargePointService), as the pinned WSDLs define them.",
    `export const services = ${JSON.stringify({
      csms: readService(texts.csms),
      station: readService(texts.station),
    })} as const;`,
    "",
  ];
  return lines.join("\n");
}

/** Formats a module as `vp fmt` formats the repository. */
async function format(module) {
  const scratch = await mkdtemp(join(tmpdir(), "soap-dialect-"));
  try {
    const file = join(scratch, "module.ts");
    await writeFile(file, module);
    execFileSync(join(root, "node_modules/.bin/vp"), ["fmt", file], { cwd: root, stdio: "pipe" });
    return await readFile(file, "utf8");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main(argv) {
  const mode = argv.includes("--write") ? "write" : argv.includes("--check") ? "check" : null;
  assert.ok(mode, "Pass --write or --check");
  const at = argv.indexOf("--wsdl-dir");
  const directory = at < 0 ? undefined : argv[at + 1];
  assert.ok(mode === "check" || directory, "--write needs --wsdl-dir");
  const manifest = JSON.parse(await readFile(join(root, sources), "utf8"));
  for (const { version, output } of targets) {
    const services = pinnedServices(manifest, version);
    const current = await readFile(join(root, output), "utf8").catch(() => "");
    for (const role of ["csms", "station"]) {
      const line = `// ${role}: ${basename(services[role].path)} sha256 ${services[role].sha256}`;
      if (mode === "check" && !current.includes(line)) {
        throw new Error(`${output} is not generated from the pinned ${role} WSDL`);
      }
    }
    if (!directory) continue;
    const texts = {};
    for (const role of ["csms", "station"]) {
      const bytes = await readFile(join(directory, basename(services[role].path)));
      assert.equal(sha256(bytes), services[role].sha256, `Digest of ${services[role].path}`);
      texts[role] = bytes.toString("utf8");
    }
    const module = await format(emitModule(version, services, texts));
    if (mode === "write") await writeFile(join(root, output), module);
    else if (module !== current) throw new Error(`${output} is out of date`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
