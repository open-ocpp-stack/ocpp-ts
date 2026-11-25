// Compares the `multipleOf` check of the JSON Schema engine with exact decimal
// arithmetic and Ajv (#137, ADR 0004). Run by hand, after `bun run build`:
//   node scripts/measure-multiple-of.mjs [runs]
// The exact engine is a copy of the built one, with its check replaced by the
// prototype below. Each timing runs in its own process; the table shows medians.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { compileReference } from "../packages/sdk/test/differential/ajv-reference.ts";

const self = fileURLToPath(import.meta.url);
const root = new URL("../", import.meta.url);
const engineDirectory = fileURLToPath(new URL("packages/sdk/dist/json-schema/", root));

const WARM_UP_MS = 400;
const MEASURE_MS = 80;
const ROUNDS = 9;

// The prototype of #137. The source of these three functions goes into the exact engine.

/** Digits and scale of the shortest decimal that reads back as `value`, its JSON text. */
function decimal(value) {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  return [BigInt(integer + fraction), fraction.length - Number(exponent)];
}

/** A `multipleOf` divisor, parsed once when its schema is compiled. */
function parseDivisor(value) {
  const [digits, scale] = decimal(value);
  const mantissa = Number(digits);
  return {
    value,
    digits,
    scale,
    safe: Number.isSafeInteger(value),
    mantissa,
    factor: 10 ** scale,
    // Powers of ten up to 10 ** 22 are exact doubles.
    fast: scale >= 0 && scale <= 22 && Number.isSafeInteger(mantissa),
  };
}

function isExactMultipleOf(value, divisor) {
  if (divisor.safe && Number.isSafeInteger(value)) return value % divisor.value === 0;
  if (divisor.fast) {
    const scaled = Math.round(value * divisor.factor);
    // Up to 15 digits, a decimal and its double identify each other.
    if (Math.abs(scaled) < 1e15) {
      return scaled / divisor.factor === value && scaled % divisor.mantissa === 0;
    }
  }
  const [digits, scale] = decimal(value);
  const common = Math.max(scale, divisor.scale);
  return (
    (digits * 10n ** BigInt(common - scale)) %
      (divisor.digits * 10n ** BigInt(common - divisor.scale)) ===
    0n
  );
}

/** Replaces text that must occur once, so that a change of the engine is not missed. */
function replaceOnce(source, text, replacement) {
  const parts = source.split(text);
  if (parts.length !== 2) throw new Error(`${parts.length - 1} occurrences of ${text}`);
  return parts.join(replacement);
}

function copyExactEngine() {
  const directory = mkdtempSync(join(tmpdir(), "ocpp-ts-measure-multiple-of-"));
  cpSync(engineDirectory, directory, { recursive: true });
  writeFileSync(join(directory, "package.json"), '{ "type": "module" }');
  const file = join(directory, "compile.js");
  let source = readFileSync(file, "utf8");
  const path = 'const schemaPath = at("multipleOf");';
  source = replaceOnce(source, path, path + " const divisor = parseDivisor(multipleOf);");
  source = replaceOnce(
    source,
    "!isMultipleOf(value, multipleOf)",
    "!isExactMultipleOf(value, divisor)",
  );
  writeFileSync(file, [source, decimal, parseDivisor, isExactMultipleOf].join("\n"));
  return directory;
}

const load = async (directory) => {
  const { createSchemaCompiler } = await import(pathToFileURL(join(directory, "index.js")).href);
  return (schema) => createSchemaCompiler({ defaultDraft: "draft-06" }).compile(schema);
};

const tenths = (step) => Array.from({ length: 10001 }, (_, index) => step(index));
/** 0 to 80 A in steps of 0.1 A, on one and three phases. */
const powers = (power) =>
  [1, 3].flatMap((phases) => Array.from({ length: 801 }, (_, index) => power(index, phases)));

const SAMPLES = {
  "Power `A * 230 * phases`, A written `i / 10`": powers((i, phases) => (i / 10) * 230 * phases),
  "The same, A computed as `i * 0.1`": powers((i, phases) => i * 0.1 * 230 * phases),
  "The same, A written `i / 10`, times `(230 * phases)`": powers(
    (i, phases) => (i / 10) * (230 * phases),
  ),
  "`i * 0.1`, i from 0 to 10,000": tenths((i) => i * 0.1),
  "`i / 10`, i from 0 to 10,000": tenths((i) => i / 10),
};

const schedulePayload = {
  connectorId: 1,
  csChargingProfiles: {
    chargingProfileId: 1,
    stackLevel: 0,
    chargingProfilePurpose: "TxProfile",
    chargingProfileKind: "Absolute",
    chargingSchedule: {
      chargingRateUnit: "A",
      minChargingRate: 6.5,
      chargingSchedulePeriod: Array.from({ length: 24 }, (_, index) => ({
        startPeriod: index * 3600,
        limit: Number((6.1 + index).toFixed(1)),
        numberPhases: 3,
      })),
    },
  },
};
const tenth = { type: "number", multipleOf: 0.1 };
/** Schema and valid instances per timing; every instance is accepted by both engines. */
const TIMINGS = {
  "Tenths under 0.1": () => [tenth, tenths((i) => (i % 10 === 0 ? i + 1 : i) / 10)],
  "Integers under 0.1": () => [tenth, tenths((i) => i)],
  "123456789012345.5 and up under 0.1, BigInt in the prototype": () => [
    tenth,
    tenths((i) => 123456789012345.5 + i),
  ],
  "1.6 `SetChargingProfile`, 24 fractional limits": () => [
    JSON.parse(readFileSync(new URL("packages/sdk/schemas/v16/SetChargingProfile.json", root))),
    [schedulePayload],
  ],
};

/** Nanoseconds per instance, median of the rounds. */
async function time(directory, name) {
  const [schema, instances] = TIMINGS[name]();
  const validate = (await load(directory))(schema);
  for (const instance of instances) {
    if (!validate(instance).ok) throw new Error(`Refused: ${JSON.stringify(instance)}`);
  }
  const runFor = (duration) => {
    const start = performance.now();
    let now = start;
    let count = 0;
    while (now - start < duration) {
      // At least 10,000 checks between two clock reads.
      for (let pass = 0; pass < 10000; pass += instances.length) {
        for (const instance of instances) validate(instance);
        count += instances.length;
      }
      now = performance.now();
    }
    return ((now - start) * 1e6) / count;
  };
  runFor(WARM_UP_MS);
  return median(Array.from({ length: ROUNDS }, () => runFor(MEASURE_MS)));
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const line = (cells) => `| ${cells.join(" | ")} |`;
const head = (...cells) => [line(cells), line(cells.map((_, index) => (index ? "---:" : "---")))];

async function report(runs, exactDirectory) {
  const engine = await load(engineDirectory);
  const exact = await load(exactDirectory);
  const ajv = compileReference(tenth, "draft-06");
  const [engineOf, exactOf] = [engine(tenth), exact(tenth)];
  const refused = [
    (value) => !engineOf(value).ok,
    (value) => !exactOf(value).ok,
    (value) => ajv(value).length > 0,
  ];
  const refusals = Object.entries(SAMPLES).map(([name, values]) =>
    line([name, values.length, ...refused.map((test) => values.filter(test).length)]),
  );
  const timings = Object.keys(TIMINGS).map((name) => {
    const samples = [engineDirectory, exactDirectory].map(() => []);
    // Alternate the engines, so that a drift of the machine touches both.
    for (let index = 0; index < runs; index += 1) {
      for (const [at, directory] of [engineDirectory, exactDirectory].entries()) {
        const output = execFileSync(process.execPath, [self, "--time", directory, name]);
        samples[at].push(JSON.parse(output));
      }
    }
    return line([name, ...samples.map((values) => median(values).toFixed(1) + " ns")]);
  });
  const runtime = process.versions.bun === undefined ? "Node " : "Bun ";
  console.log(
    [
      `${runtime}${process.versions.bun ?? process.version}, ${process.platform} ${process.arch}, median of ${runs} processes.`,
      "",
      ...head("Refusals under 0.1", "Values", "Engine", "Exact", "Ajv, `multipleOfPrecision: 10`"),
      ...refusals,
      "",
      ...head("Time per payload", "Engine", "Exact"),
      ...timings,
    ].join("\n"),
  );
}

if (process.argv[2] === "--time") {
  console.log(JSON.stringify(await time(process.argv[3], process.argv[4])));
} else {
  const runs = Number(process.argv[2] ?? 3);
  if (!Number.isInteger(runs) || runs < 1) throw new TypeError("Usage: [runs], a positive integer");
  if (!existsSync(engineDirectory)) throw new Error("Run `bun run build` first");
  const exactDirectory = copyExactEngine();
  try {
    await report(runs, exactDirectory);
  } finally {
    rmSync(exactDirectory, { recursive: true });
  }
}
