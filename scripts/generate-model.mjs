import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitPayloadTypes } from "./emit-payload-types.mjs";
import { fingerprint, readJson, supplements } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = "packages/sdk/src/model/generated";
const validationGenerated = "packages/sdk/src/validation/generated";
const output = `${generated}/actions.ts`;
const schemaManifest = "packages/sdk/schemas/manifest.json";
const sources = "packages/sdk/provenance/sources.json";
const header = [
  "// This file is generated, do not edit.",
  "// Regenerate with: node scripts/generate-model.mjs --write",
  "// formatVersion: 1",
];
// The single table driving payload type generation: one output module per
// OCPP version, built from that version's vendored schemas. A JSON schema
// file stem names its root type, except OCPP 1.6 requests, whose files are
// named after the action.
// Each version also gets a schema set module importing those same schemas.
const generatedVersions = [
  { version: "1.6", folder: "v16", rootType: rootTypeFor16 },
  { version: "2.0.1", folder: "v201", rootType: (stem) => stem },
  { version: "2.1", folder: "v21", rootType: (stem) => stem },
].map((target) => ({
  ...target,
  output: `${generated}/${target.folder}.ts`,
  schemaSet: `${validationGenerated}/${target.folder}.ts`,
}));
const versions = generatedVersions.map(({ version }) => version);

function rootTypeFor16(stem) {
  return stem.endsWith("Response") ? stem : `${stem}Request`;
}
const kinds = ["CALL", "SEND"];
const roles = ["station", "csms", "local-controller"];

function selectBinding(bindings, version) {
  const matches = bindings.filter(
    (binding) => binding.version === version && binding.binding === "json",
  );
  assert.equal(matches.length, 1, `Expected one OCPP ${version}/json binding`);
  return matches[0];
}

function compareRoutes(left, right) {
  return (
    roles.indexOf(left.sender) - roles.indexOf(right.sender) ||
    roles.indexOf(left.receiver) - roles.indexOf(right.receiver)
  );
}

function buildCatalog(version, { types }, { rules }) {
  const routes = new Map();
  for (const { type, sender, receiver, actions } of rules) {
    assert(kinds.includes(type), `Invalid message type ${type} in OCPP ${version}`);
    assert(roles.includes(sender) && roles.includes(receiver), `Invalid role in OCPP ${version}`);
    for (const action of actions) {
      const key = `${type}:${action}`;
      const known = routes.get(key) ?? [];
      if (!known.some((route) => route.sender === sender && route.receiver === receiver)) {
        known.push({ sender, receiver });
      }
      routes.set(key, known);
    }
  }
  for (const kind of kinds) {
    const inventoried = [...(types[kind] ?? [])].sort();
    const routed = [
      ...new Set(rules.filter(({ type }) => type === kind).flatMap(({ actions }) => actions)),
    ].sort();
    assert.deepEqual(
      routed,
      inventoried,
      `Action set mismatch for OCPP ${version} ${kind} between inventory.json and directions.json`,
    );
  }
  const actions = [...new Set(kinds.flatMap((kind) => types[kind] ?? []))].sort();
  return Object.fromEntries(
    actions.map((action) => [
      action,
      Object.fromEntries(
        kinds.map((kind) => [
          kind,
          [...(routes.get(`${kind}:${action}`) ?? [])].sort(compareRoutes),
        ]),
      ),
    ]),
  );
}

// One static JSON import per schema, keyed by catalog action: a CALL action
// names its request and response roots, a SEND action its own root.
function emitSchemaSet(version, entries, callActions, sendActions) {
  const byType = new Map(entries.map((entry) => [entry.typeName, entry]));
  const imports = [];
  const map = (actions, typeName, suffix) =>
    actions.map((action) => {
      const entry = byType.get(typeName(action));
      assert(entry, `No schema for ${typeName(action)} in OCPP ${version}`);
      byType.delete(entry.typeName);
      const binding = action + suffix;
      const path = `../../../${entry.source.replace(/^packages\/sdk\//, "")}`;
      imports.push(`import ${binding} from ${JSON.stringify(path)} with { type: "json" };`);
      return `    ${action}: ${binding},`;
    });
  const request = map(callActions, (action) => `${action}Request`, "Request");
  const response = map(callActions, (action) => `${action}Response`, "Response");
  const send = map(sendActions, (action) => action, "Send");
  assert.deepEqual([...byType.keys()], [], `Schemas of OCPP ${version} used by no action`);
  return [
    'import type { VersionSchemas } from "../schemas.js";',
    ...imports,
    "",
    `export const schemas: VersionSchemas<${JSON.stringify(version)}> = {`,
    `  version: ${JSON.stringify(version)},`,
    "  request: {",
    ...request,
    "  },",
    "  response: {",
    ...response,
    "  },",
    "  send: {",
    ...send,
    "  },",
    "};",
    "",
  ].join("\n");
}

function format(path, source) {
  const result = spawnSync(
    join(root, "node_modules/.bin/vp"),
    ["fmt", "--stdin-filepath=" + path],
    { cwd: root, input: source, encoding: "utf8" },
  );
  assert.equal(result.status, 0, `Formatter failed: ${result.error ?? result.stderr}`);
  return result.stdout;
}

// The archives a release declares as schema sources: its own archive, then
// each supplement nested under it (sources.json), each with its header keys.
function declaredArchives(release) {
  return [
    { key: "archiveSha256", archive: release.archive },
    ...[...supplements.keys()]
      .filter((key) => Object.hasOwn(release, key))
      .map((key) => ({
        key: `${key}ArchiveSha256`,
        edition: { key: `${key}Edition`, value: release[key].edition },
        archive: release[key].archive,
      })),
  ];
}

async function loadSchemas(directory, manifest, { version, rootType }, release) {
  const files = manifest.files
    .filter((file) => file.version === version)
    .sort((left, right) => (left.path < right.path ? -1 : 1));
  assert(files.length > 0, `No vendored schemas for OCPP ${version}`);
  const archives = declaredArchives(release);
  for (const { archive } of files) {
    assert(
      archives.some((declared) => declared.archive.sha256 === archive.sha256),
      `Archive mismatch for ${version}: ${archive.file} is not declared by the release`,
    );
  }
  for (const { archive } of archives) {
    assert(
      files.some((file) => file.archive.sha256 === archive.sha256),
      `No vendored schemas from ${archive.file} for OCPP ${version}`,
    );
  }
  const entries = await Promise.all(
    files.map(async ({ path }) => ({
      typeName: rootType(basename(path, ".json")),
      schema: await readJson(directory, path),
      source: path,
    })),
  );
  const archiveHeader = archives.flatMap(({ key, edition, archive }) => [
    ...(edition ? [`// ${edition.key}: ${edition.value}`] : []),
    `// ${key}: ${archive.sha256}`,
  ]);
  return { entries, archiveHeader };
}

async function generateVersionModules(directory, catalog) {
  const [manifest, { releases }] = await Promise.all([
    readJson(directory, schemaManifest),
    readJson(directory, sources),
  ]);
  assert.equal(manifest.formatVersion, 1);
  const manifestSha256 = fingerprint(manifest);
  return Promise.all(
    generatedVersions.map(async (target) => {
      const release = releases.find(({ version }) => version === target.version);
      assert(release, `No release for OCPP ${target.version} in sources.json`);
      const { entries, archiveHeader } = await loadSchemas(directory, manifest, target, release);
      const actionsOf = (kind) =>
        Object.entries(catalog[target.version])
          .filter(([, routes]) => routes[kind].length > 0)
          .map(([action]) => action);
      const headed = (body) =>
        [
          ...header,
          `// ocppVersion: ${target.version}`,
          `// edition: ${release.edition}`,
          ...archiveHeader,
          `// schemaManifestSha256: ${manifestSha256}`,
          "",
          body,
        ].join("\n");
      const callActions = actionsOf("CALL");
      const sendActions = actionsOf("SEND");
      const types = headed(emitPayloadTypes(entries, callActions, sendActions));
      const schemaSet = headed(emitSchemaSet(target.version, entries, callActions, sendActions));
      return [
        [target.output, format(target.output, types)],
        [target.schemaSet, format(target.schemaSet, schemaSet)],
      ];
    }),
  ).then((outputs) => outputs.flat());
}

async function loadActionCatalog(directory) {
  const [inventory, directions] = await Promise.all([
    readJson(directory, "normative/inventory.json"),
    readJson(directory, "normative/directions.json"),
  ]);
  assert.equal(inventory.formatVersion, 1);
  assert.equal(directions.formatVersion, 1);
  const catalog = Object.fromEntries(
    versions.map((version) => [
      version,
      buildCatalog(
        version,
        selectBinding(inventory.bindings, version),
        selectBinding(directions.bindings, version),
      ),
    ]),
  );
  return { catalog, inventory, directions };
}

function generateActionCatalog({ catalog, inventory, directions }) {
  const source = [
    ...header,
    `// inventorySha256: ${fingerprint(inventory)}`,
    `// directionRulesSha256: ${fingerprint(directions)}`,
    "",
    `export const actionCatalog = ${JSON.stringify(catalog, null, 2).replace(
      /\{\s+"sender": ("[^"]+"),\s+"receiver": ("[^"]+")\s+\}/g,
      "{ sender: $1, receiver: $2 }",
    )} as const;`,
    "",
  ].join("\n");
  return format(output, source);
}

/** @returns {Promise<Record<string, string>>} Generated source by repository path. */
export async function generateModel(directory = root) {
  const actions = await loadActionCatalog(directory);
  const versionModules = await generateVersionModules(directory, actions.catalog);
  return Object.fromEntries([[output, generateActionCatalog(actions)], ...versionModules]);
}

export async function checkModel(directory = root) {
  for (const [path, expected] of Object.entries(await generateModel(directory))) {
    const actual = await readFile(join(directory, path), "utf8").catch((error) => {
      if (error.code === "ENOENT") assert.fail(`${path} is missing. Regenerate it with --write.`);
      throw error;
    });
    assert(actual === expected, `${path} is stale. Regenerate it with --write.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  switch (process.argv[2]) {
    case "--write":
      for (const [path, source] of Object.entries(await generateModel(root))) {
        await writeFile(join(root, path), source);
      }
      break;
    case "--check":
      await checkModel();
      break;
    default:
      throw new Error("Expected --check or --write");
  }
}
