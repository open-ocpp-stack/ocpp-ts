// Measures what the compatibility rules of one message cost at the budget of
// rules times payload values (#197). Run by hand, after `bun run build`:
//   node scripts/measure-compatibility.mjs [runs]
// It runs the built review of an offer, with the worst kinds of rules: renames
// that walk each value they would move for signed data, and generic paths that
// reach every value and match nothing. Each timing runs in its own process; the
// table shows medians.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const built = new URL("../packages/sdk/dist/rpc/compatibility.js", import.meta.url);

const WARM_UP_MS = 500;
const ROUNDS = 21;

const ACTION = "DataTransfer";
/** The rules of an offer hold 256 at most, in profiles of 64 at most. */
const MAX_RULES = 256;
const MAX_VALUES = 50_000;

/**
 * Rules for `data` of a DataTransfer request, and a payload of at most `values`
 * values that strict validation would refuse at `/data`.
 */
const KINDS = {
  "Renames, each rejected after walking the values it would move": {
    rule: (index) => ({
      id: `r${index}`,
      action: ACTION,
      direction: "incoming-request",
      reason: "measure",
      behavior: "rename-property",
      path: "/data",
      to: "x",
    }),
    // Three values, and four for each item: the item and its three properties. `x`
    // is there already, so each rename walks all of `data`, then is rejected.
    payload: (values) => ({
      vendorId: "v",
      x: 1,
      data: Array.from({ length: Math.floor((values - 3) / 4) }, (_, index) => ({
        a: index,
        b: "s",
        c: true,
      })),
    }),
  },
  "Generic paths, reaching every value and matching nothing": {
    rule: (index) => ({
      id: `r${index}`,
      action: ACTION,
      direction: "incoming-request",
      reason: "measure",
      behavior: "remove-null-optional-property",
      path: `/data/*/*/n${index}`,
    }),
    // Two values, and those of `data`: lists of 9 empty objects, 10 values each.
    payload: (values) => ({
      vendorId: "v",
      data: Array.from({ length: Math.floor((values - 2) / 10) }, () =>
        Array.from({ length: 9 }, () => ({})),
      ),
    }),
  },
};

const countValues = (value) =>
  typeof value === "object" && value !== null
    ? Object.values(value).reduce((sum, child) => sum + 1 + countValues(child), 0)
    : 0;

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

/** The offer's review of one message with `rules` rules of `kind`, at the budget. */
async function reviewOf(kind, rules) {
  const { MAX_RULE_VALUES, createCompatibility } = await import(built.href);
  const { rule, payload: payloadOf } = KINDS[kind];
  const all = Array.from({ length: rules }, (_, index) => rule(index));
  const profiles = Array.from({ length: Math.ceil(rules / 64) }, (_, index) => ({
    id: `p${index}`,
    appliesTo: { versions: ["2.0.1"] },
    rules: all.slice(index * 64, (index + 1) * 64),
  }));
  const compatibility = createCompatibility({ mode: "apply", profiles }, "2.0.1");
  const payload = payloadOf(Math.min(MAX_VALUES, Math.floor(MAX_RULE_VALUES / rules)));
  const values = countValues(payload);
  const failure = {
    version: "2.0.1",
    action: ACTION,
    direction: "request",
    diagnostics: [{ instancePath: "/data", keyword: "type", message: "must be string" }],
  };
  const message = {
    action: ACTION,
    direction: "incoming-request",
    payload,
    failure,
    propertyOf: () => undefined,
  };
  const review = () => compatibility.review(message, () => false);
  const { report } = review();
  if (report.rules.length !== rules)
    throw new Error(`${kind}: ${report.verdict}, not every rule ran`);
  return { review, values, pairs: rules * values };
}

/** Milliseconds per message, median of the rounds. */
async function time(kind, rules) {
  const { review } = await reviewOf(kind, rules);
  const start = performance.now();
  while (performance.now() - start < WARM_UP_MS) review();
  return median(
    Array.from({ length: ROUNDS }, () => {
      const begin = performance.now();
      review();
      return performance.now() - begin;
    }),
  );
}

const line = (cells) => `| ${cells.join(" | ")} |`;
const head = (...cells) => [line(cells), line(cells.map((_, index) => (index ? "---:" : "---")))];
const thousands = (value) => value.toLocaleString("en-US");

async function report(runs) {
  const { MAX_RULE_VALUES } = await import(built.href);
  const rows = [];
  for (const kind of Object.keys(KINDS)) {
    // As many rules as the offer may hold, as many as the largest payload allows,
    // and one: what a review of the largest payload costs whatever its rules.
    for (const rules of new Set([MAX_RULES, Math.floor(MAX_RULE_VALUES / MAX_VALUES), 1])) {
      const { values, pairs } = await reviewOf(kind, rules);
      const samples = Array.from({ length: runs }, () =>
        JSON.parse(execFileSync(process.execPath, [self, "--time", kind, String(rules)])),
      );
      rows.push(
        line([
          kind,
          rules,
          thousands(values),
          thousands(pairs),
          median(samples).toFixed(1) + " ms",
        ]),
      );
    }
  }
  const runtime = process.versions.bun === undefined ? "Node " : "Bun ";
  console.log(
    [
      `${runtime}${process.versions.bun ?? process.version}, ${process.platform} ${process.arch}, budget ${thousands(MAX_RULE_VALUES)} rule-value pairs, median of ${runs} processes.`,
      "",
      ...head("Rules of one message", "Rules", "Values", "Pairs", "Time per message"),
      ...rows,
    ].join("\n"),
  );
}

if (process.argv[2] === "--time") {
  console.log(JSON.stringify(await time(process.argv[3], Number(process.argv[4]))));
} else {
  const runs = Number(process.argv[2] ?? 5);
  if (!Number.isInteger(runs) || runs < 1) throw new TypeError("Usage: [runs], a positive integer");
  if (!existsSync(built)) throw new Error("Run `bun run build` first");
  await report(runs);
}
