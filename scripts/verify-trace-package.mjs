// Packs the trace package, checks what it ships, and runs the trace examples
// from clean Node.js and Bun consumers of the packed packages (T96, T97).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { publint } from "publint";
import { formatMessage } from "publint/utils";

const root = fileURLToPath(new URL("../", import.meta.url));
const directoryOf = (name) => join(root, "packages", name);
const trace = directoryOf("trace");
const require = createRequire(import.meta.url);
const typescript = require.resolve("typescript/package.json");
const tsc = join(dirname(typescript), require(typescript).bin.tsc);
const compilers = {
  typescript7: tsc,
  typescript6: require.resolve("@typescript/typescript6/bin/tsc6"),
  // The oldest that the packages support.
  typescript57: require.resolve("typescript-5.7/bin/tsc"),
};
const manifestOf = (name) =>
  JSON.parse(readFileSync(join(directoryOf(name), "package.json"), "utf8"));
const manifest = manifestOf("trace");

const run = (binary, arguments_, cwd = root, env = process.env) => {
  try {
    return execFileSync(binary, arguments_, {
      cwd,
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    throw new Error(
      `${binary} ${arguments_.join(" ")} failed\n${error.stdout ?? ""}${error.stderr ?? ""}`,
    );
  }
};

const modules = ["index", "format", "message", "observation", "record", "result"];
const expected = [
  "LICENSE",
  "README.md",
  "package.json",
  ...modules.flatMap((path) => [`dist/${path}.d.ts`, `dist/${path}.js`]),
].sort();
const examples = ["trace-csms.ts", "trace-soap.ts"];

// Nothing to install but the SDK, and nothing that needs a token (ADR 0025).
for (const key of ["dependencies", "optionalDependencies", "bundledDependencies"]) {
  assert.equal(manifest[key], undefined, `The trace package must have no ${key}`);
}
assert.deepEqual(manifest.peerDependencies, {
  "@open-ocpp-stack/ocpp-ts": manifestOf("sdk").version,
});

for (const name of ["sdk", "soap", "trace"]) {
  run(process.execPath, [tsc, "-p", `packages/${name}/tsconfig.build.json`]);
}

// Neither the SDK nor the SOAP package knows this one: it can be left out.
for (const name of ["sdk", "soap"]) {
  const { dependencies, peerDependencies } = manifestOf(name);
  assert(!(manifest.name in { ...dependencies, ...peerDependencies }));
  const dist = join(directoryOf(name), "dist");
  for (const path of readdirSync(dist, { recursive: true })) {
    if (!/\.(?:js|d\.ts)$/.test(path)) continue;
    assert(!readFileSync(join(dist, path), "utf8").includes(manifest.name), `${name}/${path}`);
  }
}

const scratch = mkdtempSync(join(tmpdir(), "ocpp-trace-consumer-"));
const destination = process.env.OCPP_PACK_DIR ?? scratch;
assert(isAbsolute(destination), "OCPP_PACK_DIR must be absolute");
try {
  const pack = (name) => {
    const options = ["pack", "--json", "--ignore-scripts", "--pack-destination", scratch];
    return JSON.parse(run("npm", options, directoryOf(name)))[0];
  };
  const artifact = pack("trace");
  const packed = artifact.files.map(({ path }) => path).sort();
  assert.deepEqual(packed, expected, "Packed file allowlist changed");
  assert.deepEqual(readFileSync(join(trace, "LICENSE")), readFileSync(join(root, "LICENSE")));
  for (const path of modules) {
    const source = readFileSync(join(trace, "dist", `${path}.js`), "utf8");
    // Of the SDK, types only: every import left at run time is of this package.
    for (const [, specifier] of source.matchAll(/\b(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      assert.match(specifier, /^\.\/[a-z]+\.js$/, `dist/${path}.js loads ${specifier}`);
    }
  }
  const archive = join(scratch, artifact.filename);
  const { messages, pkg } = await publint({
    pack: { tarball: new Uint8Array(readFileSync(archive)).buffer },
  });
  assert.deepEqual(
    messages.map((message) => formatMessage(message, pkg)),
    [],
    "publint diagnostics",
  );

  const archives = [...["sdk", "soap"].map((name) => join(scratch, pack(name).filename)), archive];
  const consumerOf = (name) => {
    const consumer = join(scratch, name);
    mkdirSync(consumer);
    writeFileSync(
      join(consumer, "package.json"),
      JSON.stringify({ name, private: true, type: "module" }),
    );
    for (const example of examples) {
      copyFileSync(join(root, "examples", example), join(consumer, example));
    }
    return consumer;
  };
  /** What each example wrote: one record per message, each a line of its own. */
  const check = (runtime, arguments_, consumer) => {
    for (const [example, transport, types] of [
      ["trace-csms.ts", "json", "CALL CALLRESULT CALL CALLERROR CALL CALLRESULT"],
      ["trace-soap.ts", "soap", "CALL CALLRESULT CALL CALLERROR"],
    ]) {
      const lines = run(runtime, [...arguments_, example], consumer).split("\n");
      const records = lines.map((line) => JSON.parse(line));
      assert.equal(records.map(({ messageType }) => messageType).join(" "), types, example);
      for (const record of records) {
        assert.equal(record.schemaVersion, "1.1");
        assert.equal(record.transport, transport);
        // The first example asks for no content, the second for all of it.
        assert.equal("raw" in record, transport === "soap");
      }
    }
  };

  const node = consumerOf("trace-node-consumer");
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...archives], node);
  // Node.js 22 strips types without the flag only since 22.18.
  check(process.execPath, ["--experimental-strip-types", "--no-warnings"], node);

  const bun = consumerOf("trace-bun-consumer");
  run("bun", ["add", "--ignore-scripts", ...archives], bun, {
    ...process.env,
    BUN_INSTALL_CACHE_DIR: join(bun, "bun-cache"),
  });
  const nested = join(bun, "node_modules", manifest.name, "node_modules", "@open-ocpp-stack");
  assert(!existsSync(nested), "The trace package must resolve the SDK installed beside it");
  check("bun", [], bun);

  // The declarations of the packed packages, read by each supported compiler.
  for (const path of Object.values(compilers)) {
    for (const [module, moduleResolution] of [
      ["NodeNext", "NodeNext"],
      ["ESNext", "Bundler"],
    ]) {
      const options = {
        "--module": module,
        "--moduleResolution": moduleResolution,
        "--target": "es2024",
        "--lib": "es2024,dom",
      };
      const flags = ["--strict", "--exactOptionalPropertyTypes", "--noEmit"];
      run(process.execPath, [path, ...flags, ...Object.entries(options).flat(), ...examples], node);
    }
  }
  console.log(JSON.stringify({ artifact: artifact.filename, files: packed }, null, 2));
  if (destination !== scratch) {
    mkdirSync(destination, { recursive: true });
    copyFileSync(archive, join(destination, artifact.filename));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
