import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { version } from "vite-plus/test/node";
import config from "../vite.config.ts";
import { generated, isGenerated, isSource, scopes } from "./coverage-scope.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { provider, include, exclude, thresholds } = config.test.coverage;
const tracked = execFileSync("git", ["ls-files", "-z", "--", ...scopes], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .slice(0, -1);
const sources = tracked.filter(isSource);
// Vitest matches with picomatch, whose syntax and dotfiles differ from
// matchesGlob. Both read `*` and `**` alike on paths without a leading dot, and
// the patterns have nothing else.
const matches = (path, patterns) => patterns.some((pattern) => matchesGlob(path, pattern));
const metrics = ["branches", "functions", "lines", "statements"];
const globs = Object.entries(thresholds).filter(([key]) => !metrics.includes(key));

test("the patterns stay within what picomatch and matchesGlob read alike", () => {
  const patterns = [...include, ...exclude, ...globs.map(([glob]) => glob)];
  for (const pattern of patterns) expect(pattern).toMatch(/^[a-z/*.-]+$/);
  expect(sources.filter((path) => /(?:^|\/)\./.test(path))).toEqual([]);
});

// Vitest accepts a threshold on no file at all: its percentage is "Unknown".
test("each threshold applies to source files", () => {
  expect(globs.map(([glob]) => glob)).not.toEqual([]);
  const idle = globs.filter(([glob]) => !sources.some((path) => matches(path, [glob])));
  expect(idle).toEqual([]);
});

// Vitest accepts NaN, and reads a negative number as a maximum of uncovered items.
test("each threshold is a percentage for the four metrics", () => {
  for (const limits of [thresholds, ...globs.map(([, limits]) => limits)])
    for (const metric of metrics) {
      expect(limits[metric]).toBeGreaterThan(0);
      expect(limits[metric]).toBeLessThanOrEqual(100);
    }
});

// Another option, such as ignoreClassMethods, can drop code in silence.
test("the coverage has no other option", () => {
  expect(provider).toBe("v8");
  expect(Object.keys(config.test.coverage).sort()).toEqual([
    "exclude",
    "include",
    "provider",
    "reporter",
    "reportsDirectory",
    "thresholds",
  ]);
});

// Both gates ignore these folders: a file added here escapes them, so list only
// what scripts/generate-model.mjs, generate-soap-dialects.mjs and
// generate-soap-model.mjs write.
test("the folders left out of the coverage hold only generated files", () => {
  expect(tracked.filter(isGenerated)).toEqual([
    ...[
      "actions",
      "bindings",
      "feature-profiles",
      "v12-soap",
      "v12",
      "v15-soap",
      "v15",
      "v16-soap",
      "v16",
      "v201",
      "v21",
    ].map((name) => "packages/sdk/src/model/generated/" + name + ".ts"),
    ...["v12", "v15", "v16", "v201", "v21"].map(
      (name) => "packages/sdk/src/validation/generated/" + name + ".ts",
    ),
    ...["v12", "v15", "v16"].map((name) => "packages/soap/src/generated/" + name + ".ts"),
  ]);
});

test("a folder is not left out of the coverage for its name", () => {
  expect(exclude).toEqual(generated.map((folder) => folder + "**"));
});

test("the measured files are the ones patch-coverage.mjs expects", () => {
  expect(sources).not.toEqual([]);
  const measured = tracked.filter((path) => matches(path, include) && !matches(path, exclude));
  expect(measured).toEqual(sources);
});

// patch-coverage.mjs asks git for this folder only, so it cannot show this.
test("a file outside the scope is not a source", () => {
  expect(isSource("packages/sdk/src/index.ts")).toBe(true);
  expect(isSource("packages/soap/src/codec.ts")).toBe(true);
  expect(isSource("packages/trace/src/index.ts")).toBe(true);
  expect(isSource("packages/soap/test/codec.test.ts")).toBe(false);
  expect(isSource("packages/sdk/test/index.ts")).toBe(false);
  expect(isSource("other/packages/sdk/src/index.ts")).toBe(false);
});

// Vitest only warns about another version.
test("the coverage provider has the version of Vitest", () => {
  const installed = createRequire(import.meta.url)("@vitest/coverage-v8/package.json");
  expect(installed.version).toBe(version);
});

// The hints that ast-v8-to-istanbul honours, with the words of Node.js's own.
// An inline source map and a block under import.meta.vitest hide code too.
test("no source file hides code from the coverage", () => {
  const hint =
    /(?:istanbul|[cv]8|node:coverage)\s+(?:ignore|disable|enable)|sourceMappingURL|vitest/i;
  expect(hint.test("/* v8 ignore next */")).toBe(true);
  const hiding = sources.filter((path) => hint.test(readFileSync(root + path, "utf8")));
  expect(hiding).toEqual([]);
});
