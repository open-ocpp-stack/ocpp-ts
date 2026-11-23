import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vite-plus/test";
import { checkModel, generateModel } from "./generate-model.mjs";
import { fingerprint, readJson } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = "packages/sdk/src/model/generated";
const output = `${generated}/actions.ts`;
const validation = "packages/sdk/src/validation/generated";
const inputs = [
  "normative",
  "packages/sdk/schemas",
  "packages/sdk/provenance/sources.json",
  generated,
  validation,
];

async function withCopy(run) {
  const directory = await mkdtemp(join(tmpdir(), "ocpp-ts-generate-model-"));
  try {
    for (const path of inputs) {
      await cp(join(root, path), join(directory, path), { recursive: true });
    }
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Two full generations of every generated file, a cost that grows as payload
// types and validation modules join the model: about 2.3 s locally on the M1
// head, and over Vitest's 5 s default on GitHub runners (about 2.4x slower).
test("generates byte-identical output on repeated runs", { timeout: 30_000 }, async () => {
  const first = await generateModel(root);
  const second = await generateModel(root);
  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first).sort(), [
    output,
    `${generated}/v16.ts`,
    `${generated}/v201.ts`,
    `${generated}/v21.ts`,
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
  const source = (await generateModel(root))[`${generated}/v201.ts`];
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
  const model = await generateModel(root);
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

test("names OCPP 1.6 request roots after their action", async () => {
  const source = (await generateModel(root))[`${generated}/v16.ts`];
  assert.match(source, /export interface BootNotificationRequest \{/);
  assert.match(source, /export interface BootNotificationResponse \{/);
  assert.doesNotMatch(source, /export interface BootNotification \{/);
});

test("maps every CALL action, and no SEND action, to its payload types", async () => {
  const model = await generateModel(root);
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
  const model = await generateModel(root);
  const flat = (version) => model[`${generated}/${version}.ts`].replace(/\s+/g, " ");
  assert.match(
    flat("v21"),
    /export interface SendPayloads \{ NotifyPeriodicEventStream: NotifyPeriodicEventStream; \}/,
  );
  for (const version of ["v16", "v201"]) {
    assert.match(flat(version), /export type SendPayloads = Record<never, never>;/);
  }
});

test("imports every vendored schema of the version, and only those, as JSON", async () => {
  const manifest = await readJson(root, "packages/sdk/schemas/manifest.json");
  const model = await generateModel(root);
  for (const [version, folder] of [
    ["1.6", "v16"],
    ["2.0.1", "v201"],
    ["2.1", "v21"],
  ]) {
    const source = model[`${validation}/${folder}.ts`];
    const imported = [...source.matchAll(/^import \w+ from "([^"]+)" with \{ type: "json" \};$/gm)]
      .map(([, path]) => path)
      .sort();
    const expected = manifest.files
      .filter((file) => file.version === version)
      .map(({ path }) => path.replace("packages/sdk/", "../../../"))
      .sort();
    assert.deepEqual(imported, expected);
    assert.match(source, new RegExp(`^// ocppVersion: ${version.replaceAll(".", "\\.")}$`, "m"));
    assert.match(source, new RegExp(`export const schemas: VersionSchemas<"${version}"> = \\{`));
  }
});

test("keys request, response and send schemas by catalog action", async () => {
  const model = await generateModel(root);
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

test("accepts the committed generated files", async () => {
  await checkModel(root);
});

test("rejects a stale action catalog", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, output);
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace("Authorize", "Authorise"));
    await assert.rejects(checkModel(directory), /actions\.ts is stale/);
  });
});

test("rejects stale payload types", async () => {
  await withCopy(async (directory) => {
    const path = join(directory, generated, "v21.ts");
    const committed = await readFile(path, "utf8");
    await writeFile(path, committed.replace("ImmediateAndResume", "Immediate"));
    await assert.rejects(checkModel(directory), /v21\.ts is stale/);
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
    await assert.rejects(checkModel(directory), /validation\/generated\/v201\.ts is stale/);
  });
});

test("rejects missing payload types", async () => {
  await withCopy(async (directory) => {
    await rm(join(directory, generated, "v16.ts"));
    await assert.rejects(checkModel(directory), /v16\.ts is missing/);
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
