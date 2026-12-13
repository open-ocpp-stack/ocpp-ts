import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const published = "packages/sdk/provenance";
const schemas = "packages/sdk/schemas";
const derivedSchemas = "packages/sdk/derived-schemas";
const unlistedSchemaFiles = new Set(["NOTICE.md", "manifest.json"]);
// Reviewed releases in manifest order: version and edition, or the version
// alone for a release that has no edition.
const reviewedReleases = new Map([["1.2"], ["1.5"], ["1.6", 2], ["2.0.1", 4], ["2.1", 2]]);
// Supplementary OCA archives a release must declare: version, id, edition.
const reviewedSupplements = [["1.6", "security-whitepaper", 4]];
const kebabCase = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Versions OCA publishes without JSON schema, OCPP-J specification or edition.
// This list and the constants exported below have counterparts in
// audit-oca-sources.py: provenance.test.mjs compares them.
export const legacyVersions = ["1.2", "1.5"];
// Only origin of the JSON binding of a legacy version, which no archive
// publishes: this project derives it from the WSDLs and OCPP-J 1.6 (ADR 0008).
export const derivedJsonOrigin = "derived-ocpp-j-1.6";
export const requiredLegacyReleaseKeys = [
  "version",
  "archive",
  "specification",
  "errata",
  "soapServices",
];
export const optionalLegacyReleaseKeys = ["soapSpecification"];
export const requiredReleaseKeys = [
  "version",
  "edition",
  "archive",
  "specification",
  "jsonSpecification",
  "errata",
  "jsonSchema",
];
export const optionalReleaseKeys = ["soapSpecification", "soapServices", "supplements"];
export const supplementKeys = [
  "id",
  "title",
  "edition",
  "bindings",
  "archive",
  "specification",
  "jsonSchema",
];
// Roles whose WSDL a legacy release pins.
export const soapReceivers = ["csms", "station"];
export const archiveKeys = ["file", "url", "sha256"];
export const documentKeys = ["path", "sha256"];
export const legacyErrataKeys = [...documentKeys, "revision"];
// An errata of a non-legacy release is read from the release archive (path),
// from its own archive (archive and archivePath, always together), or both.
// reviewedRevision names the revision the SDK was studied against when the
// pinned one is newer and not yet reviewed.
const errataKeys = ["sha256", "revision"];
const optionalErrataKeys = ["path", "archive", "archivePath", "reviewedRevision"];
// Directory and number of the schemas derived for each legacy version, from the
// WSDLs alone apart from one reviewed exception. derive-legacy-schemas.py holds
// the same values.
const derivedReleases = new Map([
  ["1.2", { directory: "v12", count: 36 }],
  ["1.5", { directory: "v15", count: 48 }],
]);
const derivedGenerator = "scripts/derive-legacy-schemas.py";
const derivedExceptions = new Map([
  [
    `${derivedSchemas}/v12/RemoteStartTransaction.json`,
    "1.2-remote-start-transaction-connector-id",
  ],
]);
// Keys of a derived entry that follow from the sources and the inventory.
const derivedOriginKeys = ["version", "archive", "members", "generator"];
const divergenceRules = "normative/legacy-divergences.json";
const divergenceKinds = ["request", "response"];
// The one rule on a property that the derived schema has: the literal below, so
// that it carries no limit of its own.
const exceptionSchema = { properties: { idTag: {} }, additionalProperties: false };
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
// Engine keywords a divergence rule may use: those a structural column of a
// specification can state, without annotation, reference or draft. Each lists
// the types it applies to, unless it applies to all of them, and a constraint
// the values it can have and when the derived schema `at` its field implies it.
const divergenceKeywords = new Map(
  Object.entries({
    properties: { types: ["object"] },
    items: { types: ["array"] },
    required: {
      types: ["object"],
      isValid: (value) =>
        Array.isArray(value) && value.length === 1 && typeof value[0] === "string",
      isImplied: ([name], at) => at.required?.includes(name),
    },
    type: {
      isValid: (value) => typeof value === "string",
      isImplied: (value, at) => value === at.type || (value === "number" && at.type === "integer"),
    },
    enum: {
      isValid: (value) => Array.isArray(value) && value.length > 0,
      isImplied: (value, at) => at.enum?.every((member) => value.includes(member)),
    },
    maxLength: {
      types: ["string"],
      isValid: isCount,
      isImplied: (value, at) => at.maxLength <= value,
    },
    minItems: {
      types: ["array"],
      isValid: isCount,
      isImplied: (value, at) => (at.minItems ?? 0) >= value,
    },
    maxItems: {
      types: ["array"],
      isValid: isCount,
      isImplied: (value, at) => at.maxItems <= value,
    },
    minimum: {
      types: ["number", "integer"],
      isValid: Number.isFinite,
      isImplied: (value, at) => at.minimum >= value,
    },
    maximum: {
      types: ["number", "integer"],
      isValid: Number.isFinite,
      isImplied: (value, at) => at.maximum <= value,
    },
  }),
);
const featureProfiles = "normative/feature-profiles.json";
// Name by identifier of the 1.6 feature profiles, in the order of section 9.1.29.
const featureProfileNames = new Map([
  ["Core", "Core"],
  ["FirmwareManagement", "Firmware Management"],
  ["LocalAuthListManagement", "Local Auth List Management"],
  ["Reservation", "Reservation"],
  ["SmartCharging", "Smart Charging"],
  ["RemoteTrigger", "Remote Trigger"],
]);
const roles = ["station", "csms", "local-controller"];
export async function readJson(directory, file) {
  return JSON.parse(await readFile(join(directory, file), "utf8"));
}

export function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireKeys(value, label, required, optional = []) {
  assert(isObject(value), `${label} must be an object`);
  for (const key of Object.keys(value)) {
    assert(required.includes(key) || optional.includes(key), `Unknown key ${key} in ${label}`);
  }
  for (const key of required) {
    assert(Object.hasOwn(value, key), `Missing key ${key} in ${label}`);
  }
}

// A nested object whose keys are exactly `keys`, all non-empty strings.
function requireStrings(value, label, keys) {
  requireKeys(value, label, keys);
  for (const key of keys) requireString(value[key], `${label}.${key}`);
}

function requireString(value, label) {
  assert(typeof value === "string" && value.trim() !== "", `${label} must be a non-empty string`);
}

function requireDigest(digest, label) {
  assert.match(digest, /^[a-f0-9]{64}$/, `Invalid SHA-256 for ${label}`);
}

function requireDocument(document, label) {
  requireStrings(document, label, documentKeys);
  requireDigest(document.sha256, label);
}

function validateErrata(entry, label, version) {
  requireKeys(entry, label, errataKeys, optionalErrataKeys);
  requireString(entry.revision, `${label}.revision`);
  const inBundle = Object.hasOwn(entry, "path");
  const inArchive = Object.hasOwn(entry, "archive");
  assert.equal(
    inArchive,
    Object.hasOwn(entry, "archivePath"),
    `${label} must name archive and archivePath together`,
  );
  assert(
    inBundle || inArchive,
    `Errata ${entry.revision} of ${version} has no path and no archive`,
  );
  if (inBundle) requireString(entry.path, `${label}.path`);
  if (inArchive) {
    requireStrings(entry.archive, `${label}.archive`, archiveKeys);
    requireString(entry.archivePath, `${label}.archivePath`);
  }
  if (Object.hasOwn(entry, "reviewedRevision")) {
    requireString(entry.reviewedRevision, `${label}.reviewedRevision`);
    assert.notEqual(
      entry.reviewedRevision,
      entry.revision,
      `${label}.reviewedRevision repeats its revision`,
    );
  }
}

function validateSupplement(supplement, label) {
  requireKeys(supplement, label, supplementKeys);
  const { id, title, edition, bindings, archive, specification, jsonSchema } = supplement;
  requireString(id, `${label}.id`);
  requireString(title, `${label}.title`);
  assert(Number.isInteger(edition), `${label}.edition must be an integer`);
  requireStrings(archive, `${label}.archive`, archiveKeys);
  requireDocument(specification, `${label}.specification`);
  requireStrings(jsonSchema, `${label}.jsonSchema`, ["path", "sha256", "directory"]);
  requireDigest(jsonSchema.sha256, `${label}.jsonSchema`);
  assert.match(id, kebabCase, `${label}.id must be kebab-case: ${id}`);
  assert.deepEqual(
    bindings,
    ["json"],
    `${label}.bindings must be ["json"]: a supplement only supplies JSON schemas`,
  );
}

function validateSupplements({ version, supplements = [] }) {
  assert(Array.isArray(supplements), `OCPP ${version} supplements must be an array`);
  const reviewed = new Map(
    reviewedSupplements
      .filter(([release]) => release === version)
      .map(([, id, edition]) => [id, edition]),
  );
  const declared = new Set();
  for (const [index, supplement] of supplements.entries()) {
    validateSupplement(supplement, `OCPP ${version} supplements[${index}]`);
    const { id, edition } = supplement;
    assert(!declared.has(id), `Duplicate supplement ${id} in OCPP ${version}`);
    declared.add(id);
    assert(reviewed.has(id), `Unreviewed supplement ${id} in OCPP ${version}`);
    assert.equal(
      edition,
      reviewed.get(id),
      `Unreviewed edition ${edition} of supplement ${id} in OCPP ${version}`,
    );
  }
  for (const id of reviewed.keys()) {
    assert(declared.has(id), `Missing reviewed supplement ${id} in OCPP ${version}`);
  }
}

/** Checks one release on its own, whether or not it was reviewed. */
export function validateRelease(release) {
  const label = `OCPP ${release?.version} release`;
  const legacy = legacyVersions.includes(release?.version);
  if (legacy) {
    requireKeys(release, label, requiredLegacyReleaseKeys, optionalLegacyReleaseKeys);
    const { archive, soapServices } = release;
    requireStrings(archive, `${label}.archive`, archiveKeys);
    requireDocument(release.specification, `${label}.specification`);
    if (Object.hasOwn(release, "soapSpecification")) {
      requireDocument(release.soapSpecification, `${label}.soapSpecification`);
    }
    requireKeys(soapServices, `${label}.soapServices`, soapReceivers);
    for (const receiver of soapReceivers) {
      requireDocument(soapServices[receiver], `${label}.soapServices.${receiver}`);
    }
  } else {
    requireKeys(release, label, requiredReleaseKeys, optionalReleaseKeys);
  }
  const { version, errata } = release;
  assert(Array.isArray(errata) && (legacy || errata.length > 0), `Missing errata for ${version}`);
  for (const [index, entry] of errata.entries()) {
    if (legacy) requireStrings(entry, `${label}.errata[${index}]`, legacyErrataKeys);
    else validateErrata(entry, `${label}.errata[${index}]`, version);
    requireDigest(entry.sha256, entry.path ?? entry.archivePath);
  }
}

function checkReviewedReleases(releases) {
  const declared = new Set();
  for (const { version, edition } of releases) {
    assert(reviewedReleases.has(version), `Unreviewed OCPP release ${version}`);
    assert(!declared.has(version), `Duplicate OCPP release ${version}`);
    declared.add(version);
    assert.equal(
      edition,
      reviewedReleases.get(version),
      `Unreviewed edition ${edition} of OCPP ${version}`,
    );
  }
  for (const version of reviewedReleases.keys()) {
    assert(declared.has(version), `Missing reviewed OCPP release ${version}`);
  }
  assert.deepEqual(
    [...declared],
    [...reviewedReleases.keys()],
    "OCPP releases must be listed in reviewed order",
  );
}

/**
 * Checks everything sources.json declares that needs no other file.
 * @returns {Record<string, string>} SHA-256 by declared archive file.
 */
export function validateSources(manifest) {
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.publisher, "Open Charge Alliance");
  assert.equal(manifest.notice, "NOTICE.md");
  for (const release of manifest.releases) validateRelease(release);
  checkReviewedReleases(manifest.releases);
  for (const release of manifest.releases) validateSupplements(release);

  const archiveDigests = {};
  function recordArchive(archive) {
    assert.match(
      archive.url,
      /^https:\/\/openchargealliance\.org\/download\/[a-f0-9]+$/,
      `Invalid OCA download URL for ${archive.file}`,
    );
    requireDigest(archive.sha256, archive.file);
    assert(!Object.hasOwn(archiveDigests, archive.file), `Duplicate archive ${archive.file}`);
    archiveDigests[archive.file] = archive.sha256;
  }
  for (const { archive, errata, supplements = [] } of manifest.releases) {
    recordArchive(archive);
    for (const entry of errata) {
      if (entry.archive) recordArchive(entry.archive);
    }
    for (const supplement of supplements) recordArchive(supplement.archive);
  }
  return archiveDigests;
}

/** Heading NOTICE.md needs for a release. */
export function releaseHeading({ version, edition }) {
  return edition === undefined ? `## OCPP ${version}` : `## OCPP ${version} Edition ${edition}`;
}

function verifySources(manifest, inventory, notice) {
  const archiveDigests = validateSources(manifest);
  assert.match(notice, /https:\/\/creativecommons\.org\/licenses\/by-nd\/4\.0\//);
  const headings = notice.split("\n");
  function requireHeading(heading) {
    assert(headings.includes(heading), `NOTICE.md is missing ${heading}`);
  }
  for (const release of manifest.releases) {
    requireHeading(releaseHeading(release));
    const { version, supplements = [] } = release;
    for (const supplement of supplements) {
      requireHeading(`## OCPP ${version} ${supplement.title} Edition ${supplement.edition}`);
    }
  }
  assert.deepEqual(archiveDigests, inventory.verifiedArchives, "Unverified OCA source digest");
}

/**
 * Checks that the origins of a binding list each of its actions exactly once.
 * @returns {Map<string, string>} Origin by action.
 */
function partitionOrigins({ types, origins }, label, originIds) {
  requireKeys(origins, `${label} origins`, originIds);
  const published = new Set(Object.values(types).flat());
  const originOf = new Map();
  for (const [origin, actions] of Object.entries(origins)) {
    assert(Array.isArray(actions), `Origin ${origin} of ${label} must be an array`);
    assert(actions.length > 0, `Origin ${origin} of ${label} lists no action`);
    for (const action of actions) {
      assert(published.has(action), `Unknown action ${action} in origin ${origin} of ${label}`);
      assert(
        !originOf.has(action),
        `Action ${action} of ${label} is listed by origins ${originOf.get(action)} and ${origin}`,
      );
      originOf.set(action, origin);
    }
  }
  for (const action of published) {
    assert(originOf.has(action), `Action ${action} of ${label} has no origin`);
  }
  return originOf;
}

function generateBinding(inventoried, rules, originIds) {
  const { version, binding, types, origins, receivingServices } = inventoried;
  const label = `OCPP ${version} ${binding}`;
  const originOf = partitionOrigins(inventoried, label, originIds);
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
      assert(types[type].includes(action), `${action} has no ${type} inventory entry in ${label}`);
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
    const ruleOrigins = new Set(actions.map((action) => originOf.get(action)));
    assert(
      ruleOrigins.size <= 1,
      `Direction rule ${type} ${sender} → ${receiver} of ${label} mixes origins ${[...ruleOrigins].join(", ")}`,
    );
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
      `No direction rule for an inventoried ${type} in ${label}`,
    );
  }
  return {
    version,
    binding,
    origins,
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

function bindingOf({ bindings }, version, binding) {
  return bindings.find((entry) => entry.version === version && entry.binding === binding);
}

/**
 * Checks that the JSON binding of each legacy version has the actions and the
 * routes of its SOAP binding: the WSDLs it is derived from describe no other.
 */
function checkDerivedBindings(inventory, directions) {
  for (const version of legacyVersions) {
    const listed = ["json", "soap"].map((binding) => {
      const { types } = bindingOf(inventory, version, binding);
      const { rules } = bindingOf(directions, version, binding);
      return {
        actions: Object.entries(types).flatMap(([type, actions]) =>
          actions.map((action) => `${type} ${action}`),
        ),
        routes: rules.flatMap(({ type, sender, receiver, actions }) =>
          actions.map((action) => `${type} ${sender} → ${receiver} ${action}`),
        ),
      };
    });
    for (const key of ["actions", "routes"]) {
      const [json, soap] = listed.map((binding) => new Set(binding[key]));
      const onlyJson = [...json].filter((entry) => !soap.has(entry));
      const onlySoap = [...soap].filter((entry) => !json.has(entry));
      const differences = [
        ...(onlyJson.length > 0 ? [`only json ${onlyJson.join(", ")}`] : []),
        ...(onlySoap.length > 0 ? [`only soap ${onlySoap.join(", ")}`] : []),
      ];
      assert(
        differences.length === 0,
        `OCPP ${version} json and soap bindings have different ${key}: ${differences.join(", ")}`,
      );
    }
  }
}

function originIdsOf({ releases }, { version, binding }) {
  if (binding === "json" && legacyVersions.includes(version)) return [derivedJsonOrigin];
  const { supplements = [] } = releases.find((release) => release.version === version);
  return [
    "specification",
    ...supplements.filter(({ bindings }) => bindings.includes(binding)).map(({ id }) => id),
  ];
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
  const supported = [
    "1.2/json",
    "1.2/soap",
    "1.5/json",
    "1.5/soap",
    "1.6/json",
    "1.6/soap",
    "2.0.1/json",
    "2.1/json",
  ];
  for (const [file, { bindings }] of [
    ["inventory.json", inventory],
    ["directions.json", directions],
  ]) {
    const listed = bindings.map(key);
    assert.deepEqual(
      listed,
      supported,
      `normative/${file} must list the supported bindings in order: ${supported.join(", ")}; got ${listed.join(", ")}`,
    );
  }
  const bindings = inventory.bindings.map((binding, index) =>
    generateBinding(binding, directions.bindings[index].rules, originIdsOf(manifest, binding)),
  );
  checkDerivedBindings(inventory, directions);
  return {
    formatVersion: 1,
    sourceManifestSha256: fingerprint(manifest),
    inventorySha256: fingerprint(inventory),
    directionRulesSha256: fingerprint(directions),
    bindings,
  };
}

export async function checkProvenance(directory = root) {
  const expected = await generateCapabilities(directory);
  const actual = await readJson(directory, `${published}/capabilities.json`);
  assert.deepEqual(actual, expected, "Capability matrix is stale. Regenerate it with --write.");
  return actual;
}

/** Checks a schema directory against its manifest.json: regular files, digests and sizes. */
async function checkListedFiles(directory, schemaDirectory, label) {
  const base = join(directory, schemaDirectory);
  const manifest = await readJson(base, "manifest.json");
  assert.equal(manifest.formatVersion, 1);
  const pathOf = ({ parentPath, name }) =>
    relative(directory, join(parentPath, name)).split(sep).join("/");
  const entries = (await readdir(base, { recursive: true, withFileTypes: true })).filter(
    (entry) => !entry.isDirectory(),
  );
  // The bytes behind a symbolic link are not the ones the directory holds.
  const irregular = entries.filter((entry) => !entry.isFile()).map(pathOf);
  assert.deepEqual(irregular, [], `${label} hold other than regular files: ${irregular}`);
  const files = entries
    .map(pathOf)
    .filter((path) => !unlistedSchemaFiles.has(path.slice(schemaDirectory.length + 1)))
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
    `${label} differ from manifest.json: unlisted ${extra}, missing ${missing}`,
  );
  for (const { path, sha256, size } of manifest.files) {
    const bytes = await readFile(join(directory, path));
    const actual = createHash("sha256").update(bytes).digest("hex");
    assert.equal(actual, sha256, `SHA-256 mismatch for ${path}`);
    assert.equal(bytes.length, size, `Size mismatch for ${path}`);
  }
  return manifest;
}

export function checkSchemas(directory = root) {
  return checkListedFiles(directory, schemas, "Vendored schemas");
}

/** Entries the derived manifest must have, by path, without digest and size. */
function expectedDerivedEntries({ releases }, inventory) {
  const entries = new Map();
  for (const [version, release] of derivedReleases) {
    const { archive, soapServices } = releases.find((source) => source.version === version);
    const { receivingServices } = bindingOf(inventory, version, "soap");
    const actions = new Set(soapReceivers.flatMap((receiver) => receivingServices[receiver]));
    assert.equal(
      actions.size * 2,
      release.count,
      `Expected ${release.count} derived schemas for OCPP ${version}, got ${actions.size * 2}`,
    );
    for (const action of actions) {
      const members = soapReceivers
        .filter((receiver) => receivingServices[receiver].includes(action))
        .map((receiver) => soapServices[receiver]);
      for (const name of [action, `${action}Response`]) {
        const path = derivedSchemaPath(version, name);
        entries.set(path, {
          version,
          archive: { file: archive.file, sha256: archive.sha256 },
          members,
          generator: derivedGenerator,
          exception: derivedExceptions.get(path),
        });
      }
    }
  }
  return entries;
}

export async function checkDerivedSchemas(directory = root) {
  const manifest = await checkListedFiles(directory, derivedSchemas, "Derived schemas");
  const { files } = manifest;
  const [sources, inventory] = await Promise.all([
    readJson(directory, `${published}/sources.json`),
    readJson(directory, "normative/inventory.json"),
  ]);
  const expected = expectedDerivedEntries(sources, inventory);
  const listed = files.map(({ path }) => path);
  const unexpected = listed.filter((path) => !expected.has(path));
  const missing = [...expected.keys()].filter((path) => !listed.includes(path));
  assert.deepEqual(
    [unexpected, missing],
    [[], []],
    `Derived schemas differ from the inventory: unexpected ${unexpected}, missing ${missing}`,
  );
  assert.deepEqual(
    listed,
    [...expected.keys()].sort(),
    "Derived manifest must list each file once, sorted by path",
  );
  for (const entry of files) {
    const { path } = entry;
    requireKeys(entry, path, ["path", "sha256", "size", ...derivedOriginKeys], ["exception"]);
    for (const key of [...derivedOriginKeys, "exception"]) {
      assert.deepEqual(
        entry[key],
        expected.get(path)[key],
        `Unexpected ${key} of ${path}: ${JSON.stringify(entry[key])}`,
      );
    }
  }
  return manifest;
}

function requireDivergenceObject(value, id, where) {
  assert(isObject(value), `Schema of divergence rule ${id} must be an object at ${where}`);
}

function requireDerived(parent, name, where, id, derivedPath) {
  assert(
    isObject(parent) && Object.hasOwn(parent, name),
    `Divergence rule ${id}: ${where}/${name} does not exist in ${derivedPath}`,
  );
}

/**
 * Walks a divergence schema down to its constraint, along the derived schema it
 * completes: one keyword per level, and one field per `properties`.
 * @returns The pointer, keyword and value of the constraint, with the derived
 * schema `at` that pointer.
 */
function divergenceLeaf(schema, at, id, derivedPath, pointer = "#") {
  requireDivergenceObject(schema, id, pointer);
  const keywords = Object.keys(schema);
  for (const keyword of keywords) {
    assert(
      keyword !== "additionalProperties",
      `Divergence rule ${id} uses additionalProperties without a derived exception at ${pointer}`,
    );
    assert(
      divergenceKeywords.has(keyword),
      `Unsupported keyword ${keyword} in divergence rule ${id} at ${pointer}`,
    );
  }
  assert(keywords.length > 0, `Schema of divergence rule ${id} must not be empty at ${pointer}`);
  assert(
    keywords.length === 1,
    `Divergence rule ${id} must have one keyword at ${pointer}, not ${keywords}`,
  );
  const [keyword] = keywords;
  const value = schema[keyword];
  const { types } = divergenceKeywords.get(keyword);
  assert(
    types === undefined || types.includes(at.type),
    `Keyword ${keyword} of divergence rule ${id} does not fit the type ${at.type} of ${pointer} in ${derivedPath}`,
  );
  const below = `${pointer}/${keyword}`;
  switch (keyword) {
    case "properties": {
      requireDivergenceObject(value, id, below);
      const names = Object.keys(value);
      assert(
        names.length === 1,
        `Divergence rule ${id} must constrain one field at ${below}, not ${names.length > 0 ? names : "none"}`,
      );
      const [name] = names;
      requireDerived(at.properties, name, below, id, derivedPath);
      return divergenceLeaf(value[name], at.properties[name], id, derivedPath, `${below}/${name}`);
    }
    case "items":
      requireDerived(at, "items", pointer, id, derivedPath);
      return divergenceLeaf(value, at.items, id, derivedPath, below);
    default:
      return { pointer, keyword, value, at };
  }
}

/** Checks that a divergence schema is one constraint its derived schema lacks. */
function checkDivergenceSchema(schema, derived, id, derivedPath) {
  const { pointer, keyword, value, at } = divergenceLeaf(schema, derived, id, derivedPath);
  const { isValid, isImplied } = divergenceKeywords.get(keyword);
  assert(
    isValid(value),
    `Invalid ${keyword} ${JSON.stringify(value)} of divergence rule ${id} at ${pointer}`,
  );
  if (keyword === "required") {
    const [name] = value;
    requireDerived(at.properties, name, `${pointer}/properties`, id, derivedPath);
  }
  assert(
    !isImplied(value, at),
    `The derived schema already implies ${keyword} of divergence rule ${id} at ${pointer}`,
  );
}

function compareDivergences(left, right) {
  const compare = (key) => (left[key] < right[key] ? -1 : Number(left[key] > right[key]));
  return (
    legacyVersions.indexOf(left.version) - legacyVersions.indexOf(right.version) ||
    compare("action") ||
    divergenceKinds.indexOf(left.kind) - divergenceKinds.indexOf(right.kind) ||
    compare("id")
  );
}

function derivedSchemaPath(version, name) {
  return `${derivedSchemas}/${derivedReleases.get(version).directory}/${name}.json`;
}

/**
 * Checks the divergence rules against the sources, the inventory and the derived
 * schemas by path.
 */
export function validateDivergences(divergences, { sources, inventory, derived }) {
  requireKeys(divergences, "divergence rules", ["formatVersion", "rules"]);
  const { formatVersion, rules } = divergences;
  assert.equal(
    formatVersion,
    1,
    `Unsupported formatVersion ${formatVersion} of the divergence rules`,
  );
  assert(Array.isArray(rules), "Divergence rules must be an array");
  const pathById = new Map();
  for (const [index, rule] of rules.entries()) {
    const label = `divergence rules[${index}]`;
    requireKeys(rule, label, ["id", "version", "action", "kind", "source", "schema"]);
    const { id, version, action, kind, source } = rule;
    requireString(id, `${label}.id`);
    requireStrings(source, `${label}.source`, ["document", "section"]);
    assert(!pathById.has(id), `Duplicate divergence rule ${id}`);
    assert(
      legacyVersions.includes(version),
      `Unexpected version ${version} of divergence rule ${id}`,
    );
    const prefix = `${version}-`;
    assert(
      id.startsWith(prefix) && kebabCase.test(id.slice(prefix.length)),
      `Divergence rule ${id} must be ${prefix} followed by a kebab-case name`,
    );
    const { types } = bindingOf(inventory, version, "json");
    assert(
      types.CALL.includes(action),
      `${action} of divergence rule ${id} is not a CALL action of OCPP ${version}`,
    );
    assert(divergenceKinds.includes(kind), `Unexpected kind ${kind} of divergence rule ${id}`);
    const { specification } = sources.releases.find((release) => release.version === version);
    assert.equal(
      source.document,
      specification.path,
      `Divergence rule ${id} must cite ${specification.path}`,
    );
    assert.match(
      source.section,
      /^\d+(?:\.\d+)*$/,
      `Section of divergence rule ${id} must be a dotted number`,
    );
    const path = derivedSchemaPath(version, `${action}${kind === "response" ? "Response" : ""}`);
    assert(derived.has(path), `No derived schema ${path} for divergence rule ${id}`);
    pathById.set(id, path);
  }
  for (const [path, id] of derivedExceptions) {
    assert(pathById.get(id) === path, `Missing divergence rule ${id} for ${path}`);
  }
  for (const { id, schema } of rules) {
    const path = pathById.get(id);
    if (derivedExceptions.get(path) === id) {
      assert.deepEqual(
        schema,
        exceptionSchema,
        `Schema of divergence rule ${id} must be ${JSON.stringify(exceptionSchema)}`,
      );
    } else {
      checkDivergenceSchema(schema, derived.get(path), id, path);
    }
  }
  assert.deepEqual(
    rules,
    rules.toSorted(compareDivergences),
    "Divergence rules must be sorted by version, action, kind and id",
  );
}

export async function checkDivergences(directory = root) {
  const [divergences, sources, inventory, { files }] = await Promise.all([
    readJson(directory, divergenceRules),
    readJson(directory, `${published}/sources.json`),
    readJson(directory, "normative/inventory.json"),
    readJson(directory, `${derivedSchemas}/manifest.json`),
  ]);
  const derived = new Map(
    await Promise.all(files.map(async ({ path }) => [path, await readJson(directory, path)])),
  );
  validateDivergences(divergences, { sources, inventory, derived });
  return divergences;
}

/**
 * Checks that the feature profiles group each action of the 1.6 specification
 * once, and that they cite the specification and the errata sheet of the sources.
 */
export function validateFeatureProfiles(file, { sources, inventory }) {
  requireKeys(file, "feature profiles", ["formatVersion", "version", "sources", "profiles"]);
  const { formatVersion, version, profiles } = file;
  assert.equal(
    formatVersion,
    1,
    `Unsupported formatVersion ${formatVersion} of the feature profiles`,
  );
  assert.equal(version, "1.6", `Unexpected version ${version} of the feature profiles`);
  const release = sources.releases.find((entry) => entry.version === version);
  const errata = release.errata.find(({ path }) => path.endsWith("/ocpp-1.6-errata-sheet.pdf"));
  // Without erratum 3.2, the table of section 3.3 gives the columns of its last
  // three profiles each other's headings.
  assert.deepEqual(
    file.sources,
    {
      specification: {
        document: release.specification.path,
        edition: release.edition,
        sections: ["3.3", "9.1.29"],
      },
      errata: { document: errata?.path, revision: errata?.revision, sections: ["3.2", "3.3"] },
    },
    `Feature profiles must cite the pinned OCPP ${version} specification and errata sheet`,
  );
  assert(Array.isArray(profiles), "Feature profiles must be an array");
  for (const [index, profile] of profiles.entries()) {
    requireKeys(profile, `feature profiles[${index}]`, ["id", "name", "actions"]);
  }
  const described = (id, name) => `${id} (${name})`;
  const expected = [...featureProfileNames].map(([id, name]) => described(id, name));
  assert.deepEqual(
    profiles.map(({ id, name }) => described(id, name)),
    expected,
    `Feature profiles must be, in this order, ${expected.join(", ")}`,
  );
  const { specification } = bindingOf(inventory, version, "json").origins;
  const profileOf = new Map();
  for (const { id, actions } of profiles) {
    assert(Array.isArray(actions), `Actions of feature profile ${id} must be an array`);
    for (const action of actions) {
      assert(
        specification.includes(action),
        `${action} of feature profile ${id} is not a specification action of OCPP ${version}`,
      );
      assert(
        !profileOf.has(action),
        `${action} is listed by feature profiles ${profileOf.get(action)} and ${id}`,
      );
      profileOf.set(action, id);
    }
    assert.deepEqual(
      actions,
      actions.toSorted(),
      `Actions of feature profile ${id} must be sorted`,
    );
  }
  for (const action of specification) {
    assert(profileOf.has(action), `Action ${action} of OCPP ${version} has no feature profile`);
  }
}

export async function checkFeatureProfiles(directory = root) {
  const [file, sources, inventory] = await Promise.all([
    readJson(directory, featureProfiles),
    readJson(directory, `${published}/sources.json`),
    readJson(directory, "normative/inventory.json"),
  ]);
  validateFeatureProfiles(file, { sources, inventory });
  return file;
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
      await checkDerivedSchemas();
      await checkDivergences();
      await checkFeatureProfiles();
      break;
    default:
      throw new Error("Expected --check or --write");
  }
}
