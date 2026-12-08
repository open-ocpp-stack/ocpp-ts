// Packs the SDK and `ws` and installs them into a consumer directory per
// runtime (Node offline, both archives; Bun the SDK alone): the interop
// harness runs the SDK as a consumer of its tarball, never from source. The packing follows scripts/verify-package.mjs (packWs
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
 * How each runtime installs the archives (`[sdk, ws]`) into its consumer
 * directory, with the variables `env` adds to the environment, launches a
 * consumer script and reports its version (for environment.json).
 */
const runtimes = {
  node: {
    install: (archives) => ({
      command: "npm",
      args: ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", ...archives],
    }),
    launch: (script) => ({ command: process.execPath, args: [script] }),
    version: () => process.version,
  },
  // As scripts/verify-package.mjs installs the SDK under Bun: the SDK alone,
  // since the Bun programs use Bun's own server and client and must never
  // load `ws`, with a cache in the consumer so the user's stays untouched.
  bun: {
    install: ([sdkArchive], directory) => ({
      command: "bun",
      args: ["add", "--ignore-scripts", sdkArchive],
      env: { BUN_INSTALL_CACHE_DIR: join(directory, "bun-cache") },
    }),
    launch: (script) => ({ command: "bun", args: [script] }),
    version: () => run("bun", ["--version"], root),
  },
};

/** The commands and version of a runtime; throws on an unknown one. */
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

/** The consumer directory of a runtime in the output directory `out`. */
export function consumerDirectory(out, runtime) {
  return join(resolve(out), "consumer-" + runtime);
}

/**
 * Packs the SDK and `ws` once into `<out>/packs` and installs them, as each
 * runtime's entry says, into one new directory per runtime, `<out>/consumer-<runtime>`, which must not
 * exist yet.
 *
 * @returns {{ sdkSha256: string, consumers: Map<string, { directory: string,
 *   runtime: string, launch: (script: string) => { command: string, args: string[] } }> }}
 */
export function prepareConsumers(out, runtimeNames) {
  const commands = runtimeNames.map((runtime) => [runtime, runtimeCommands(runtime)]);
  const packs = join(resolve(out), "packs");
  mkdirSync(packs, { recursive: true });
  const archives = [packSdk(packs), packWs(packs)];
  const consumers = new Map();
  for (const [runtime, { install, launch }] of commands) {
    const directory = consumerDirectory(out, runtime);
    mkdirSync(directory);
    writeFileSync(
      join(directory, "package.json"),
      JSON.stringify({ name: "ocpp-ts-interop-consumer", private: true, type: "module" }) + "\n",
    );
    const installation = install(archives, directory);
    run(installation.command, installation.args, directory, {
      ...process.env,
      ...installation.env,
    });
    consumers.set(runtime, { directory, runtime, launch });
  }
  const sdkSha256 = createHash("sha256").update(readFileSync(archives[0])).digest("hex");
  return { sdkSha256, consumers };
}
