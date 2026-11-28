import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, test, vi } from "vite-plus/test";
import { checkModel, generateModel } from "./generate-model.mjs";
import { fingerprint, readJson } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = "packages/sdk/src/model/generated";
const output = `${generated}/actions.ts`;
const bindings = `${generated}/bindings.ts`;
const profiles = `${generated}/feature-profiles.ts`;
const featureProfiles = "normative/feature-profiles.json";
const validation = "packages/sdk/src/validation/generated";
const inputs = [
  "normative",
  "packages/sdk/schemas",
  "packages/sdk/derived-schemas",
  "packages/sdk/provenance/sources.json",
  generated,
  validation,
];

const vendoredManifest = "packages/sdk/schemas/manifest.json";
const derivedManifest = "packages/sdk/derived-schemas/manifest.json";
const divergences = "normative/legacy-divergences.json";
const legacyVersions = [
  ["1.2", "v12"],
  ["1.5", "v15"],
];

// Above the formatter's 20 s timeout, so that a test reports the stuck
// formatter and its files rather than its own timeout.
vi.setConfig({ testTimeout: 30_000 });

// The calls go through, but for the failures two tests ask for, and for the
// listeners that one test looks at when the formatter starts.
vi.mock("node:fs/promises", { spy: true });
vi.mock("node:child_process", { spy: true });
afterEach(() => vi.resetAllMocks());

async function edit(directory, path, change) {
  const value = await readJson(directory, path);
  change(value);
  await writeFile(join(directory, path), JSON.stringify(value, null, 2) + "\n");
}

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-generate-model-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function withCopy(run) {
  await withDirectory(async (directory) => {
    for (const path of inputs) {
      await cp(join(root, path), join(directory, path), { recursive: true });
    }
    await run(directory);
  });
}

let shared;

/** One generation of the repository, for the tests that only read it. */
function sharedModel() {
  return (shared ??= generateModel(root).then(Object.freeze));
}

test("shares one generation that no test can alter", async () => {
  const model = await sharedModel();
  assert.throws(() => (model[output] = ""), TypeError);
});

test("generates byte-identical output on repeated runs", async () => {
  const first = await sharedModel();
  const second = await generateModel(root);
  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first).sort(), [
    output,
    bindings,
    profiles,
    `${generated}/v12.ts`,
    `${generated}/v15.ts`,
    `${generated}/v16.ts`,
    `${generated}/v201.ts`,
    `${generated}/v21.ts`,
    `${validation}/v12.ts`,
    `${validation}/v15.ts`,
    `${validation}/v16.ts`,
    `${validation}/v201.ts`,
    `${validation}/v21.ts`,
  ]);
  for (const source of Object.values(first)) {
    assert.match(source, /generated, do not edit/);
    assert.match(source, /\n$/);
    assert.doesNotMatch(source, /\n\n$/);
  }
});

test("records the version, edition and schema digests in payload type headers", async () => {
  const manifest = await readJson(root, "packages/sdk/schemas/manifest.json");
  const source = (await sharedModel())[`${generated}/v201.ts`];
  const header = source.split("\n\n")[0];
  assert.equal(
    header,
    [
      "// This file is generated, do not edit.",
      "// Regenerate with: node scripts/generate-model.mjs --write",
      "// formatVersion: 1",
      "// ocppVersion: 2.0.1",
      "// edition: 4",
      "// archiveSha256: 9e025b7d0ef45deb221a7b0bb24b6eb0d199dce8927e1512a8aa75419f511a64",
      `// schemaManifestSha256: ${fingerprint(manifest)}`,
    ].join("\n"),
  );
  assert.doesNotMatch(source, /^(?!\/\/ ).*\b(?:const|function|let|var)\b/m);
});

test("lists every archive the OCPP 1.6 schemas come from in its headers", async () => {
  const manifest = await readJson(root, "packages/sdk/schemas/manifest.json");
  const model = await sharedModel();
  for (const path of [`${generated}/v16.ts`, `${validation}/v16.ts`]) {
    assert.equal(
      model[path].split("\n\n")[0],
      [
        "// This file is generated, do not edit.",
        "// Regenerate with: node scripts/generate-model.mjs --write",
        "// formatVersion: 1",
        "// ocppVersion: 1.6",
        "// edition: 2",
        "// archiveSha256: 2a1d80284ca60449e85951fc55bc0538b5d45bd6f97c6d9228745acacb52c11b",
        "// supplement: security-whitepaper Edition 4",
        "// supplementArchiveSha256: 158b883e8ee712fd80fad3610b69fad355f7831d7a0ccdd996ce6b5452ce6859",
        `// schemaManifestSha256: ${fingerprint(manifest)}`,
      ].join("\n"),
    );
  }
});

test("states the origin, WSDL digests and exceptions of the derived schemas in their headers", async () => {
  const manifest = await readJson(root, derivedManifest);
  const divergenceRules = await readJson(root, divergences);
  const { releases } = await readJson(root, "packages/sdk/provenance/sources.json");
  const model = await sharedModel();
  for (const [version, folder] of legacyVersions) {
    const { archive, soapServices } = releases.find((release) => release.version === version);
    const exceptions = {
      1.2: [
        "// derivedSchemaException: 1.2-remote-start-transaction-connector-id (packages/sdk/derived-schemas/v12/RemoteStartTransaction.json)",
      ],
      1.5: [],
    }[version];
    for (const [path, rules] of [
      [`${generated}/${folder}.ts`, []],
      [
        `${validation}/${folder}.ts`,
        [`// specificationDivergencesSha256: ${fingerprint(divergenceRules)}`],
      ],
    ]) {
      assert.equal(
        model[path].split("\n\n")[0],
        [
          "// This file is generated, do not edit.",
          "// Regenerate with: node scripts/generate-model.mjs --write",
          "// formatVersion: 1",
          `// ocppVersion: ${version}`,
          `// Schemas derived by this project from the OCPP ${version} WSDLs, not published by the Open Charge Alliance.`,
          `// archiveSha256: ${archive.sha256}`,
          `// wsdlSha256 (${soapServices.csms.path}): ${soapServices.csms.sha256}`,
          `// wsdlSha256 (${soapServices.station.path}): ${soapServices.station.sha256}`,
          `// derivedSchemaManifestSha256: ${fingerprint(manifest)}`,
          ...exceptions,
          ...rules,
        ].join("\n"),
      );
      assert.doesNotMatch(model[path], /undefined|vendored/);
    }
  }
});

test("names the request roots of OCPP 1.2 and 1.5 after their action", async () => {
  const model = await sharedModel();
  for (const [, folder] of legacyVersions) {
    const source = model[`${generated}/${folder}.ts`];
    assert.match(source, /export type BootNotificationRequest = \{/);
    assert.match(source, /export type BootNotificationResponse = \{/);
    assert.doesNotMatch(source, /export type BootNotification = \{/);
    assert.match(source, /export type SendPayloads = Record<never, never>;/);
  }
});

test("lists the OCPP 1.2 and 1.5 actions first in the catalog, without SEND", async () => {
  const source = (await sharedModel())[output];
  assert.deepEqual(
    [...source.matchAll(/^ {2}"([\d.]+)": \{$/gm)].map(([, version]) => version),
    ["1.2", "1.5", "1.6", "2.0.1", "2.1"],
  );
});

test("names OCPP 1.6 request roots after their action", async () => {
  const source = (await sharedModel())[`${generated}/v16.ts`];
  assert.match(source, /export type BootNotificationRequest = \{/);
  assert.match(source, /export type BootNotificationResponse = \{/);
  assert.doesNotMatch(source, /export type BootNotification = \{/);
});

test("maps every CALL action, and no SEND action, to its payload types", async () => {
  const model = await sharedModel();
  const v16 = model[`${generated}/v16.ts`].replace(/\s+/g, " ");
  const v21 = model[`${generated}/v21.ts`].replace(/\s+/g, " ");
  assert.match(
    v16,
    /export interface CallRequests \{[^}]* BootNotification: BootNotificationRequest;/,
  );
  assert.match(v16, /export interface CallResponses \{[^}]* Reset: ResetResponse;/);
  assert.match(v21, /export interface CallRequests \{[^}]* Reset: ResetRequest;/);
  assert.doesNotMatch(v21, /export interface Call\w+ \{[^}]* NotifyPeriodicEventStream: /);
});

test("maps every SEND action of the catalog to its payload type", async () => {
  const model = await sharedModel();
  const flat = (version) => model[`${generated}/${version}.ts`].replace(/\s+/g, " ");
  assert.match(
    flat("v21"),
    /export interface SendPayloads \{ NotifyPeriodicEventStream: NotifyPeriodicEventStream; \}/,
  );
  for (const version of ["v16", "v201"]) {
    assert.match(flat(version), /export type SendPayloads = Record<never, never>;/);
  }
});

test("imports every schema of the version, and only those, as JSON", async () => {
  const vendored = await readJson(root, vendoredManifest);
  const derived = await readJson(root, derivedManifest);
  const model = await sharedModel();
  for (const [version, folder, manifest] of [
    ["1.2", "v12", derived],
    ["1.5", "v15", derived],
    ["1.6", "v16", vendored],
    ["2.0.1", "v201", vendored],
    ["2.1", "v21", vendored],
  ]) {
    const source = model[`${validation}/${folder}.ts`];
    const imported = [...source.matchAll(/^import \w+ from "([^"]+)" with \{ type: "json" \};$/gm)]
      .map(([, path]) => path)
      .sort();
    const expected = manifest.files
      .filter((file) => file.version === version)
      .map(({ path }) => path.replace("packages/sdk/", "../../../"))
      .sort();
    assert(expected.length > 0);
    assert.deepEqual(imported, expected);
    assert.match(source, new RegExp(`^// ocppVersion: ${version.replaceAll(".", "\\.")}$`, "m"));
    assert.match(source, new RegExp(`export const schemas: VersionSchemas<"${version}"> = \\{`));
  }
});

test("keys request, response and send schemas by catalog action", async () => {
  const model = await sharedModel();
  const flat = (folder) => model[`${validation}/${folder}.ts`].replace(/\s+/g, " ");
  assert.match(flat("v16"), /request: \{ Authorize: AuthorizeRequest,/);
  assert.match(flat("v16"), /response: \{ Authorize: AuthorizeResponse,/);
  assert.match(flat("v16"), /send: \{\},/);
  assert.match(
    flat("v21"),
    /send: \{ NotifyPeriodicEventStream: NotifyPeriodicEventStreamSend,? \}/,
  );
  assert.doesNotMatch(flat("v21"), /request: \{[^}]*NotifyPeriodicEventStream:/);
});

test("emits the divergence rules of OCPP 1.2 and 1.5 into their own schema set only", async () => {
  const { rules } = await readJson(root, divergences);
  const model = await sharedModel();
  for (const [path, source] of Object.entries(model)) {
    const version = { [`${validation}/v12.ts`]: "1.2", [`${validation}/v15.ts`]: "1.5" }[path];
    const expected = rules.filter((rule) => rule.version === version).map(({ id }) => id);
    assert.deepEqual(
      [...source.matchAll(/^ +id: "(.*)",$/gm)].map(([, id]) => id),
      expected,
      path,
    );
    assert.equal(expected.length > 0, version !== undefined);
    assert.equal(/divergences/i.test(source), version !== undefined, path);
  }
});

test("rejects schema sets stale against an altered divergence rule", async () => {
  await withCopy(async (directory) => {
    await edit(directory, divergences, ({ rules }) => {
      rules.find(({ version }) => version === "1.5").source.section = "6.99";
    });
    await assert.rejects(checkModel(directory), /validation\/generated\/v12\.ts is stale/);
  });
});

for (const version of ["1.6", "3.0"]) {
  test(`rejects a divergence rule of OCPP ${version}`, async () => {
    await withCopy(async (directory) => {
      await edit(directory, divergences, ({ rules }) => {
        rules[0].version = version;
      });
      await assert.rejects(generateModel(directory), {
        message: `Divergence rule 1.2-authorize-request-id-tag of OCPP ${version}, which has no derived schemas`,
      });
    });
  });
}

for (const action of ["DataTransfer", "constructor"]) {
  test(`rejects a divergence rule of the action ${action}, unknown to its version`, async () => {
    await withCopy(async (directory) => {
      await edit(directory, divergences, ({ rules }) => {
        rules[0].action = action;
      });
      await assert.rejects(generateModel(directory), {
        message: `Divergence rule 1.2-authorize-request-id-tag names ${action}, not a CALL action of OCPP 1.2`,
      });
    });
  });
}

test("rejects another format of the divergence rules", async () => {
  await withCopy(async (directory) => {
    await edit(directory, divergences, (file) => {
      file.formatVersion = 2;
    });
    await assert.rejects(generateModel(directory), /formatVersion 2 of normative\/legacy-diverg/);
  });
});

test("accepts the committed generated files", async () => {
  await checkModel(root);
});

test("rejects a stale action catalog", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, output);
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace("Authorize", "Authorise"));
    await assert.rejects(checkModel(directory, await sharedModel()), /actions\.ts is stale/);
  });
});

test("rejects stale payload types", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, generated, "v21.ts");
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace("ImmediateAndResume", "Immediate"));
    await assert.rejects(checkModel(directory, await sharedModel()), /v21\.ts is stale/);
  });
});

test("rejects a stale validation schema module", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, validation, "v201.ts");
    const committed = await readFile(path, "utf8");
    await writeFile(
      path,
      committed.replace("Authorize: AuthorizeRequest", "Authorize: ResetRequest"),
    );
    await assert.rejects(
      checkModel(directory, await sharedModel()),
      /validation\/generated\/v201\.ts is stale/,
    );
  });
});

test("rejects missing payload types", async () => {
  await withCopy(async (directory) => {
    await rm(join(directory, generated, "v16.ts"));
    await assert.rejects(checkModel(directory, await sharedModel()), /v16\.ts is missing/);
  });
});

test("rejects schemas vendored from another archive than the pinned release", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "packages/sdk/provenance/sources.json");
    const sources = JSON.parse(await readFile(path, "utf8"));
    const release = sources.releases.find(({ version }) => version === "2.0.1");
    release.archive.sha256 = "0".repeat(64);
    await writeFile(path, JSON.stringify(sources, null, 2) + "\n");
    await assert.rejects(generateModel(directory), /Archive mismatch for 2\.0\.1/);
  });
});

test("rejects schemas from an archive the release does not declare", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "packages/sdk/schemas/manifest.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    const entry = manifest.files.find(({ archive }) => archive.file === "ocpp-16-security.zip");
    entry.archive.sha256 = "0".repeat(64);
    await writeFile(path, JSON.stringify(manifest, null, 2) + "\n");
    await assert.rejects(
      generateModel(directory),
      /Archive mismatch for 1\.6: ocpp-16-security\.zip is not declared by the release/,
    );
  });
});

test("rejects schemas derived from another archive than the pinned release", async () => {
  await withCopy(async (directory) => {
    await edit(directory, derivedManifest, ({ files }) => {
      files.find(({ version }) => version === "1.5").archive.sha256 = "0".repeat(64);
    });
    await assert.rejects(
      generateModel(directory),
      /Archive mismatch for 1\.5: ocpp-15\.zip is not declared by the release/,
    );
  });
});

for (const [fault, change] of [
  ["with another digest", (file) => (file.members[0].sha256 = "0".repeat(64))],
  ["the release does not declare", (file) => (file.members[0].path = "OCPP 1.2/Other.wsdl")],
  ["left out of the manifest", (file) => (file.members = [])],
]) {
  test(`rejects schemas derived from a WSDL ${fault}`, async () => {
    await withCopy(async (directory) => {
      await edit(directory, derivedManifest, ({ files }) => {
        change(files.find(({ version }) => version === "1.2"));
      });
      await assert.rejects(
        generateModel(directory),
        /WSDL mismatch for 1\.2: .*v12\/Authorize\.json does not come from the declared WSDLs/,
      );
    });
  });
}

test("rejects a declared WSDL no schema is derived from", async () => {
  await withCopy(async (directory) => {
    const { releases } = await readJson(directory, "packages/sdk/provenance/sources.json");
    const { csms, station } = releases.find(({ version }) => version === "1.2").soapServices;
    await edit(directory, derivedManifest, ({ files }) => {
      for (const file of files) {
        if (file.version === "1.2") file.members = [csms];
      }
    });
    await assert.rejects(generateModel(directory), {
      message: `No derived schemas from ${station.path} for OCPP 1.2`,
    });
  });
});

async function dropResponseSchema(directory) {
  await edit(directory, derivedManifest, (manifest) => {
    manifest.files = manifest.files.filter(
      ({ path }) => !path.endsWith("v15/DataTransferResponse.json"),
    );
  });
}

async function addUnusedSchema(directory) {
  const added = "packages/sdk/derived-schemas/v12/DataTransfer.json";
  await cp(join(directory, added.replace("v12", "v15")), join(directory, added));
  await edit(directory, derivedManifest, ({ files }) => {
    files.push({ ...files.find(({ version }) => version === "1.2"), path: added });
  });
}

test("rejects a derived schema missing from the manifest", async () => {
  await withCopy(async (directory) => {
    await dropResponseSchema(directory);
    await assert.rejects(generateModel(directory), /No DataTransferResponse root type/);
  });
});

test("rejects a derived schema no action uses", async () => {
  await withCopy(async (directory) => {
    await addUnusedSchema(directory);
    await assert.rejects(generateModel(directory), /Schemas of OCPP 1\.2 used by no action/);
  });
});

test("never reads a legacy schema from the vendored manifest", async () => {
  await withCopy(async (directory) => {
    const moved = [];
    await edit(directory, derivedManifest, (manifest) => {
      moved.push(...manifest.files.filter(({ version }) => version === "1.2"));
      manifest.files = manifest.files.filter(({ version }) => version !== "1.2");
    });
    await edit(directory, vendoredManifest, ({ files }) => files.push(...moved));
    await assert.rejects(generateModel(directory), /No derived schemas for OCPP 1\.2/);
  });
});

test("rejects payload types stale against an altered derived schema", async () => {
  await withCopy(async (directory) => {
    const path = "packages/sdk/derived-schemas/v12/Authorize.json";
    const derived = await readFile(join(directory, path), "utf8");
    const altered = derived.replace('"string"', '"number"');
    assert.notEqual(altered, derived);
    await writeFile(join(directory, path), altered);
    await assert.rejects(checkModel(directory), /v12\.ts is stale/);
  });
});

test("rejects an unknown release key", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "packages/sdk/provenance/sources.json");
    const sources = JSON.parse(await readFile(path, "utf8"));
    const release = sources.releases.find(({ version }) => version === "1.6");
    release.smartChargingWhitepaper = { edition: 1, archive: { file: "x.zip" } };
    await writeFile(path, JSON.stringify(sources, null, 2) + "\n");
    await assert.rejects(
      generateModel(directory),
      /Unknown key smartChargingWhitepaper in OCPP 1\.6 release/,
    );
  });
});

test("rejects a declared supplement whose schemas are not vendored", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "packages/sdk/schemas/manifest.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    manifest.files = manifest.files.filter(({ innerArchive }) => !innerArchive);
    await writeFile(path, JSON.stringify(manifest, null, 2) + "\n");
    await assert.rejects(generateModel(directory), /No vendored schemas from .*ocpp-16-security/);
  });
});

test("rejects an inventory action without a direction rule", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "normative/inventory.json");
    const inventory = JSON.parse(await readFile(path, "utf8"));
    const binding = inventory.bindings.find(
      ({ version, binding }) => version === "2.0.1" && binding === "json",
    );
    binding.types.CALL = [...binding.types.CALL, "Unrouted"].sort();
    await writeFile(path, JSON.stringify(inventory, null, 2) + "\n");
    await assert.rejects(generateModel(directory), /2\.0\.1 CALL/);
  });
});

test("rejects a direction rule action missing from the inventory", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, "normative/directions.json");
    const directions = JSON.parse(await readFile(path, "utf8"));
    const binding = directions.bindings.find(
      ({ version, binding }) => version === "2.1" && binding === "json",
    );
    binding.rules[0].actions = [...binding.rules[0].actions, "Uninventoried"];
    await writeFile(path, JSON.stringify(directions, null, 2) + "\n");
    await assert.rejects(generateModel(directory), /2\.1 CALL/);
  });
});

/** The JSON-only actions per version, read back from the module `source`. */
function jsonOnlyActionsOf(source) {
  const body = source.match(/export const jsonOnlyActions = (\{[^]*\}) as const;/)[1];
  return JSON.parse(body.replace(/,(?=\s*[}\]])/g, ""));
}

async function editBinding(directory, path, version, name, change) {
  await edit(directory, path, ({ bindings }) =>
    change(bindings.find((entry) => entry.version === version && entry.binding === name)),
  );
}

test("lists the JSON-only actions of the versions with a SOAP binding", async () => {
  const actions = jsonOnlyActionsOf((await sharedModel())[bindings]);
  assert.deepEqual(Object.keys(actions), ["1.2", "1.5", "1.6"]);
  assert.deepEqual(actions["1.2"], []);
  assert.deepEqual(actions["1.5"], []);
  // The provenance data says where the 11 actions come from.
  const capabilities = await readJson(root, "packages/sdk/provenance/capabilities.json");
  const json16 = capabilities.bindings.find(
    ({ version, binding }) => version === "1.6" && binding === "json",
  );
  assert.equal(json16.origins["security-whitepaper"].length, 11);
  assert.deepEqual(actions["1.6"], json16.origins["security-whitepaper"]);
});

test("records the inventory and direction digests in the binding module header", async () => {
  const [inventory, directions] = await Promise.all([
    readJson(root, "normative/inventory.json"),
    readJson(root, "normative/directions.json"),
  ]);
  assert.equal(
    (await sharedModel())[bindings].split("\n\n")[0],
    [
      "// This file is generated, do not edit.",
      "// Regenerate with: node scripts/generate-model.mjs --write",
      "// formatVersion: 1",
      `// inventorySha256: ${fingerprint(inventory)}`,
      `// directionRulesSha256: ${fingerprint(directions)}`,
    ].join("\n"),
  );
});

test("lists an action that only the SOAP binding loses as JSON-only", async () => {
  await withCopy(async (directory) => {
    const drop = (actions) => actions.filter((action) => action !== "ReserveNow");
    await editBinding(directory, "normative/inventory.json", "1.5", "soap", ({ types }) => {
      types.CALL = drop(types.CALL);
    });
    await editBinding(directory, "normative/directions.json", "1.5", "soap", ({ rules }) => {
      for (const rule of rules) rule.actions = drop(rule.actions);
    });
    const model = await generateModel(directory);
    assert.deepEqual(jsonOnlyActionsOf(model[bindings])["1.5"], ["ReserveNow"]);
    await assert.rejects(checkModel(directory, model), /is stale/);
  });
});

test("rejects a SOAP action that the JSON binding does not have", async () => {
  await withCopy(async (directory) => {
    await editBinding(directory, "normative/inventory.json", "1.6", "soap", ({ types }) => {
      types.CALL = [...types.CALL, "SoapOnly"].sort();
    });
    await editBinding(directory, "normative/directions.json", "1.6", "soap", ({ rules }) => {
      rules[0].actions.push("SoapOnly");
    });
    await assert.rejects(generateModel(directory), /SoapOnly of OCPP 1\.6\/soap differs/);
  });
});

test("rejects a SOAP action whose routes differ from the JSON ones", async () => {
  await withCopy(async (directory) => {
    await editBinding(directory, "normative/directions.json", "1.6", "soap", ({ rules }) => {
      rules.find(({ actions }) => actions.includes("Reset")).actions.push("BootNotification");
    });
    await assert.rejects(generateModel(directory), /BootNotification of OCPP 1\.6\/soap differs/);
  });
});

test("rejects a SEND action on a SOAP binding", async () => {
  await withCopy(async (directory) => {
    // On both bindings, so that the SOAP routes do not differ from the JSON ones.
    for (const name of ["json", "soap"]) {
      await editBinding(directory, "normative/inventory.json", "1.6", name, ({ types }) => {
        types.SEND = ["Heartbeat"];
      });
      await editBinding(directory, "normative/directions.json", "1.6", name, ({ rules }) => {
        rules.push({ ...rules[0], type: "SEND", actions: ["Heartbeat"] });
      });
    }
    await assert.rejects(generateModel(directory), /Heartbeat of OCPP 1\.6\/soap is a SEND/);
  });
});

test("rejects SOAP actions without a direction rule", async () => {
  await withCopy(async (directory) => {
    await edit(directory, "normative/directions.json", (directions) => {
      directions.bindings = directions.bindings.filter(
        ({ version, binding }) => version !== "1.6" || binding !== "soap",
      );
    });
    await assert.rejects(generateModel(directory), /Expected one OCPP 1\.6\/soap binding/);
  });
});

test("rejects a stale binding module", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, bindings);
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace('"GetLog"', '"GetLogs"'));
    await assert.rejects(checkModel(directory, await sharedModel()), /bindings\.ts is stale/);
  });
});

/** The actions per feature profile, read back from the module `source`. */
function featureProfilesOf(source) {
  const body = source.match(/export const featureProfiles = (\{[^]*\}) as const;/)[1];
  return JSON.parse(body.replace(/(\w+):/g, '"$1":').replace(/,(?=\s*[}\]])/g, ""));
}

test("lists the actions of each 1.6 feature profile", async () => {
  const { profiles: expected } = await readJson(root, featureProfiles);
  const actual = featureProfilesOf((await sharedModel())[profiles]);
  assert.equal(expected.length, 6);
  assert.deepEqual(
    Object.entries(actual),
    expected.map(({ id, actions }) => [id, actions]),
  );
});

test("records the inventory and feature profile digests in the feature profile module header", async () => {
  const [inventory, file] = await Promise.all([
    readJson(root, "normative/inventory.json"),
    readJson(root, featureProfiles),
  ]);
  assert.equal(
    (await sharedModel())[profiles].split("\n\n")[0],
    [
      "// This file is generated, do not edit.",
      "// Regenerate with: node scripts/generate-model.mjs --write",
      "// formatVersion: 1",
      "// ocppVersion: 1.6",
      `// inventorySha256: ${fingerprint(inventory)}`,
      `// featureProfilesSha256: ${fingerprint(file)}`,
    ].join("\n"),
  );
});

test("moves an action to the feature profile that lists it", async () => {
  await withCopy(async (directory) => {
    await edit(directory, featureProfiles, ({ profiles: [core, firmware] }) => {
      core.actions = core.actions.filter((action) => action !== "Reset");
      firmware.actions = [...firmware.actions, "Reset"].sort();
    });
    const model = await generateModel(directory);
    const { Core, FirmwareManagement } = featureProfilesOf(model[profiles]);
    assert(!Core.includes("Reset"));
    assert(FirmwareManagement.includes("Reset"));
    await assert.rejects(checkModel(directory, model), /feature-profiles\.ts is stale/);
  });
});

for (const [name, change, message] of [
  [
    "a core action without a feature profile",
    ([core]) => core.actions.shift(),
    /Action Authorize of OCPP 1\.6 has no feature profile/,
  ],
  [
    "a core action in two feature profiles",
    ([core, firmware]) => firmware.actions.unshift(core.actions[0]),
    /Authorize is listed by feature profiles Core and FirmwareManagement/,
  ],
  [
    "a Security Whitepaper action in a feature profile",
    ([core]) => core.actions.push("GetLog"),
    /GetLog of feature profile Core is not a specification action of OCPP 1\.6/,
  ],
]) {
  test(`rejects ${name}`, async () => {
    await withCopy(async (directory) => {
      await edit(directory, featureProfiles, (file) => change(file.profiles));
      await assert.rejects(generateModel(directory), message);
    });
  });
}

test("rejects a stale feature profile module", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, profiles);
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace('"TriggerMessage"', '"TriggerMessages"'));
    await assert.rejects(
      checkModel(directory, await sharedModel()),
      /feature-profiles\.ts is stale/,
    );
  });
});

/** A formatter that runs `code` in Node, with the paths it is given as `files`. */
function fakeFormatter(code, timeout = 20_000) {
  const script = `const files = process.argv.slice(1); ${code}`;
  return { command: process.execPath, args: ["-e", script, "--"], timeout };
}

/** Code that removes the blank line that marks a module as not formatted. */
const formatting = `const { readFileSync, writeFileSync } = require("node:fs");
  for (const file of files) writeFileSync(file, readFileSync(file, "utf8").trimStart());`;

/**
 * Code that leaves a child sharing its stdio, as `oxfmt` shares that of `vp`,
 * and a file named after the pid of both in `pids`. The child ends by itself
 * after 10 s: without the kill it waits for, a test fails, it does not hang.
 */
function leaveChild(pids, { detached = false } = {}) {
  return `const child = require("node:child_process").spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 10_000)"],
      { stdio: "inherit", detached: ${detached} },
    );
    child.unref();
    for (const pid of [child.pid, process.pid]) {
      require("node:fs").writeFileSync(${JSON.stringify(join(pids, "/"))} + pid, "");
    }`;
}

/** `leaveChild`, in a formatter that traps SIGTERM and never returns, but for the same 10 s. */
function neverReturn(pids) {
  return `process.on("SIGTERM", () => {});
    setTimeout(() => process.exit(1), 10_000);
    ${leaveChild(pids)}`;
}

/** The pids of the formatter and its child, once both are known. */
async function startedPids(directory) {
  const pids = await readdir(directory);
  assert.equal(pids.length, 2, "The formatter did not start its child");
  return pids.map(Number);
}

async function isRunning(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // An orphan stays visible as a zombie until PID 1 reaps it, when it does.
  const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
  return !/\) Z /.test(stat);
}

async function assertEnded(pids) {
  await vi.waitFor(
    async () => {
      for (const pid of pids) assert(!(await isRunning(pid)), `${pid} still runs`);
    },
    { timeout: 3000, interval: 20 },
  );
}

/** Fails if `run` leaves a directory of the generator in the system's temporary directory. */
async function withoutLeftovers(run) {
  await withDirectory(async (directory) => {
    vi.stubEnv("TMPDIR", directory);
    try {
      await run(directory);
    } finally {
      vi.unstubAllEnvs();
    }
    // `vp` also has its compile cache there.
    const left = await readdir(directory);
    assert.deepEqual(
      left.filter((name) => name.startsWith("ocpp-ts-")),
      [],
    );
  });
}

const emittedPaths = [
  output,
  bindings,
  profiles,
  ...["v12", "v15", "v16", "v201", "v21"].flatMap((folder) => [
    `${generated}/${folder}.ts`,
    `${validation}/${folder}.ts`,
  ]),
].join(", ");

test("removes its temporary directory after a generation", async () => {
  await withoutLeftovers(() => generateModel(root));
});

test("fails within the timeout when the formatter never returns", async () => {
  await withDirectory(async (pids) => {
    const formatter = fakeFormatter(neverReturn(pids), 1000);
    const start = performance.now();
    await withoutLeftovers(() =>
      assert.rejects(generateModel(root, { formatter }), {
        message: `Formatter timed out after 1000 ms on ${emittedPaths}`,
      }),
    );
    const elapsed = performance.now() - start;
    assert(elapsed < 8000, `Generation failed after ${elapsed} ms`);
    await assertEnded(await startedPids(pids));
  });
});

test("reports the stderr of a formatter that fails, with repository paths", async () => {
  const failing = fakeFormatter(
    `console.error("unexpected token in " + files[0]);
    process.exitCode = 3;`,
  );
  await withoutLeftovers(() =>
    assert.rejects(generateModel(root, { formatter: failing }), {
      message: `Formatter failed on ${emittedPaths}: unexpected token in ${output}\n`,
    }),
  );
});

// Code of 1 MiB, in half as many characters: the two-byte ones straddle any even boundary.
const mebibyte = '"x" + "é".repeat(2 ** 19 - 1) + "y"';

test("reports up to 1 MiB of stderr, decoded as a whole", async () => {
  const formatter = fakeFormatter(`process.stderr.write(${mebibyte}); process.exitCode = 3;`);
  await assert.rejects(generateModel(root, { formatter }), ({ message }) => {
    const stderr = message.replace(`Formatter failed on ${emittedPaths}: `, "");
    // Not `assert.equal`, which would print both.
    assert(stderr === `x${"é".repeat(2 ** 19 - 1)}y`, `${stderr.length} characters`);
    return true;
  });
});

// It writes a little more than the bound and stays: without the bound, the test
// reports the timeout rather than exhausting the memory.
for (const stream of ["stdout", "stderr"]) {
  test(`kills a formatter that writes more than 1 MiB to ${stream}`, async () => {
    await withDirectory(async (pids) => {
      const formatter = fakeFormatter(
        `${neverReturn(pids)}
        process.${stream}.write(${mebibyte} + "z");`,
        5000,
      );
      await withoutLeftovers(() =>
        assert.rejects(generateModel(root, { formatter }), {
          message: `Formatter wrote more than 1048576 bytes to ${stream} on ${emittedPaths}`,
        }),
      );
      await assertEnded(await startedPids(pids));
    });
  });
}

// `spawn` emits "error" for the first failure, and throws for the second.
for (const [code, command] of [
  ["ENOENT", join(root, "no-such-formatter")],
  ["ENOTDIR", join(root, "package.json", "no-such-formatter")],
]) {
  test(`reports the files and error of a formatter that cannot start (${code})`, async () => {
    const formatter = { command, args: [], timeout: 20_000 };
    await withoutLeftovers(() =>
      assert.rejects(generateModel(root, { formatter }), ({ message }) => {
        assert(message.startsWith(`Formatter failed on ${emittedPaths}: `), message);
        assert(message.includes(code), message);
        return true;
      }),
    );
  });
}

for (const [end, code] of [
  ["exit code 3", "process.exitCode = 3;"],
  ["signal SIGKILL", 'process.kill(process.pid, "SIGKILL");'],
]) {
  test(`reports the ${end} of a formatter that fails without stderr`, async () => {
    await assert.rejects(generateModel(root, { formatter: fakeFormatter(code) }), {
      message: `Formatter failed on ${emittedPaths}: ${end}`,
    });
  });
}

// Out of reach of the kill, a child that left the process group only loses the streams.
for (const [title, detached] of [
  ["a child of a finished formatter", false],
  ["a child that left the process group", true],
]) {
  test(`fails within the timeout when ${title} keeps its output open`, async () => {
    await withDirectory(async (pids) => {
      const formatter = fakeFormatter(leaveChild(pids, { detached }), 1000);
      const start = performance.now();
      await withoutLeftovers(() =>
        assert.rejects(generateModel(root, { formatter }), {
          message: `Formatter timed out after 1000 ms on ${emittedPaths}`,
        }),
      );
      const elapsed = performance.now() - start;
      assert(elapsed < 8000, `Generation failed after ${elapsed} ms`);
      const started = await startedPids(pids);
      if (detached) {
        for (const pid of started) if (await isRunning(pid)) process.kill(pid, "SIGKILL");
      }
      await assertEnded(started);
    });
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`ends the formatter when ${signal} interrupts the generator`, async () => {
    await withDirectory(async (pids) => {
      await withoutLeftovers(async () => {
        const formatter = fakeFormatter(neverReturn(pids));
        const generator = new URL("generate-model.mjs", import.meta.url).href;
        const child = spawn(process.execPath, [
          "--input-type=module",
          "-e",
          `import { generateModel } from ${JSON.stringify(generator)};
          await generateModel(${JSON.stringify(root)}, { formatter: ${JSON.stringify(formatter)} });`,
        ]);
        const errors = child.stderr.setEncoding("utf8").toArray();
        const started = await vi.waitFor(() => startedPids(pids), { timeout: 8000, interval: 20 });
        child.kill(signal);
        assert.deepEqual(await once(child, "close"), [1, null]);
        assert.match(
          (await errors).join(""),
          new RegExp(`Error: Formatter interrupted by ${signal} on ${emittedPaths}\n`),
        );
        await assertEnded(started);
      });
    });
  });
}

const listeners = () =>
  ["SIGINT", "SIGTERM", "SIGHUP"].map((signal) => process.listenerCount(signal));

// A formatter can start before the generator runs again, which a busy machine
// may delay: a signal sent once the formatter is seen must find a listener.
test("listens to the signals before the formatter starts", async () => {
  const { spawn: start } = await vi.importActual("node:child_process");
  let starting;
  vi.mocked(spawn).mockImplementationOnce((...args) => {
    starting = listeners();
    return start(...args);
  });
  const before = listeners();
  await generateModel(root, { formatter: fakeFormatter(formatting) });
  assert.deepEqual(
    starting,
    before.map((count) => count + 1),
    "When the formatter starts",
  );
  const formatter = { command: join(root, "no-such-formatter"), args: [], timeout: 20_000 };
  await assert.rejects(generateModel(root, { formatter }));
  assert.deepEqual(listeners(), before, "After a formatter that cannot start");
});

test("listens to the signals only while the formatter runs", async () => {
  const before = listeners();
  await generateModel(root, { formatter: fakeFormatter(formatting) });
  assert.deepEqual(listeners(), before, "After a success");
  await assert.rejects(generateModel(root, { formatter: fakeFormatter("process.exitCode = 3;") }));
  assert.deepEqual(listeners(), before, "After a failure");
});

// `vp` exits with 0 whatever the number of files an ignore rule excludes, short
// of all of them. This one is emitted as it is formatted.
test("names a module that the formatter skipped", async () => {
  await withoutLeftovers(async (directory) => {
    const ignored = join(directory, "ignored");
    await writeFile(ignored, "**/validation/generated/v21.ts\n");
    const formatter = {
      command: join(root, "node_modules/.bin/vp"),
      args: ["fmt", `--ignore-path=${ignored}`],
      timeout: 20_000,
    };
    await assert.rejects(generateModel(root, { formatter }), {
      message: `Formatter left ${validation}/v21.ts missing, empty or unformatted`,
    });
  });
});

for (const [fault, code] of [
  ["emptied", 'writeFileSync(files[0], "");'],
  ["deleted", 'require("node:fs").unlinkSync(files[0]);'],
]) {
  test(`names a module that the formatter ${fault}`, async () => {
    const formatter = fakeFormatter(`${formatting} ${code}`);
    await withoutLeftovers(() =>
      assert.rejects(generateModel(root, { formatter }), {
        message: `Formatter left ${output} missing, empty or unformatted`,
      }),
    );
  });
}

test("removes its temporary directory when a module cannot be written to it", async () => {
  await withoutLeftovers(async () => {
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("ENOSPC"));
    await assert.rejects(generateModel(root), { message: "ENOSPC" });
  });
});

test("reports a temporary directory it cannot remove, unless the format failed first", async () => {
  for (const [code, message] of [
    [formatting, "EBUSY"],
    ["process.exitCode = 3;", `Formatter failed on ${emittedPaths}: exit code 3`],
  ]) {
    await withDirectory(async (directory) => {
      vi.stubEnv("TMPDIR", directory);
      vi.mocked(rm).mockRejectedValueOnce(new Error("EBUSY"));
      try {
        await assert.rejects(generateModel(root, { formatter: fakeFormatter(code) }), { message });
      } finally {
        vi.unstubAllEnvs();
      }
    });
  }
});

/** Fails if `fault` does not stop the generation before its first format. */
async function assertNothingFormatted(fault, message) {
  await withCopy(async (directory) => {
    await fault(directory);
    await withDirectory(async (marks) => {
      const marking = fakeFormatter(
        `require("node:fs").writeFileSync(${JSON.stringify(join(marks, "/"))} + process.pid, "");`,
      );
      await assert.rejects(generateModel(directory, { formatter: marking }), message);
      // A format that a rejection did not stop would start in the background.
      await sleep(500);
      assert.deepEqual(await readdir(marks), [], `Formats despite ${message}`);
    });
  });
}

test("starts no format when the schemas of any version cannot be loaded", async () => {
  await Promise.all(
    [
      ["1.2", derivedManifest],
      ["1.5", derivedManifest],
      ["1.6", vendoredManifest],
      ["2.0.1", vendoredManifest],
      ["2.1", vendoredManifest],
    ].map(([version, manifest]) =>
      assertNothingFormatted(
        (directory) =>
          edit(directory, manifest, ({ files }) => {
            files.find((file) => file.version === version).archive.sha256 = "0".repeat(64);
          }),
        new RegExp(`Archive mismatch for ${version.replaceAll(".", "\\.")}:`),
      ),
    ),
  );
});

test("starts no format when the modules of a version cannot be emitted", async () => {
  await Promise.all([
    assertNothingFormatted(dropResponseSchema, /No DataTransferResponse root type/),
    assertNothingFormatted(addUnusedSchema, /Schemas of OCPP 1\.2 used by no action/),
  ]);
});
