import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { test, vi } from "vite-plus/test";
import { checkModel, generateModel } from "./generate-model.mjs";
import { fingerprint, readJson } from "./provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = "packages/sdk/src/model/generated";
const output = `${generated}/actions.ts`;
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
// formatter and its file rather than its own timeout.
vi.setConfig({ testTimeout: 30_000 });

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
    assert.match(source, /export interface BootNotificationRequest \{/);
    assert.match(source, /export interface BootNotificationResponse \{/);
    assert.doesNotMatch(source, /export interface BootNotification \{/);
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
  assert.match(source, /export interface BootNotificationRequest \{/);
  assert.match(source, /export interface BootNotificationResponse \{/);
  assert.doesNotMatch(source, /export interface BootNotification \{/);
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

/** A formatter that runs `code` in Node, which leaves `--stdin-filepath=…` to it. */
function fakeFormatter(code, timeout) {
  return { command: process.execPath, args: ["-e", code, "--"], timeout };
}

// `vp` waited for its `oxfmt` child, so the fake has a child that shares its
// stdio. Both end by themselves after 10 s: without the timeout this test
// fails, it does not hang.
test("fails within the timeout when the formatter never returns", async () => {
  const stuck = fakeFormatter(
    `process.on("SIGTERM", () => {});
    require("node:child_process").spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 10_000)"],
      { stdio: "inherit" },
    );
    setTimeout(() => process.exit(1), 10_000);`,
    200,
  );
  const start = performance.now();
  await assert.rejects(generateModel(root, { formatter: stuck, concurrency: 1 }), {
    message:
      /^Formatter timed out after 200 ms on packages\/sdk\/src\/(model|validation)\/generated\/\w+\.ts$/,
  });
  const elapsed = performance.now() - start;
  assert(elapsed < 8000, `Generation failed after ${elapsed} ms`);
});

test("reports the file and stderr of a formatter that fails", async () => {
  const failing = fakeFormatter(
    `process.stdin.resume().on("end", () => {
      console.error("unexpected token");
      process.exitCode = 3;
    });`,
    20_000,
  );
  await assert.rejects(generateModel(root, { formatter: failing }), {
    message:
      /^Formatter failed on packages\/sdk\/src\/(model|validation)\/generated\/\w+\.ts: unexpected token\n$/,
  });
});

test("reports the file and error of a formatter that cannot start", async () => {
  const missing = { command: join(root, "no-such-formatter"), args: [], timeout: 20_000 };
  await assert.rejects(generateModel(root, { formatter: missing }), {
    message:
      /^Formatter failed on packages\/sdk\/src\/(model|validation)\/generated\/\w+\.ts: .*ENOENT/,
  });
});

// `spawn` throws for this failure, instead of emitting "error".
test("reports the file and error of a formatter that `spawn` refuses", async () => {
  const refused = {
    command: join(root, "package.json", "no-such-formatter"),
    args: [],
    timeout: 20_000,
  };
  await assert.rejects(generateModel(root, { formatter: refused, concurrency: 1 }), {
    message: /^Formatter failed on packages\/sdk\/src\/model\/generated\/\w+\.ts: .*ENOTDIR/,
  });
});

for (const [end, code] of [
  ["exit code 3", "process.exitCode = 3;"],
  ["signal SIGKILL", 'process.kill(process.pid, "SIGKILL");'],
]) {
  test(`reports the ${end} of a formatter that fails without stderr`, async () => {
    await assert.rejects(
      generateModel(root, { formatter: fakeFormatter(code, 20_000), concurrency: 1 }),
      { message: `Formatter failed on ${output}: ${end}` },
    );
  });
}

test("fails within the timeout when a child of a finished formatter keeps its output open", async () => {
  const leaving = fakeFormatter(
    `require("node:child_process")
      .spawn(process.execPath, ["-e", "setTimeout(() => {}, 10_000)"], {
        stdio: ["ignore", "inherit", "ignore"],
      })
      .unref();`,
    1000,
  );
  const start = performance.now();
  await assert.rejects(generateModel(root, { formatter: leaving, concurrency: 1 }), {
    message: `Formatter timed out after 1000 ms on ${output}`,
  });
  const elapsed = performance.now() - start;
  assert(elapsed < 8000, `Generation failed after ${elapsed} ms`);
});

// The rule makes the module larger than what a pipe holds, so the write is
// still pending when the formatter ends.
for (const [title, code, message] of [
  [
    "reports the stderr of a formatter that fails without reading its input",
    'console.error("bad config"); process.exitCode = 3;',
    /^Formatter failed on .*validation\/generated\/v12\.ts: bad config\n$/,
  ],
  [
    "rejects the output of a formatter that succeeds without reading its input",
    'console.log("export {};");',
    /^Formatter failed on .*validation\/generated\/v12\.ts: Error: .*(EPIPE|ECONNRESET)/,
  ],
]) {
  test(title, async () => {
    await withCopy(async (directory) => {
      await edit(directory, divergences, ({ rules }) => {
        rules[0].padding = "x".repeat(5_000_000);
      });
      const formatter = fakeFormatter(
        `if (process.argv.at(-1).endsWith("validation/generated/v12.ts")) { ${code} }
        else process.stdin.pipe(process.stdout);`,
        20_000,
      );
      await assert.rejects(generateModel(directory, { formatter }), { message });
    });
  });
}

test("decodes a character the formatter writes in two parts", async () => {
  const split = fakeFormatter(
    `process.stdin.resume().on("end", () => {
      process.stdout.write(Buffer.of(0xc3));
      setTimeout(() => process.stdout.write(Buffer.of(0xa9)), 100);
    });`,
    20_000,
  );
  const model = await generateModel(root, { formatter: split });
  assert.deepEqual([...new Set(Object.values(model))], ["é"]);
});

test("keeps the order of the modules whichever format ends first", async () => {
  const reversed = fakeFormatter(
    `const path = process.argv.at(-1).replace("--stdin-filepath=", "");
    process.stdin.resume().on("end", () => {
      const wait = path.endsWith("actions.ts") ? 400 : path.includes("/model/") ? 200 : 0;
      setTimeout(() => process.stdout.write(path), wait);
    });`,
    20_000,
  );
  const paths = [
    output,
    ...["v12", "v15", "v16", "v201", "v21"].flatMap((folder) => [
      `${generated}/${folder}.ts`,
      `${validation}/${folder}.ts`,
    ]),
  ];
  const model = await generateModel(root, { formatter: reversed, concurrency: 4 });
  assert.deepEqual(
    Object.entries(model),
    paths.map((path) => [path, path]),
  );
});

/** Fails if `fault` does not stop the generation before its first format. */
async function assertNothingFormatted(fault, message) {
  await withCopy(async (directory) => {
    await fault(directory);
    await withDirectory(async (marks) => {
      const marking = fakeFormatter(
        `require("node:fs").writeFileSync(${JSON.stringify(join(marks, "/"))} + process.pid, "");
        process.stdin.pipe(process.stdout);`,
        20_000,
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

test("ends the running formats and starts no other when one fails", async () => {
  await withDirectory(async (pids) => {
    const formatter = fakeFormatter(
      `const { readdirSync, writeFileSync } = require("node:fs");
      const pids = ${JSON.stringify(join(pids, "/"))};
      setTimeout(() => process.exit(1), 10_000);
      if (process.argv.at(-1).endsWith("/actions.ts")) {
        setInterval(() => {
          if (readdirSync(pids).length < 2) return;
          console.error("unexpected token");
          process.exit(3);
        }, 10);
      } else writeFileSync(pids + process.pid, "");`,
      20_000,
    );
    const start = performance.now();
    await assert.rejects(generateModel(root, { formatter, concurrency: 3 }), {
      message: `Formatter failed on ${output}: unexpected token\n`,
    });
    const elapsed = performance.now() - start;
    const started = await readdir(pids);
    assert.equal(started.length, 2);
    for (const pid of started) {
      assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
    }
    assert(elapsed < 8000, `Generation failed after ${elapsed} ms`);
  });
});

test("runs no more formats at once than its concurrency", async () => {
  await withDirectory(async (running) => {
    const counting = fakeFormatter(
      `const { readdirSync, rmSync, writeFileSync } = require("node:fs");
      const running = ${JSON.stringify(join(running, "/"))};
      writeFileSync(running + process.pid, "");
      process.stdin.resume().on("end", () => {
        setTimeout(() => {
          const peers = readdirSync(running).length;
          rmSync(running + process.pid);
          if (peers > 2) process.exitCode = 3;
          else process.stdout.write(String(peers));
        }, 100);
      });`,
      20_000,
    );
    const model = await generateModel(root, { formatter: counting, concurrency: 2 });
    assert.equal(Math.max(...Object.values(model).map(Number)), 2);
  });
});
