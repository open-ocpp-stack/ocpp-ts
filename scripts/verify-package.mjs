import assert from "node:assert/strict";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkBoundaries, checkRuntimeDependencies } from "./check-boundaries.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = join(root, "packages", "sdk");
const require = createRequire(import.meta.url);
// TypeScript 7 exports its manifest but not its executable.
const typescript = require.resolve("typescript/package.json");
const tsc = join(dirname(typescript), require(typescript).bin.tsc);
const tsc6 = require.resolve("@typescript/typescript6/bin/tsc6");
const name = "@open-ocpp-stack/ocpp-ts";
const { version } = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8"));
const provenance = ["capabilities.json", "NOTICE.md", "sources.json"];
// The vendored schemas and the derived ones ship verbatim, with their manifest
// and notice.
const packedPath = (path) => path.replace(/^packages\/sdk\//, "");
const manifestFiles = (directory) =>
  JSON.parse(readFileSync(join(sdk, directory, "manifest.json"), "utf8")).files;
// Compiled by each consumer: the type-only payload entry points resolve
// through the package name and agree with RequestOf.
const payloadTypes = [
  'import type { RequestOf, ResponseOf } from "@open-ocpp-stack/ocpp-ts/model";',
  'import type * as v12 from "@open-ocpp-stack/ocpp-ts/model/v12";',
  'import type * as v15 from "@open-ocpp-stack/ocpp-ts/model/v15";',
  'import type * as v16 from "@open-ocpp-stack/ocpp-ts/model/v16";',
  'import type * as v201 from "@open-ocpp-stack/ocpp-ts/model/v201";',
  'import type * as v21 from "@open-ocpp-stack/ocpp-ts/model/v21";',
  'const boot12: v12.BootNotificationRequest = { chargePointVendor: "V", chargePointModel: "M" };',
  'const boot15: v15.CallRequests["BootNotification"] = { chargePointVendor: "V", chargePointModel: "M" };',
  'const booted12: v12.BootNotificationResponse = { status: "Accepted", heartbeatInterval: 300 };',
  'const booted15: v15.BootNotificationResponse = { status: "Accepted", currentTime: "2013-02-01T20:53:32Z", heartbeatInterval: 300 };',
  "// @ts-expect-error interval replaces heartbeatInterval in OCPP 1.6",
  'export const interval15: v15.BootNotificationResponse = { status: "Accepted", currentTime: "2013-02-01T20:53:32Z", heartbeatInterval: 300, interval: 300 };',
  'export const responses: [ResponseOf<"1.2", "BootNotification">, ResponseOf<"1.5", "BootNotification">] = [booted12, booted15];',
  "// @ts-expect-error OCPP 1.2 has no DataTransfer",
  'export type DataTransfer12 = RequestOf<"1.2", "DataTransfer">;',
  'export type DataTransfer15 = RequestOf<"1.5", "DataTransfer">;',
  'const boot16: v16.BootNotificationRequest = { chargePointVendor: "V", chargePointModel: "M" };',
  'const boot201: v201.CallRequests["BootNotification"] = {',
  '  chargingStation: { model: "M", vendorName: "V" },',
  '  reason: "PowerUp",',
  "};",
  'const reset21: v21.ResetRequest = { type: "ImmediateAndResume" };',
  "// @ts-expect-error ImmediateAndResume is new in OCPP 2.1",
  'export const reset201: v201.ResetRequest = { type: "ImmediateAndResume" };',
  'export const requests: [RequestOf<"1.2", "BootNotification">, RequestOf<"1.5", "BootNotification">, RequestOf<"1.6", "BootNotification">, RequestOf<"2.0.1", "BootNotification">, RequestOf<"2.1", "Reset">] = [boot12, boot15, boot16, boot201, reset21];',
  'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  'export const schemaVersion: "1.6" = schemas.version;',
  'import { schemas as schemas12 } from "@open-ocpp-stack/ocpp-ts/validation/v12";',
  'import { schemas as schemas15 } from "@open-ocpp-stack/ocpp-ts/validation/v15";',
  'export const legacyVersions: ["1.2", "1.5"] = [schemas12.version, schemas15.version];',
  "",
].join("\n");
// Run by each consumer: the JSON imports of a schema set load without any
// runtime warning, and the validator uses them.
const schemaSet = [
  'import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";',
  'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";',
  'const validator = createValidator({ version: "1.6", schemas });',
  "console.log(JSON.stringify({",
  "  version: schemas.version,",
  "  requests: Object.keys(schemas.request).length,",
  "  frozen: Object.isFrozen(schemas.request.Authorize),",
  '  valid: validator.validate("Authorize", "request", { idTag: "A" }).ok,',
  '  code: validator.safeParse("Authorize", "request", {}).error?.code,',
  "}));",
  "",
].join("\n");
// Run by each consumer for the versions whose schemas this project derives:
// heartbeatInterval is the property OCPP 1.6 renamed to interval.
const legacySchemaSet = (entry, version) =>
  [
    'import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";',
    'import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/' + entry + '";',
    'import { decodeFrame, encodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";',
    "const version = " + JSON.stringify(version) + ";",
    "const validator = createValidator({ version, schemas });",
    'const boot = { status: "Accepted", currentTime: "2013-02-01T20:53:32.486Z" };',
    'const parse = (payload) => validator.safeParse("BootNotification", "response", payload);',
    'const call = JSON.stringify([2, "1", "Authorize", { idTag: "A" }]);',
    "const decoded = decodeFrame(call, { version });",
    "console.log(JSON.stringify({",
    "  version: schemas.version,",
    "  requests: Object.keys(schemas.request).length,",
    "  frozen: Object.isFrozen(schemas.request.Authorize),",
    "  valid: parse({ ...boot, heartbeatInterval: 300 }).ok,",
    "  intervalAdded: parse({ ...boot, heartbeatInterval: 300, interval: 300 }).error?.code,",
    "  intervalInstead: parse({ ...boot, interval: 300 }).error?.code,",
    "  roundTrip: decoded.ok && encodeFrame(decoded.frame, { version }).raw === call,",
    "}));",
    "",
  ].join("\n");
const legacyResult = (version, requests, intervalInstead) => ({
  version,
  requests,
  frozen: true,
  valid: true,
  intervalAdded: "FormationViolation",
  intervalInstead,
  roundTrip: true,
});
// Each schema set is loaded alone, in its own process.
const schemaSets = new Map([
  // heartbeatInterval is optional in OCPP 1.2 and required in OCPP 1.5.
  [
    "v12",
    {
      source: legacySchemaSet("v12", "1.2"),
      expected: legacyResult("1.2", 18, "FormationViolation"),
    },
  ],
  [
    "v15",
    {
      source: legacySchemaSet("v15", "1.5"),
      expected: legacyResult("1.5", 24, "OccurenceConstraintViolation"),
    },
  ],
  [
    "v16",
    {
      source: schemaSet,
      expected: {
        version: "1.6",
        requests: 39,
        frozen: true,
        valid: true,
        code: "OccurenceConstraintViolation",
      },
    },
  ],
]);
const entryPoints = new Map([
  [".", "index"],
  ["./model", "model/index"],
  ["./model/v12", "model/v12"],
  ["./model/v15", "model/v15"],
  ["./model/v16", "model/v16"],
  ["./model/v201", "model/v201"],
  ["./model/v21", "model/v21"],
  ["./rpc", "rpc/index"],
  ["./wire", "wire/index"],
  ["./transports/memory", "transports/memory"],
  ["./validation", "validation/index"],
  ["./validation/v12", "validation/v12"],
  ["./validation/v15", "validation/v15"],
  ["./validation/v16", "validation/v16"],
  ["./validation/v201", "validation/v201"],
  ["./validation/v21", "validation/v21"],
]);

function run(binary, arguments_, cwd = root, env = process.env) {
  try {
    return execFileSync(binary, arguments_, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    throw new Error(
      binary +
        " " +
        arguments_.join(" ") +
        " failed\n" +
        (error.stdout ?? "") +
        (error.stderr ?? ""),
    );
  }
}

function verifyConsumer(directory, archive, runtime, node = process.execPath) {
  const env = { ...process.env, PATH: [dirname(node), process.env.PATH].join(delimiter) };
  mkdirSync(directory);
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({
      name: "external-m0-consumer",
      private: true,
      type: "module",
    }),
  );
  copyFileSync(
    join(root, "examples", "boot-notification.ts"),
    join(directory, "boot-notification.ts"),
  );
  writeFileSync(join(directory, "payload-types.ts"), payloadTypes);
  for (const [entry, { source }] of schemaSets) {
    writeFileSync(join(directory, "schema-set-" + entry + ".mjs"), source);
  }

  if (runtime === "node") {
    run(
      "npm",
      ["install", "--engine-strict", "--ignore-scripts", "--no-audit", "--no-fund", archive],
      directory,
      env,
    );
  } else {
    run("bun", ["add", "--ignore-scripts", archive], directory, {
      ...process.env,
      BUN_INSTALL_CACHE_DIR: join(directory, "bun-cache"),
    });
  }

  const installed = join(directory, "node_modules", name);
  assert(lstatSync(installed).isDirectory(), "The SDK must be installed as a directory");
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  assert.equal(manifest.type, "module");
  assert.equal(manifest.sideEffects, false);
  assert.equal(manifest.engines.node, "^22.13.0 || ^24.0.0 || ^26.0.0");
  assert.deepEqual(
    manifest.exports,
    Object.fromEntries(
      [...entryPoints].map(([key, path]) => [
        key,
        { types: "./dist/" + path + ".d.ts", import: "./dist/" + path + ".js" },
      ]),
    ),
  );
  checkRuntimeDependencies(manifest);
  for (const { path, sha256 } of manifestFiles("derived-schemas")) {
    const bytes = readFileSync(join(installed, packedPath(path)));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, path);
  }

  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "NodeNext",
        verbatimModuleSyntax: true,
        types: [],
        outDir: "compiled",
      },
      files: ["boot-notification.ts", "payload-types.ts"],
    }),
  );
  run(node, [tsc, "-p", "."], directory, env);
  run(node, [tsc6, "-p", ".", "--noEmit"], directory, env);
  for (const compiler of [tsc, tsc6]) {
    run(
      node,
      [compiler, "-p", ".", "--module", "ESNext", "--moduleResolution", "Bundler", "--noEmit"],
      directory,
      env,
    );
  }
  const executable = runtime === "node" ? node : "bun";
  const runtimeVersion = run(executable, ["--version"], directory, env);
  const response = JSON.parse(run(executable, ["compiled/boot-notification.js"], directory, env));
  assert.equal(response.status, "Accepted");
  assert.equal(response.interval, 60);
  const loadedSchemaSets = [...schemaSets].map(([entry, { expected }]) => {
    const script = "schema-set-" + entry + ".mjs";
    const loaded = spawnSync(executable, [script], { cwd: directory, env, encoding: "utf8" });
    assert.equal(loaded.status, 0, script + " failed\n" + loaded.stderr);
    assert.equal(loaded.stderr, "", "Loading a schema set must print no warning");
    const result = JSON.parse(loaded.stdout);
    assert.deepEqual(result, expected, script);
    return result;
  });

  if (runtime === "node") {
    const tree = JSON.parse(run("npm", ["ls", "--all", "--json"], directory, env));
    assert.deepEqual(Object.keys(tree.dependencies), [name]);
    assert.deepEqual(tree.dependencies[name].dependencies ?? {}, {});
  } else {
    const rootModules = join(directory, "node_modules");
    assert.deepEqual(
      readdirSync(rootModules).filter((entry) => !entry.startsWith(".")),
      ["@open-ocpp-stack"],
    );
    assert.deepEqual(readdirSync(join(rootModules, "@open-ocpp-stack")), ["ocpp-ts"]);
    assert(
      !existsSync(join(installed, "node_modules")),
      "The SDK must have no nested dependencies",
    );
    console.log(run("bun", ["pm", "ls", "--all"], directory));
  }
  console.log(
    JSON.stringify(
      {
        runtime,
        runtimeVersion,
        response,
        schemaSets: loadedSchemaSets,
        dependencies: { [name]: manifest.version },
      },
      null,
      2,
    ),
  );
}

checkBoundaries();
run(process.execPath, ["scripts/provenance.mjs", "--check"]);
run(process.execPath, [tsc, "-p", "packages/sdk/tsconfig.build.json"]);
const scratch = mkdtempSync(join(tmpdir(), "ocpp-m0-consumer-"));
try {
  const destination = process.env.OCPP_PACK_DIR ?? scratch;
  assert(isAbsolute(destination), "OCPP_PACK_DIR must be absolute");
  const [artifact] = JSON.parse(
    run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", scratch], sdk),
  );
  assert.equal(artifact.name, name);
  assert.equal(artifact.version, version);

  const packed = artifact.files.map(({ path }) => path);
  // Normative sources stay out of the package, whatever the manifests list.
  assert.deepEqual(
    packed.filter((path) => /\.(?:wsdl|xsd|pdf|zip|xml)$/i.test(path)),
    [],
    "Packed file is a normative source",
  );
  const fixed = [
    "LICENSE",
    "README.md",
    "package.json",
    ...provenance.map((path) => "provenance/" + path),
  ];
  const runtimeFiles = [
    ...entryPoints.values(),
    "rpc/session",
    "wire/frames",
    "wire/decode",
    "wire/encode",
    "wire/inspect",
    "model/generated/actions",
    "model/generated/v12",
    "model/generated/v15",
    "model/generated/v16",
    "model/generated/v201",
    "model/generated/v21",
    "json-schema/index",
    "json-schema/compile",
    "json-schema/formats",
    "validation/authorization",
    "validation/codes",
    "validation/divergences",
    "validation/extensions",
    "validation/schemas",
    "validation/generated/v12",
    "validation/generated/v15",
    "validation/generated/v16",
    "validation/generated/v201",
    "validation/generated/v21",
  ];
  const schemaFiles = ["schemas", "derived-schemas"].flatMap((directory) => [
    directory + "/manifest.json",
    directory + "/NOTICE.md",
    ...manifestFiles(directory).map(({ path }) => packedPath(path)),
  ]);
  const expectedFiles = [
    ...fixed,
    ...schemaFiles,
    ...runtimeFiles.flatMap((path) => ["dist/" + path + ".d.ts", "dist/" + path + ".js"]),
  ];
  assert.deepEqual([...packed].sort(), expectedFiles.sort(), "Packed file allowlist changed");
  assert.deepEqual(readFileSync(join(sdk, "LICENSE")), readFileSync(join(root, "LICENSE")));
  const archive = join(scratch, artifact.filename);
  const { messages, pkg } = await publint({
    pack: { tarball: new Uint8Array(readFileSync(archive)).buffer },
  });
  assert.deepEqual(
    messages.map((message) => formatMessage(message, pkg)),
    [],
    "publint diagnostics",
  );
  console.log(run("bun", ["run", "--silent", "package:types", archive]));
  console.log(
    JSON.stringify(
      {
        artifact: artifact.filename,
        compressedBytes: artifact.size,
        unpackedBytes: artifact.unpackedSize,
        integrity: artifact.integrity,
        files: packed,
      },
      null,
      2,
    ),
  );
  verifyConsumer(join(scratch, "node-consumer"), archive, "node");
  for (const version of process.argv.slice(2)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, "Expected an exact Node.js version");
    const node = join(run("mise", ["where", "node@" + version]), "bin", "node");
    assert.equal(run(node, ["--version"]), "v" + version);
    verifyConsumer(join(scratch, "node-" + version + "-consumer"), archive, "node", node);
  }
  verifyConsumer(join(scratch, "bun-consumer"), archive, "bun");
  if (destination !== scratch) {
    mkdirSync(destination, { recursive: true });
    copyFileSync(archive, join(destination, artifact.filename));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
