import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fingerprint, readJson } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = "packages/sdk/src/model/generated/actions.ts";
const versions = ["1.6", "2.0.1", "2.1"];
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

function format(source) {
  const result = spawnSync(
    join(root, "node_modules/.bin/vp"),
    ["fmt", "--stdin-filepath=" + output],
    { cwd: root, input: source, encoding: "utf8" },
  );
  assert.equal(result.status, 0, `Formatter failed: ${result.error ?? result.stderr}`);
  return result.stdout;
}

export async function generateModel(directory = root) {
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
  const source = [
    "// This file is generated, do not edit.",
    "// Regenerate with: node scripts/generate-model.mjs --write",
    "// formatVersion: 1",
    `// inventorySha256: ${fingerprint(inventory)}`,
    `// directionRulesSha256: ${fingerprint(directions)}`,
    "",
    `export const actionCatalog = ${JSON.stringify(catalog, null, 2).replace(
      /\{\s+"sender": ("[^"]+"),\s+"receiver": ("[^"]+")\s+\}/g,
      "{ sender: $1, receiver: $2 }",
    )} as const;`,
    "",
  ].join("\n");
  return format(source);
}

export async function checkModel(directory = root) {
  const [expected, actual] = await Promise.all([
    generateModel(directory),
    readFile(join(directory, output), "utf8"),
  ]);
  assert.equal(actual, expected, "Action catalog is stale. Regenerate it with --write.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  switch (process.argv[2]) {
    case "--write":
      await writeFile(join(root, output), await generateModel(root));
      break;
    case "--check":
      await checkModel();
      break;
    default:
      throw new Error("Expected --check or --write");
  }
}
