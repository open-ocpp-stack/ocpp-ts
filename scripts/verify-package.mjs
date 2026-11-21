import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
import { isAbsolute, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkBoundaries, checkRuntimeDependencies } from "./check-boundaries.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = join(root, "packages", "sdk");
const require = createRequire(import.meta.url);
const tsc = require.resolve("typescript/bin/tsc");
const name = "@open-ocpp-stack/ocpp-ts";
const version = "0.0.1-alpha.0";
const provenance = ["capabilities.json", "NOTICE.md", "sources.json"];
const entryPoints = new Map([
  [".", "index"],
  ["./model", "model/index"],
  ["./rpc", "rpc/index"],
  ["./wire", "wire/index"],
  ["./transports/memory", "transports/memory"],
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

function verifyConsumer(directory, archive, runtime) {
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

  if (runtime === "node") {
    run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", archive], directory);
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
  assert.equal(manifest.engines.node, ">=26.13.1 <27");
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
      files: ["boot-notification.ts"],
    }),
  );
  run(process.execPath, [tsc, "-p", "."], directory);
  const response = JSON.parse(run(runtime, ["compiled/boot-notification.js"], directory));
  assert.equal(response.status, "Accepted");
  assert.equal(response.interval, 60);

  if (runtime === "node") {
    const tree = JSON.parse(run("npm", ["ls", "--all", "--json"], directory));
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
    JSON.stringify({ runtime, response, dependencies: { [name]: manifest.version } }, null, 2),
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
  const fixed = [
    "LICENSE",
    "README.md",
    "package.json",
    ...provenance.map((path) => "provenance/" + path),
  ];
  const runtimeFiles = [...entryPoints.values(), "rpc/session"];
  const expectedFiles = [
    ...fixed,
    ...runtimeFiles.flatMap((path) => ["dist/" + path + ".d.ts", "dist/" + path + ".js"]),
  ];
  assert.deepEqual([...packed].sort(), expectedFiles.sort(), "Packed file allowlist changed");
  assert.deepEqual(readFileSync(join(sdk, "LICENSE")), readFileSync(join(root, "LICENSE")));
  const archive = join(scratch, artifact.filename);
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
  verifyConsumer(join(scratch, "bun-consumer"), archive, "bun");
  if (destination !== scratch) {
    mkdirSync(destination, { recursive: true });
    copyFileSync(archive, join(destination, artifact.filename));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
