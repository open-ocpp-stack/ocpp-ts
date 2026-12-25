import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitPayloadTypes } from "./emit-payload-types.mjs";
import { fingerprint, readJson, validateFeatureProfiles, validateSources } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = "packages/sdk/src/model/generated";
const validationGenerated = "packages/sdk/src/validation/generated";
const output = `${generated}/actions.ts`;
// Named after no binding: what `model` and `rpc` reach has no SOAP or XML in its path.
const bindingOutput = `${generated}/bindings.ts`;
const profileOutput = `${generated}/feature-profiles.ts`;
const vendoredManifest = "packages/sdk/schemas/manifest.json";
const derivedManifest = "packages/sdk/derived-schemas/manifest.json";
const sources = "packages/sdk/provenance/sources.json";
const divergenceRules = "normative/legacy-divergences.json";
const featureProfiles = "normative/feature-profiles.json";
const header = [
  "// This file is generated, do not edit.",
  "// Regenerate with: node scripts/generate-model.mjs --write",
  "// formatVersion: 1",
];
// The single table driving payload type generation: one output module per
// OCPP version, built from that version's vendored schemas, or from the schemas
// derived from its WSDLs for the versions OCA published no JSON schema for. A
// JSON schema file stem names its root type, except requests up to OCPP 1.6,
// whose files are named after the action.
// Each version also gets a schema set module importing those same schemas, with
// the divergence rules of its version when the schemas are derived.
const generatedVersions = [
  { version: "1.2", folder: "v12", rootType: rootTypeFor16, derived: true },
  { version: "1.5", folder: "v15", rootType: rootTypeFor16, derived: true },
  { version: "1.6", folder: "v16", rootType: rootTypeFor16 },
  { version: "2.0.1", folder: "v201", rootType: (stem) => stem },
  { version: "2.1", folder: "v21", rootType: (stem) => stem },
].map((target) => ({
  ...target,
  output: `${generated}/${target.folder}.ts`,
  schemaSet: `${validationGenerated}/${target.folder}.ts`,
}));
const versions = generatedVersions.map(({ version }) => version);
// One format takes well under a second locally, and CI runners are about 2.4x
// slower: 20 s leaves a wide margin on a loaded machine, and stays under the
// 30 s of the generator's tests, so that a stuck formatter is what they report.
const formatterTimeout = 20_000;
const defaultFormatter = {
  command: join(root, "node_modules/.bin/vp"),
  args: ["fmt"],
  timeout: formatterTimeout,
};
// The time a killed formatter and its children have to release their streams.
const releaseDelay = 500;
// Of bytes, for each output stream. The modules are read back from files, so
// the streams only carry a summary and diagnostics: all the modules together
// take about 300 KB, which leaves room to quote each one in full.
const outputBound = 2 ** 20;
const interruptions = ["SIGINT", "SIGTERM", "SIGHUP"];
// A leading blank line, which the formatter removes, tells a module it skipped
// from one that is emitted as it is formatted.
const unformatted = "\n";

function rootTypeFor16(stem) {
  return stem.endsWith("Response") ? stem : `${stem}Request`;
}
const kinds = ["CALL", "SEND"];
const roles = ["station", "csms", "local-controller"];

function selectBinding(bindings, version, name = "json") {
  const matches = bindings.filter(
    (binding) => binding.version === version && binding.binding === name,
  );
  assert.equal(matches.length, 1, `Expected one OCPP ${version}/${name} binding`);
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

// What the `/*!` comment of each schema set says of its schemas: most bundlers keep such
// a comment by default in an application whose bundle has no file of the package left (#420). It
// points at the notices, and states no term that they do not.
const ofOca = (version) =>
  `OCPP ${version} JSON schemas, published by the Open Charge Alliance (https://openchargealliance.org).`;
const byNd = "CC BY-ND 4.0 (https://creativecommons.org/licenses/by-nd/4.0/)";
const ofWsdls = (version, copyright) =>
  `JSON schemas derived from the OCPP ${version} WSDLs, copyright ${copyright}, by the Open OCPP Stack project. They are not Open Charge Alliance schemas.`;
const schemaCredits = {
  1.2: [ofWsdls("1.2", "Logica 2010")],
  1.5: [ofWsdls("1.5", "e-laad.nl")],
  1.6: [ofOca("1.6"), `Security Whitepaper schemas: copyright 2026 Open Charge Alliance, ${byNd}.`],
  "2.0.1": [ofOca("2.0.1")],
  2.1: [ofOca("2.1"), `Copyright Open Charge Alliance, ${byNd}.`],
};

function emitLegalComment({ version, derived = false }) {
  const credits = schemaCredits[version];
  assert(credits, `No credits for the schemas of OCPP ${version}`);
  const directory = derived ? "derived-schemas" : "schemas";
  return [
    "/*!",
    ...credits.map((line) => ` * ${line}`),
    ` * Attribution and terms: ${directory}/NOTICE.md and provenance/NOTICE.md of the npm package @open-ocpp-stack/ocpp-ts.`,
    " */",
  ];
}

// The actions of the JSON catalog that the SOAP binding of `version` does not have. The
// catalog describes both bindings but for these, so any other difference is refused.
function buildJsonOnlyActions(version, jsonCatalog, soapCatalog) {
  for (const [action, routes] of Object.entries(soapCatalog)) {
    const name = `${action} of OCPP ${version}/soap`;
    assert.deepEqual(routes.SEND, [], `${name} is a SEND action`);
    assert.deepEqual(routes, jsonCatalog[action], `${name} differs from its JSON routes`);
  }
  return Object.keys(jsonCatalog).filter((action) => !Object.hasOwn(soapCatalog, action));
}

// One static JSON import per schema, keyed by catalog action: a CALL action
// names its request and response roots, a SEND action its own root. A version
// without divergence rules has no such key.
function emitSchemaSet(target, entries, callActions, sendActions, rules) {
  const { version } = target;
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
    // Beside the value, not at the top: it goes with the schemas that the bundle keeps.
    ...emitLegalComment(target),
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
    ...(rules.length > 0 ? [`  divergences: ${JSON.stringify(rules)},`] : []),
    "};",
    "",
  ].join("\n");
}

// Formats the files `paths` of `directory` in place. Rejects when the formatter fails, and
// only once it has ended.
//
// The formatter leads a process group: killing `vp` alone would leave `oxfmt`
// writing in `directory`. The group is not the terminal's, whose signals must
// then be passed on. POSIX only: untested on Windows, which has no such group.
function format(directory, paths, { command, args, timeout }) {
  return new Promise((resolve, reject) => {
    const modules = paths.join(", ");
    const fail = (cause) => reject(new Error(`Formatter failed on ${modules}: ${cause}`));
    let child;
    let stopped;
    let release;
    const stop = (failure) => {
      if (stopped) return;
      stopped = new Error(`Formatter ${failure} on ${modules}`);
      try {
        // SIGKILL, since a formatter that traps SIGTERM would outlive the timeout.
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has already ended: the only failure of kill(2) on a group of
        // one's own, ESRCH, or EPERM on macOS when only zombies are left.
      }
      // "close" also waits for the children that hold the streams, as `oxfmt`
      // does, to end. One that left the group is not waited for any longer.
      release = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, releaseDelay);
    };
    // Only while the formatter runs: at any other time a signal ends the
    // generator at once, at worst leaving its temporary directory. Listening
    // starts before the formatter does, which may run before `spawn` returns
    // to a busy generator; the listener itself runs once `child` is set.
    const interrupt = (signal) => stop(`interrupted by ${signal}`);
    const unlisten = () => {
      for (const name of interruptions) process.off(name, interrupt);
    };
    for (const signal of interruptions) process.once(signal, interrupt);
    try {
      child = spawn(command, [...args, ...paths.map((path) => join(directory, path))], {
        cwd: root,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      // Some failures to start are thrown, such as ENOTDIR and E2BIG.
      unlisten();
      fail(error);
      return;
    }
    // Without a process there may be no streams either, and "error" tells why.
    // Once there is one, "close" settles.
    child.on("error", (error) => child.pid === undefined && fail(error));
    if (child.pid === undefined) {
      unlisten();
      return;
    }

    // The timeout of `spawn` would be cleared by "exit", before "close".
    const timer = setTimeout(() => stop(`timed out after ${timeout} ms`), timeout);

    const kept = [];
    for (const name of ["stdout", "stderr"]) {
      let size = 0;
      child[name].on("data", (chunk) => {
        size += chunk.length;
        if (size > outputBound) stop(`wrote more than ${outputBound} bytes to ${name}`);
        else if (name === "stderr") kept.push(chunk);
      });
    }
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(release);
      unlisten();
      if (stopped) reject(stopped);
      else if (code === 0) resolve();
      else {
        // Only the repository paths mean something once `directory` is removed.
        const reported = Buffer.concat(kept).toString().replaceAll(join(directory, "/"), "");
        fail(reported || (signal ? `signal ${signal}` : `exit code ${code}`));
      }
    });
  });
}

// Reads a file that the formatter deleted as an empty one.
async function readFormatted(file) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

// Formats all the modules with one process, in a directory out of reach of the
// repository's ignore rules, which would skip them silently.
async function formatModules(modules, formatter) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-generate-model-"));
  const remove = () => rm(directory, { recursive: true, force: true });
  let formatted;
  try {
    for (const [path, source] of modules) {
      await mkdir(dirname(join(directory, path)), { recursive: true });
      await writeFile(join(directory, path), unformatted + source);
    }
    await format(
      directory,
      modules.map(([path]) => path),
      formatter,
    );
    formatted = await Promise.all(
      modules.map(async ([path]) => [path, await readFormatted(join(directory, path))]),
    );
    // The formatter exits with 0 when it skips a file.
    const faulty = formatted.filter(([, source]) => !source || source.startsWith(unformatted));
    const names = faulty.map(([path]) => path).join(", ");
    assert(faulty.length === 0, `Formatter left ${names} missing, empty or unformatted`);
  } catch (error) {
    // Which matters more than a failure to remove the directory.
    await remove().catch(() => {});
    throw error;
  }
  await remove();
  return formatted;
}

// The archives a release declares as schema sources: its own archive, then
// each supplement nested under it, with the header lines that identify it.
function declaredArchives({ archive: own, supplements = [] }) {
  return [
    { archive: own, header: [`// archiveSha256: ${own.sha256}`] },
    ...supplements.map(({ id, edition, archive }) => ({
      archive,
      header: [
        `// supplement: ${id} Edition ${edition}`,
        `// supplementArchiveSha256: ${archive.sha256}`,
      ],
    })),
  ];
}

function declaredWsdls({ soapServices }) {
  return [soapServices.csms, soapServices.station];
}

// The header lines naming the sources of a version's schemas.
function sourceHeader({ version, derived }, release, manifest) {
  const archives = declaredArchives(release).flatMap((declared) => declared.header);
  if (!derived) {
    return [
      `// edition: ${release.edition}`,
      ...archives,
      `// schemaManifestSha256: ${fingerprint(manifest)}`,
    ];
  }
  return [
    `// Schemas derived by this project from the OCPP ${version} WSDLs, not published by the Open Charge Alliance.`,
    ...archives,
    ...declaredWsdls(release).map(({ path, sha256 }) => `// wsdlSha256 (${path}): ${sha256}`),
    `// derivedSchemaManifestSha256: ${fingerprint(manifest)}`,
    ...manifest.files
      .filter((file) => file.version === version && file.exception !== undefined)
      .map(({ path, exception }) => `// derivedSchemaException: ${exception} (${path})`),
  ];
}

// Each schema comes from declared WSDLs, and each declared WSDL gives schemas.
function checkWsdls(files, version, wsdls) {
  for (const { path, members } of files) {
    assert(
      members.length > 0 &&
        members.every((member) =>
          wsdls.some((wsdl) => wsdl.path === member.path && wsdl.sha256 === member.sha256),
        ),
      `WSDL mismatch for ${version}: ${path} does not come from the declared WSDLs`,
    );
  }
  for (const wsdl of wsdls) {
    assert(
      files.some(({ members }) => members.some(({ path }) => path === wsdl.path)),
      `No derived schemas from ${wsdl.path} for OCPP ${version}`,
    );
  }
}

async function loadSchemas(directory, manifest, { version, rootType, derived }, release) {
  const origin = derived ? "derived" : "vendored";
  const archives = declaredArchives(release);
  const files = manifest.files
    .filter((file) => file.version === version)
    .sort((left, right) => (left.path < right.path ? -1 : 1));
  assert(files.length > 0, `No ${origin} schemas for OCPP ${version}`);
  for (const { archive } of files) {
    assert(
      archives.some((declared) => declared.archive.sha256 === archive.sha256),
      `Archive mismatch for ${version}: ${archive.file} is not declared by the release`,
    );
  }
  for (const { archive } of archives) {
    assert(
      files.some((file) => file.archive.sha256 === archive.sha256),
      `No ${origin} schemas from ${archive.file} for OCPP ${version}`,
    );
  }
  if (derived) checkWsdls(files, version, declaredWsdls(release));
  return Promise.all(
    files.map(async ({ path }) => ({
      typeName: rootType(basename(path, ".json")),
      schema: await readJson(directory, path),
      source: path,
    })),
  );
}

// provenance.mjs checks the rules themselves, this only that each has a module.
async function loadDivergences(directory, catalog) {
  const divergences = await readJson(directory, divergenceRules);
  const { formatVersion, rules } = divergences;
  assert.equal(
    formatVersion,
    1,
    `Unsupported formatVersion ${formatVersion} of ${divergenceRules}`,
  );
  const derivedVersions = generatedVersions
    .filter(({ derived }) => derived)
    .map(({ version }) => version);
  for (const { id, version, action } of rules) {
    assert(
      derivedVersions.includes(version),
      `Divergence rule ${id} of OCPP ${version}, which has no derived schemas`,
    );
    assert(
      Object.hasOwn(catalog[version], action) && catalog[version][action].CALL.length > 0,
      `Divergence rule ${id} names ${action}, not a CALL action of OCPP ${version}`,
    );
  }
  return divergences;
}

async function emitVersionModules(directory, catalog, releases) {
  const [vendored, derived, divergences] = await Promise.all([
    readJson(directory, vendoredManifest),
    readJson(directory, derivedManifest),
    loadDivergences(directory, catalog),
  ]);
  assert.equal(vendored.formatVersion, 1);
  assert.equal(derived.formatVersion, 1);
  return Promise.all(
    generatedVersions.map(async (target) => {
      const release = releases.find(({ version }) => version === target.version);
      assert(release, `No release for OCPP ${target.version} in sources.json`);
      const manifest = target.derived ? derived : vendored;
      const entries = await loadSchemas(directory, manifest, target, release);
      const actionsOf = (kind) =>
        Object.entries(catalog[target.version])
          .filter(([, routes]) => routes[kind].length > 0)
          .map(([action]) => action);
      const headed = (body, ownSources = []) =>
        [
          ...header,
          `// ocppVersion: ${target.version}`,
          ...sourceHeader(target, release, manifest),
          ...ownSources,
          "",
          body,
        ].join("\n");
      const callActions = actionsOf("CALL");
      const sendActions = actionsOf("SEND");
      const types = headed(emitPayloadTypes(entries, callActions, sendActions));
      const rules = divergences.rules
        .filter(({ version }) => version === target.version)
        .map(({ version: _version, ...rule }) => rule);
      const schemaSet = headed(
        emitSchemaSet(target, entries, callActions, sendActions, rules),
        rules.length > 0 ? [`// specificationDivergencesSha256: ${fingerprint(divergences)}`] : [],
      );
      return [
        [target.output, types],
        [target.schemaSet, schemaSet],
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
  const catalogOf = (version, name) =>
    buildCatalog(
      version,
      selectBinding(inventory.bindings, version, name),
      selectBinding(directions.bindings, version, name),
    );
  const catalog = Object.fromEntries(
    versions.map((version) => [version, catalogOf(version, "json")]),
  );
  const jsonOnlyActions = Object.fromEntries(
    versions
      .filter((version) =>
        inventory.bindings.some(
          (binding) => binding.version === version && binding.binding === "soap",
        ),
      )
      .map((version) => [
        version,
        buildJsonOnlyActions(version, catalog[version], catalogOf(version, "soap")),
      ]),
  );
  return { catalog, jsonOnlyActions, inventory, directions };
}

function actionHeader({ inventory, directions }) {
  return [
    ...header,
    `// inventorySha256: ${fingerprint(inventory)}`,
    `// directionRulesSha256: ${fingerprint(directions)}`,
    "",
  ];
}

function emitBindings(actions) {
  return [
    ...actionHeader(actions),
    "// One key per version that has a SOAP binding, with the actions it has on JSON only.",
    `export const jsonOnlyActions = ${JSON.stringify(actions.jsonOnlyActions)} as const;`,
    "",
  ].join("\n");
}

function emitActionCatalog({ catalog, ...actions }) {
  return [
    ...actionHeader(actions),
    `export const actionCatalog = ${JSON.stringify(catalog, null, 2).replace(
      /\{\s+"sender": ("[^"]+"),\s+"receiver": ("[^"]+")\s+\}/g,
      "{ sender: $1, receiver: $2 }",
    )} as const;`,
    "",
  ].join("\n");
}

// The validation checks that the profiles partition the core actions of the inventory.
async function emitFeatureProfiles(directory, sourceManifest, inventory) {
  const file = await readJson(directory, featureProfiles);
  validateFeatureProfiles(file, { sources: sourceManifest, inventory });
  const profiles = Object.fromEntries(file.profiles.map(({ id, actions }) => [id, actions]));
  return [
    ...header,
    `// ocppVersion: ${file.version}`,
    `// inventorySha256: ${fingerprint(inventory)}`,
    `// featureProfilesSha256: ${fingerprint(file)}`,
    "",
    "// The actions per feature profile, in the order of section 9.1.29.",
    `export const featureProfiles = ${JSON.stringify(profiles)} as const;`,
    "",
  ].join("\n");
}

/** @returns {Promise<Record<string, string>>} Generated source by repository path. */
export async function generateModel(directory = root, { formatter = defaultFormatter } = {}) {
  const sourceManifest = await readJson(directory, sources);
  validateSources(sourceManifest);
  const actions = await loadActionCatalog(directory);
  // Every module is emitted before they are formatted, which costs most.
  const modules = [
    [output, emitActionCatalog(actions)],
    [bindingOutput, emitBindings(actions)],
    [profileOutput, await emitFeatureProfiles(directory, sourceManifest, actions.inventory)],
    ...(await emitVersionModules(directory, actions.catalog, sourceManifest.releases)),
  ];
  return Object.fromEntries(await formatModules(modules, formatter));
}

/** Compares the generated files of `directory` with `model`, by default its own generation. */
export async function checkModel(directory = root, model = generateModel(directory)) {
  for (const [path, expected] of Object.entries(await model)) {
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
