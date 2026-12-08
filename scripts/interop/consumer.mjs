// Packs the SDK and `ws` and installs them, offline, into a consumer
// directory: the interop harness runs the SDK as a consumer of its tarball,
// never from source. The packing follows scripts/verify-package.mjs (packWs
// and the SDK pack), copied rather than imported so the two evolve apart.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sdk = join(root, "packages", "sdk");

/**
 * How each runtime installs the archives and launches a consumer script.
 * Bun (A5) adds an entry here, installing with `bun add --ignore-scripts` as
 * scripts/verify-package.mjs does.
 */
const runtimes = {
  node: {
    install: (archives) => ({
      command: "npm",
      args: ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", ...archives],
    }),
    launch: (script) => ({ command: process.execPath, args: [script] }),
  },
};

/** The install and launch commands of a runtime; throws on an unknown one. */
export function runtimeCommands(runtime) {
  if (!Object.hasOwn(runtimes, runtime)) throw new TypeError("Unknown runtime: " + runtime);
  return runtimes[runtime];
}

function run(command, args, cwd, env = process.env) {
  try {
    return execFileSync(command, args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    throw new Error(
      command + " " + args.join(" ") + " failed\n" + (error.stdout ?? "") + (error.stderr ?? ""),
      { cause: error },
    );
  }
}

function pack(directory, destination) {
  const [packed] = JSON.parse(
    run(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", destination, directory],
      sdk,
    ),
  );
  return join(destination, packed.filename);
}

/** The SDK as built in packages/sdk (run `bun run build` first), packed. */
export function packSdk(destination) {
  return pack(sdk, destination);
}

/** `ws` as the SDK develops against it, packed. */
export function packWs(destination) {
  const manifest = createRequire(join(sdk, "package.json")).resolve("ws/package.json");
  return pack(dirname(manifest), destination);
}

/**
 * Packs the SDK and `ws` into `<out>/packs` and installs both into the new
 * directory `<out>/consumer`, which must not exist yet.
 *
 * @returns {{ directory: string, sdkArchive: string, wsArchive: string,
 *   sdkSha256: string, runtime: string,
 *   launch: (script: string) => { command: string, args: string[] } }}
 */
export function prepareConsumer(out, { runtime = "node" } = {}) {
  const commands = runtimeCommands(runtime);
  const packs = join(resolve(out), "packs");
  const directory = join(resolve(out), "consumer");
  mkdirSync(packs, { recursive: true });
  mkdirSync(directory);
  const sdkArchive = packSdk(packs);
  const wsArchive = packWs(packs);
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ name: "ocpp-ts-interop-consumer", private: true, type: "module" }) + "\n",
  );
  const install = commands.install([sdkArchive, wsArchive]);
  run(install.command, install.args, directory);
  const sdkSha256 = createHash("sha256").update(readFileSync(sdkArchive)).digest("hex");
  return {
    directory,
    sdkArchive,
    wsArchive,
    sdkSha256,
    runtime,
    launch: commands.launch,
  };
}
