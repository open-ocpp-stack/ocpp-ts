// Compares the in-house JSON Schema engine with Ajv standalone code on the
// vendored OCPP schemas (#74, ADR 0004). Run by hand, after `bun run build`:
//   node scripts/benchmark-json-schema.mjs [runs]
// Each validator runs in its own processes; the table shows medians.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import {
  declaredDraft,
  loadStandalone,
  standaloneCode,
} from "../packages/sdk/test/differential/ajv-reference.ts";
import { mutations, validInstance } from "../packages/sdk/test/differential/instances.ts";

const self = fileURLToPath(import.meta.url);
const root = new URL("../", import.meta.url);
const engineDirectory = new URL("packages/sdk/dist/json-schema/", root);
const readText = (path) => readFileSync(new URL(path, root), "utf8");
const readSchemas = () =>
  JSON.parse(readText("packages/sdk/schemas/manifest.json")).files.map(({ path }) =>
    JSON.parse(readText(path)),
  );

/** Invalid instances kept per schema, spread over its mutations. */
const INVALID_PER_SCHEMA = 20;
const WARM_UP_MS = 500;
const MEASURE_MS = 1000;

const VALIDATORS = {
  engine: "In-house engine",
  "ajv-all": "Ajv standalone, `allErrors: true`",
  "ajv-first": "Ajv standalone, `allErrors: false`",
};

/** Bytes of the sources, raw and gzipped. */
function size(sources) {
  const text = sources.join("");
  return [Buffer.byteLength(text), gzipSync(text).length];
}

function elapsed(action) {
  const start = performance.now();
  const result = action();
  return [performance.now() - start, result];
}

function heapUsed() {
  globalThis.gc();
  return process.memoryUsage().heapUsed;
}

function throughput(pairs) {
  const round = () => {
    for (const [validate, instance] of pairs) validate(instance);
  };
  const runFor = (duration) => {
    let count = 0;
    const start = performance.now();
    let now = start;
    while (now - start < duration) {
      round();
      count += pairs.length;
      now = performance.now();
    }
    return (count / (now - start)) * 1000;
  };
  runFor(WARM_UP_MS);
  return runFor(MEASURE_MS);
}

/** Runs this script in a new process and parses the JSON it prints. */
const run = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, ["--expose-gc", self, ...args], { maxBuffer: 64 * 2 ** 20 }),
  );

function generate(name) {
  const allErrors = name === "ajv-all";
  const schemas = readSchemas();
  const [duration, codes] = elapsed(() =>
    schemas.map((schema) => standaloneCode(schema, declaredDraft(schema), { allErrors })),
  );
  return { generate: duration, codes };
}

async function measure(name) {
  const { createSchemaCompiler } = await import(new URL("index.js", engineDirectory).href);
  const schemas = readSchemas();

  // Chosen with the engine whatever the validator, so that all run the same payloads.
  const selector = createSchemaCompiler();
  const payloads = { minimal: [], maximal: [], invalid: [] };
  for (const [index, schema] of schemas.entries()) {
    const validate = selector.compile(schema);
    payloads.minimal.push([index, validInstance(schema, "minimal")]);
    payloads.maximal.push([index, validInstance(schema, "maximal")]);
    const invalid = [...mutations(schema)].filter((instance) => !validate(instance).ok);
    const step = Math.max(1, Math.floor(invalid.length / INVALID_PER_SCHEMA));
    for (let at = 0; at < invalid.length && at / step < INVALID_PER_SCHEMA; at += step) {
      payloads.invalid.push([index, invalid[at]]);
    }
  }

  const result = {};
  let load;
  if (name === "engine") {
    // New schema objects, so that nothing is shared with the selector.
    const own = readSchemas();
    load = () => {
      const compiler = createSchemaCompiler();
      return own.map((schema) => compiler.compile(schema));
    };
  } else {
    // Generated in a process of its own, as at build time: Ajv's compiler must
    // not weigh on the heap measured here.
    const { generate, codes } = run("--generate", name);
    result.generate = generate;
    [result.code, result.codeGzip] = size(codes);
    load = () => codes.map(loadStandalone);
  }

  const before = heapUsed();
  const [compile, validators] = elapsed(load);
  result.compile = compile;
  for (const [index, instance] of payloads.maximal) validators[index](instance);
  result.heap = heapUsed() - before;

  for (const [set, entries] of Object.entries(payloads)) {
    result[set] = throughput(entries.map(([index, instance]) => [validators[index], instance]));
  }
  return { ...result, counts: Object.values(payloads).map(({ length }) => length) };
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

function report(runs) {
  const results = Object.keys(VALIDATORS).map((name) => {
    const samples = Array.from({ length: runs }, () => run("--measure", name));
    const pick = (key) =>
      key in samples[0] ? median(samples.map((sample) => sample[key])) : undefined;
    return { name, pick, counts: samples[0].counts };
  });
  const require = createRequire(import.meta.url);
  const engineSize = size(
    readdirSync(engineDirectory)
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(new URL(file, engineDirectory), "utf8")),
  );
  const schemaSize = size(readSchemas().map((schema) => JSON.stringify(schema)));

  const ms = (value) => (value === undefined ? "none" : value.toFixed(1) + " ms");
  const mib = (value) => (value / 2 ** 20).toFixed(2) + " MiB";
  const kib = ([raw, gzip]) =>
    `${(raw / 1024).toFixed(0)} KiB (${(gzip / 1024).toFixed(0)} KiB gzip)`;
  const rate = (value) => Math.round(value / 1000).toLocaleString("en-US") + " k/s";
  const rows = [
    ["Code generation, build time", ({ pick }) => ms(pick("generate"))],
    ["Compile or load, run time", ({ pick }) => ms(pick("compile"))],
    ["Retained heap after one use, inputs excluded", ({ pick }) => mib(pick("heap"))],
    ["Minimal valid payloads", ({ pick }) => rate(pick("minimal"))],
    ["Maximal valid payloads", ({ pick }) => rate(pick("maximal"))],
    ["Invalid payloads", ({ pick }) => rate(pick("invalid"))],
    [
      "Validator code",
      ({ name, pick }) => kib(name === "engine" ? engineSize : [pick("code"), pick("codeGzip")]),
    ],
  ];
  const line = (cells) => `| ${cells.join(" | ")} |`;
  const [minimal, maximal, invalid] = results[0].counts;
  console.log(
    [
      `Node ${process.version}, ${process.platform} ${process.arch}, Ajv ${require("ajv/package.json").version}, median of ${runs} runs.`,
      `${minimal} minimal, ${maximal} maximal and ${invalid} invalid payloads over ${minimal} schemas.`,
      `The engine also reads the schemas: ${kib(schemaSize)} as compact JSON.`,
      "",
      line(["Measure", ...results.map(({ name }) => VALIDATORS[name])]),
      line(["---", ...results.map(() => "---:")]),
      ...rows.map(([label, cell]) => line([label, ...results.map(cell)])),
    ].join("\n"),
  );
}

if (process.argv[2] === "--generate") {
  console.log(JSON.stringify(generate(process.argv[3])));
} else if (process.argv[2] === "--measure") {
  console.log(JSON.stringify(await measure(process.argv[3])));
} else {
  const runs = Number(process.argv[2] ?? 5);
  if (!Number.isInteger(runs) || runs < 1) throw new TypeError("Usage: [runs], a positive integer");
  if (!existsSync(engineDirectory)) throw new Error("Run `bun run build` first");
  report(runs);
}
