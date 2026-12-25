// Measures what the declarations of the packed SDK and SOAP package cost the
// compiler of a consumer (#164). Run by hand, after `bun run build`:
//   node scripts/measure-types.mjs [runs]
// Each scenario of scripts/fixtures/type-cost is compiled alone, by TypeScript 7
// and 6, in a clean project that installs the packages from their tarballs. The
// counts of types and instantiations do not depend on the machine: they are what
// to compare between two commits. The memory and the times are medians, with the
// range of the times.
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixtures = join(root, "scripts", "fixtures", "type-cost");
const require = createRequire(import.meta.url);
const typescript = require.resolve("typescript/package.json");
const compilers = [
  // One checker, as TypeScript 6 has: several would each count what they share.
  {
    major: "7",
    path: join(dirname(typescript), require(typescript).bin.tsc),
    options: ["--singleThreaded"],
  },
  { major: "6", path: require.resolve("@typescript/typescript6/bin/tsc6"), options: [] },
];
const scenarios = [
  "empty",
  "import-rpc",
  "model",
  "validation",
  "single-version",
  "multi-version",
  "extensions",
  "websocket",
  "soap",
];

const runs = Number(process.argv[2] ?? 3);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Expected a number of runs of at least 1");
}
const known = readdirSync(fixtures).map((file) => basename(file, ".ts"));
if (known.length !== scenarios.length || !scenarios.every((name) => known.includes(name))) {
  throw new Error(`Expected exactly the scenarios ${scenarios.join(", ")} in ${fixtures}`);
}

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The figure of `label` in what `--extendedDiagnostics` printed. */
function figure(output, label) {
  const found = new RegExp(`^${label}:\\s+([\\d.]+)`, "m").exec(output);
  if (found === null) throw new Error(`The compiler printed no "${label}":\n${output}`);
  return Number(found[1]);
}

const scratch = mkdtempSync(join(tmpdir(), "ocpp-type-cost-"));
try {
  const archives = ["sdk", "soap"].map((name) => {
    const [packed] = JSON.parse(
      execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", scratch], {
        cwd: join(root, "packages", name),
        encoding: "utf8",
      }),
    );
    return join(scratch, packed.filename);
  });
  const consumer = join(scratch, "consumer");
  mkdirSync(consumer);
  writeFileSync(join(consumer, "package.json"), '{ "private": true, "type": "module" }\n');
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...archives], {
    cwd: consumer,
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (const name of scenarios) {
    copyFileSync(join(fixtures, `${name}.ts`), join(consumer, `${name}.ts`));
    writeFileSync(
      join(consumer, `${name}.json`),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          exactOptionalPropertyTypes: true,
          noUncheckedIndexedAccess: true,
          module: "nodenext",
          target: "es2024",
          lib: ["es2024", "dom"],
          types: [],
        },
        files: [`${name}.ts`],
      }),
    );
  }

  const { version } = JSON.parse(
    readFileSync(join(root, "packages", "sdk", "package.json"), "utf8"),
  );
  console.log(
    `SDK ${version}, Node.js ${process.versions.node}, ${process.platform} ${process.arch}, ` +
      `${availableParallelism()} × ${cpus()[0]?.model ?? "unknown CPU"}, ${runs} runs\n`,
  );
  let failed = false;
  for (const { major, path, options } of compilers) {
    const compile = (name) =>
      spawnSync(
        process.execPath,
        [path, "-p", `${name}.json`, "--extendedDiagnostics", ...options],
        {
          cwd: consumer,
          encoding: "utf8",
        },
      );
    const compiler = execFileSync(process.execPath, [path, "--version"], { encoding: "utf8" });
    console.log(`TypeScript ${compiler.replace("Version", "").trim()}\n`);
    console.log("| Scenario | Types | Instantiations | Memory (MB) | Check (s) | Total (s) |");
    console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
    for (const name of scenarios) {
      const outputs = [];
      // The first compilation fills the caches of the file system: not counted.
      for (let index = 0; index <= runs; index += 1) {
        const { status, stdout, stderr } = compile(name);
        if (status !== 0) {
          failed = true;
          console.error(`${name} does not compile with TypeScript ${major}:\n${stdout}${stderr}`);
          break;
        }
        if (index > 0) outputs.push(stdout);
      }
      if (outputs.length === 0) continue;
      const all = (label) => outputs.map((output) => figure(output, label));
      const time = (label) => {
        const values = all(label);
        return `${median(values).toFixed(2)} (${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)})`;
      };
      const count = (label) => {
        const values = new Set(all(label));
        return [...values].map((value) => value.toLocaleString("en-US")).join(" / ");
      };
      const memory = (median(all("Memory used")) / 1024).toFixed(0);
      console.log(
        `| \`${name}\` | ${count("Types")} | ${count("Instantiations")} | ${memory} | ` +
          `${time("Check time")} | ${time("Total time")} |`,
      );
    }
    console.log("");
  }
  if (failed) process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
