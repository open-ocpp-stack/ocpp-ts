import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const published = "packages/sdk/provenance";
const schemas = "packages/sdk/schemas";
const unlistedSchemaFiles = new Set(["NOTICE.md", "manifest.json"]);
const editions = new Map([
  ["1.6", 2],
  ["2.0.1", 4],
  ["2.1", 2],
]);
const roles = ["station", "csms", "local-controller"];
// Supplementary OCA archives nested under a release, keyed as in sources.json.
const supplementTitles = new Map([["securityWhitepaper", "Security Whitepaper"]]);

export function supplementsOf(release) {
  return [...supplementTitles]
    .filter(([key]) => Object.hasOwn(release, key))
    .map(([key, title]) => ({ ...release[key], key, title }));
}

export async function readJson(directory, file) {
  return JSON.parse(await readFile(join(directory, file), "utf8"));
}

export function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function verifySources(manifest, inventory, notice) {
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.publisher, "Open Charge Alliance");
  assert.equal(manifest.notice, "NOTICE.md");
  assert.match(notice, /https:\/\/creativecommons\.org\/licenses\/by-nd\/4\.0\//);
  assert.deepEqual(
    manifest.releases.map(({ version, edition }) => [version, edition]),
    [...editions],
  );
  const archiveDigests = {};
  const headings = notice.split("\n");
  function requireHeading(heading) {
    assert(headings.includes(heading), `NOTICE.md is missing ${heading}`);
  }
  function recordArchive(archive) {
    assert.match(
      archive.url,
      /^https:\/\/openchargealliance\.org\/download\/[a-f0-9]+$/,
      `Invalid OCA download URL for ${archive.file}`,
    );
    assert.match(archive.sha256, /^[a-f0-9]{64}$/);
    assert(!Object.hasOwn(archiveDigests, archive.file), `Duplicate archive ${archive.file}`);
    archiveDigests[archive.file] = archive.sha256;
  }

  for (const release of manifest.releases) {
    const { version, edition, archive, errata } = release;
    requireHeading(`## OCPP ${version} Edition ${edition}`);
    assert(errata.length > 0, `Missing errata for ${version}`);
    recordArchive(archive);
    for (const entry of errata) {
      assert.match(entry.sha256, /^[a-f0-9]{64}$/);
      assert(entry.revision, `Missing errata revision for ${version}`);
      if (entry.archive) recordArchive(entry.archive);
    }
    for (const { title, ...supplement } of supplementsOf(release)) {
      assert(Number.isInteger(supplement.edition), `Missing ${title} edition for ${version}`);
      requireHeading(`## OCPP ${version} ${title} Edition ${supplement.edition}`);
      recordArchive(supplement.archive);
      for (const artifact of [supplement.specification, supplement.jsonSchema]) {
        assert(artifact.path, `Missing ${title} artifact path for ${version}`);
        assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
      }
      assert(supplement.jsonSchema.directory, `Missing ${title} schema directory for ${version}`);
    }
  }
  assert.deepEqual(archiveDigests, inventory.verifiedArchives, "Unverified OCA source digest");
}

function generateBinding({ version, binding, types, receivingServices }, rules) {
  const exchanges = Object.fromEntries(
    roles.map((role) => [
      role,
      {
        CALL: new Set(),
        CALLRESULT: new Set(),
        CALLERROR: new Set(),
        CALLRESULTERROR: new Set(),
        SEND: new Set(),
      },
    ]),
  );
  const covered = { CALL: new Set(), SEND: new Set() };
  const routes = new Set();
  for (const { type, sender, receiver, source, actions } of rules) {
    assert(Object.hasOwn(covered, type), `Invalid message type ${type}`);
    assert(roles.includes(sender) && roles.includes(receiver) && sender !== receiver);
    assert(source.trim(), `Missing direction evidence for ${type} ${sender} → ${receiver}`);
    for (const action of actions) {
      assert(
        types[type].includes(action),
        `${action} has no ${type} inventory entry in OCPP ${version} ${binding}`,
      );
      const route = `${type}:${sender}:${receiver}:${action}`;
      assert(!routes.has(route), `Duplicate direction rule ${route}`);
      routes.add(route);
      assert(
        binding !== "soap" || receivingServices[receiver].includes(action),
        `SOAP target service ${receiver} does not expose ${action}`,
      );
      exchanges[sender][type].add(action);
      covered[type].add(action);
      if (type === "CALL") {
        exchanges[receiver].CALLRESULT.add(action);
        if (binding === "json") exchanges[receiver].CALLERROR.add(action);
        if (version === "2.1") exchanges[sender].CALLRESULTERROR.add(action);
      }
    }
  }

  if (binding === "soap") {
    for (const [receiver, actions] of Object.entries(receivingServices)) {
      assert.deepEqual(
        [...exchanges[receiver].CALLRESULT].sort(),
        actions,
        `Missing direction rule for a WSDL operation on ${receiver}`,
      );
    }
  }
  for (const [type, actions] of Object.entries(types)) {
    assert.deepEqual(
      [...covered[type]].sort(),
      actions,
      `No direction rule for an inventoried ${type} in OCPP ${version} ${binding}`,
    );
  }
  return {
    version,
    binding,
    actions: Object.fromEntries(
      roles.map((role) => [
        role,
        Object.fromEntries(
          Object.entries(exchanges[role]).map(([type, actions]) => [type, [...actions].sort()]),
        ),
      ]),
    ),
  };
}

async function generateCapabilities(directory) {
  const [manifest, inventory, directions, notice] = await Promise.all([
    readJson(directory, `${published}/sources.json`),
    readJson(directory, "normative/inventory.json"),
    readJson(directory, "normative/directions.json"),
    readFile(join(directory, published, "NOTICE.md"), "utf8"),
  ]);
  assert.equal(inventory.formatVersion, 1);
  assert.equal(directions.formatVersion, 1);
  verifySources(manifest, inventory, notice);
  const key = ({ version, binding }) => `${version}/${binding}`;
  const supported = ["1.6/json", "1.6/soap", "2.0.1/json", "2.1/json"];
  assert.deepEqual(inventory.bindings.map(key), supported);
  assert.deepEqual(directions.bindings.map(key), supported);
  return {
    formatVersion: 1,
    sourceManifestSha256: fingerprint(manifest),
    inventorySha256: fingerprint(inventory),
    directionRulesSha256: fingerprint(directions),
    bindings: inventory.bindings.map((binding, index) =>
      generateBinding(binding, directions.bindings[index].rules),
    ),
  };
}

export async function checkProvenance(directory = root) {
  const expected = await generateCapabilities(directory);
  const actual = await readJson(directory, `${published}/capabilities.json`);
  assert.deepEqual(actual, expected, "Capability matrix is stale. Regenerate it with --write.");
  return actual;
}

export async function checkSchemas(directory = root) {
  const base = join(directory, schemas);
  const manifest = await readJson(base, "manifest.json");
  assert.equal(manifest.formatVersion, 1);
  const files = (await readdir(base, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter((path) => !unlistedSchemaFiles.has(path.slice(schemas.length + 1)))
    .sort();
  for (const name of unlistedSchemaFiles) await readFile(join(base, name));
  const listed = manifest.files.map(({ path }) => path);
  const listedSet = new Set(listed);
  const fileSet = new Set(files);
  const extra = files.filter((path) => !listedSet.has(path));
  const missing = listed.filter((path) => !fileSet.has(path));
  assert.deepEqual(
    [extra, missing],
    [[], []],
    `Vendored schemas differ from manifest.json: unlisted ${extra}, missing ${missing}`,
  );
  for (const { path, sha256, size } of manifest.files) {
    const bytes = await readFile(join(directory, path));
    const actual = createHash("sha256").update(bytes).digest("hex");
    assert.equal(actual, sha256, `SHA-256 mismatch for ${path}`);
    assert.equal(bytes.length, size, `Size mismatch for ${path}`);
  }
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  switch (process.argv[2]) {
    case "--write": {
      const matrix = await generateCapabilities(root);
      await writeFile(
        join(root, published, "capabilities.json"),
        JSON.stringify(matrix, null, 2) + "\n",
      );
      break;
    }
    case "--check":
      await checkProvenance();
      await checkSchemas();
      break;
    default:
      throw new Error("Expected --check or --write");
  }
}
