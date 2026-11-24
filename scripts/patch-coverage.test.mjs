import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { fixtureRepository } from "./git-fixture.mjs";

// Each test runs about twenty git processes.
vi.setConfig({ testTimeout: 30_000 });

const script = fileURLToPath(new URL("./patch-coverage.mjs", import.meta.url));
const a = "packages/sdk/src/wire/a.ts";
const b = "packages/sdk/src/wire/b.ts";
const generated = "packages/sdk/src/model/generated/v16.ts";
const generatedCatalog = "packages/sdk/src/validation/generated/v16.ts";
const notGenerated = "packages/sdk/src/rpc/generated/hide.ts";
const nothing = "No changed instrumentable line";

const range = (count, hits = 1) =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [index + 1, hits]));

/** Numbered lines, some of them replaced. */
const source = (count, replaced = {}) =>
  Array.from({ length: count }, (_, i) => (replaced[i + 1] ?? "const line" + (i + 1)) + "\n").join(
    "",
  );

/** An lcov report of `{ path: { line: hits } }`, with the records of Vitest's. */
const lcov = (files) =>
  Object.entries(files)
    .map(([path, lines]) =>
      [
        "TN:",
        "SF:" + path,
        "FN:1,run",
        "FNF:1",
        "FNH:1",
        "FNDA:1,run",
        ...Object.entries(lines).map(([line, hits]) => "DA:" + line + "," + hits),
        "LF:" + Object.keys(lines).length,
        "LH:" + Object.values(lines).filter(Boolean).length,
        "BRDA:1,0,0,1",
        "BRF:1",
        "BRH:1",
        "end_of_record\n",
      ].join("\n"),
    )
    .join("");

function write({ cwd }, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    if (content === null) rmSync(join(cwd, path));
    else writeFileSync(join(cwd, path), content);
  }
}

function commit(repository, files) {
  write(repository, files);
  repository.git("add", "--all", "--force");
  return repository.commit("-m", "Change");
}

/** A repository whose base commit holds some files, and HEAD the changed ones. */
function change(before, after) {
  const repository = fixtureRepository();
  onTestFinished(repository.remove);
  const base = commit(repository, before);
  commit(repository, after);
  return { ...repository, base };
}

/** A repository where the line 3 of a file changed. */
const changed = () => change({ [a]: source(10) }, { [a]: source(10, { 3: "changed" }) });

function run({ cwd, env, base }, report, { args = [base], from = ".", extra = {} } = {}) {
  if (report !== undefined) write({ cwd }, { "coverage/lcov.info": report });
  return spawnSync("node", [script, ...args], {
    cwd: join(cwd, from),
    env: { ...env, ...extra },
    encoding: "utf8",
  });
}

function expectMeasure(result, covered, total, uncovered = []) {
  expect(result.stderr).toBe("");
  expect(result.stdout).toContain(covered + "/" + total + " changed lines covered");
  expect(result.stdout.split("\n").filter((line) => /:\d+$/.test(line))).toEqual(uncovered);
  expect(result.status).toBe(covered / total < 0.9 ? 1 : 0);
}

function expectRefused(result, message) {
  expect(result.stderr).toContain(message);
  expect(result.stderr).toMatch(/^Cannot measure patch coverage: [^\n]+\n$/);
  expect(result.stdout).toBe("");
  expect(result.status).toBe(2);
}

test.each([
  [9, 10, 0, "90.00 %"],
  [90, 100, 0, "90.00 %"],
  [89, 100, 1, "89.00 %"],
  [8, 9, 1, "88.88 %"],
  [0, 1, 1, "0.00 %"],
  [90_000, 100_000, 0, "90.00 %"],
  [89_999, 100_000, 1, "89.99 %"],
])("compares %i/%i with the minimum exactly", (covered, total, status, percentage) => {
  const result = run(
    change({ "README.md": "a" }, { [a]: source(total) }),
    lcov({ [a]: { ...range(total, 0), ...range(covered) } }),
  );
  expect(result.stdout).toContain(covered + "/" + total + " changed lines covered, " + percentage);
  expect(result.status).toBe(status);
});

test("counts and lists only the changed lines that the report instruments", () => {
  const repository = change(
    { [a]: source(20), [b]: source(5) },
    { [a]: source(20, { 3: "c", 6: "d", 7: "e\nadded\nadded", 15: "f" }), [b]: source(5) + "new" },
  );
  const report = { [b]: { 1: 0, 6: 0 }, [a]: { 2: 0, 3: 1, 4: 0, 6: 0, 8: 0, 10: 0, 17: 1 } };
  const uncovered = [a + ":6", a + ":8", b + ":6"];
  expectMeasure(run(repository, lcov(report)), 2, 5, uncovered);
});

test.each([
  [
    "generated files",
    { [generated]: "x", [generatedCatalog]: "x" },
    { [generated]: "y", [generatedCatalog]: "y" },
    {},
  ],
  ["files outside the scope", { "scripts/x.mjs": "x" }, { "scripts/x.mjs": "y" }, {}],
  ["a file without instrumentable lines", {}, { [a]: "export type A = 1;" }, { [a]: {} }],
  ["a deleted file", { [b]: source(3) }, { [b]: null }, {}],
  ["deleted lines", { [b]: source(9) }, { [b]: source(5) }, { [b]: range(5, 0) }],
  ["a file made empty", { [b]: source(9) }, { [b]: "" }, { [b]: {} }],
  ["a rename", { [b]: source(9) }, { [b]: null, [a]: source(9) }, { [a]: range(9, 0) }],
])("passes and says so when only %s changed", (_name, before, after, report) => {
  const other = "packages/sdk/src/other.ts";
  const result = run(
    change({ [other]: "x", ...before }, after),
    lcov({ [other]: { 1: 0 }, ...report }),
  );
  expect(result.stderr).toBe("");
  expect(result.stdout).toContain(nothing);
  expect(result.status).toBe(0);
});

test.each([
  ["a rename", b, [a + ":4"]],
  ["another generated folder", notGenerated, [a + ":4"]],
  ["a generated file", generated, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((line) => a + ":" + line)],
  [
    "a file of no source type",
    b + ".txt",
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map((line) => a + ":" + line),
  ],
])("counts the right lines of a file renamed from %s", (_name, from, uncovered) => {
  const repository = change({ [from]: source(9) }, { [from]: null, [a]: source(9, { 4: "new" }) });
  expectMeasure(run(repository, lcov({ [a]: range(9, 0) })), 0, uncovered.length, uncovered);
});

test.each([
  ["has no trailing newline", "one\ntwo", "one\ntwo!", [2]],
  ["gains a trailing newline", "one\ntwo", "one\ntwo\n", [2]],
  ["holds a NUL", "one\ntwo\0\n", "one\ntwo\0!\n", [2]],
  ["looks like a file header", "one\n-- a/x\n", "one\n++ b/" + b + "\n++ /dev/null\n", [2, 3]],
  ["looks like a hunk", "one\n", "one\n@@ -1 +1,9 @@\nx @@ -1 +1,9 @@\n", [2, 3]],
  ["holds CRLF line ends", "one\r\ntwo\r\n", "one\r\ntwo!\r\n", [2]],
])("counts the lines of a source that %s", (_name, before, after, lines) => {
  const repository = change({ [a]: before }, { [a]: after });
  const uncovered = lines.map((line) => a + ":" + line);
  expectMeasure(run(repository, lcov({ [a]: range(lines.at(-1), 0) })), 0, lines.length, uncovered);
});

// JavaScript, and so the report, counts a line there. Git does not.
test.each([
  ["a lone CR", "\r"],
  ["a CR before a CRLF", "\r\r\n"],
  ["a CR at the end", "x\r", ""],
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
])("refuses %s in a source, changed or not", (_name, terminator, rest = "'\n") => {
  const content = "const text = '" + terminator + rest;
  const message = "holds a lone CR, U+2028 or U+2029";
  const added = change({ [b]: "x" }, { [a]: content });
  expectRefused(run(added, lcov({ [a]: { 1: 1 }, [b]: { 1: 1 } })), a + " " + message);
  const untouched = change({ [a]: content, [b]: "x" }, { [b]: "y" });
  expectRefused(run(untouched, lcov({ [a]: { 1: 1 }, [b]: { 1: 1 } })), a + " " + message);
});

test("counts the lines of a source that .gitattributes excludes from diffs", () => {
  const repository = change(
    { [a]: source(5), ".gitattributes": "*.ts -diff\n" },
    { [a]: source(5, { 2: "changed" }) },
  );
  expectMeasure(run(repository, lcov({ [a]: range(5, 0) })), 0, 1, [a + ":2"]);
});

test.each(["with space.ts", 'with "quote".ts', "with\ttab.ts", "with\\backslash.ts", "日本.ts"])(
  "counts the lines of a file named %j",
  (name) => {
    const path = "packages/sdk/src/" + name;
    const repository = change({ [path]: source(3) }, { [path]: source(3, { 2: "changed" }) });
    const result = run(repository, lcov({ [path]: { 2: 0, 3: 0 } }));
    expect(result.stdout).toContain("0/1 changed lines covered");
    expect(result.status).toBe(1);
  },
);

test("refuses on one line a file name that lcov cannot hold", () => {
  const repository = change({ [a]: "x" }, { "packages/sdk/src/x\n::error::y.ts": "x" });
  expectRefused(run(repository, lcov({ [a]: { 1: 1 } })), "x ::error::y.ts");
});

test("ignores the user's git configuration and environment", () => {
  const repository = change(
    { [a]: source(20), [b]: source(9) },
    { [a]: source(20, { 3: "c", 6: "d" }), [b]: null, "packages/sdk/src/c.ts": source(9) },
  );
  for (const [key, value] of Object.entries({
    "diff.noprefix": "true",
    "diff.mnemonicPrefix": "true",
    "diff.external": "false",
    "diff.interHunkContext": "9",
    "diff.relative": "true",
    "diff.renames": "false",
    "color.ui": "always",
    "core.quotePath": "true",
  }))
    repository.git("config", key, value);
  const extra = { GIT_DIFF_OPTS: "-u9", GIT_EXTERNAL_DIFF: "false", GIT_DIR: "/nonexistent" };
  const report = lcov({ [a]: range(20, 0), "packages/sdk/src/c.ts": range(9, 0) });
  expectMeasure(run(repository, report, { extra }), 0, 2, [a + ":3", a + ":6"]);
});

test("measures from a subdirectory, with the report named from the root", () => {
  const repository = changed();
  write(repository, { "other/report.info": lcov({ [a]: { 3: 1 } }) });
  const options = { from: "packages/sdk", args: [repository.base, "other/report.info"] };
  expectMeasure(run(repository, lcov({ [a]: { 3: 0 } }), options), 1, 1);
  expectMeasure(run(repository, lcov({ [a]: { 3: 0 } }), { from: "packages" }), 0, 1, [a + ":3"]);
});

test("compares with the merge base, not with the base", () => {
  const repository = changed();
  repository.git("checkout", "--quiet", "-b", "base", repository.base);
  commit(repository, { [a]: source(10, { 8: "on base" }) });
  repository.git("checkout", "--quiet", "-");
  const report = lcov({ [a]: range(10, 0) });
  expectMeasure(run(repository, report, { args: ["base"] }), 0, 1, [a + ":3"]);
});

// Why CI gives the first parent of the merge it checks out, not the base of the
// event: that one can be older, and the lines of others would count.
test("counts only the lines of the branch when the base is the first parent of the merge", () => {
  const repository = change({ [a]: "", [b]: "" }, { [a]: source(10) });
  const branch = repository.git("rev-parse", "HEAD");
  repository.git("checkout", "--quiet", "-b", "base", repository.base);
  commit(repository, { [b]: source(200) });
  repository.git("merge", "--quiet", "--no-ff", "--no-gpg-sign", "-m", "Merge", branch);
  const report = lcov({ [a]: range(10, 0), [b]: range(200) });
  const uncovered = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((line) => a + ":" + line);
  expectMeasure(run(repository, report, { args: ["HEAD^1"] }), 0, 10, uncovered);
  expectMeasure(run(repository, report), 200, 210, uncovered);
});

test("accepts absolute paths, through a symbolic link too", () => {
  const repository = changed();
  symlinkSync(repository.cwd, join(repository.cwd, ".git/link"));
  for (const root of [repository.cwd, join(repository.cwd, ".git/link")]) {
    expectMeasure(run(repository, lcov({ [join(root, a)]: { 3: 1 } })), 1, 1);
  }
});

const valid = lcov({ [a]: { 3: 1, 4: 0 } });
test.each([
  ["missing", undefined, "cannot read"],
  ["empty", "", "is empty"],
  ["blank", "\n", "malformed"],
  ["without the last end_of_record", valid.replace("end_of_record\n", ""), "no end_of_record"],
  ["cut inside end_of_record", valid.slice(0, -5), "unknown record"],
  ["cut between records", valid.replace("end_of_record", "TN:"), "inside a file block"],
  ["with two files in a block", valid.replace("end_of_record\n", "SF:x\n"), "inside a file block"],
  ["with an unknown record", "XX:1\n" + valid, "unknown record"],
  ["with a line before any file", "DA:1,1\n" + valid, "outside a file block"],
  ["with a stray end_of_record", valid + "end_of_record\n", "outside a file block"],
  ["with a line number that is no integer", valid.replace("DA:3,", "DA:3.5,"), "DA is not"],
  ["with a line number 0", valid.replace("DA:3,", "DA:0,"), "DA is not"],
  ["with hits that are no integer", valid.replace("DA:3,1", "DA:3,yes"), "DA is not"],
  ["with negative hits", valid.replace("DA:3,1", "DA:3,-1"), "DA is not"],
  ["with a repeated line", valid.replace("DA:3,1", "DA:4,1"), "line 4 is repeated"],
  ["with an LF that is no integer", valid.replace("LF:2", "LF:two"), "LF is not 2"],
  ["with an LF above the lines", valid.replace("LF:2", "LF:3"), "LF is not 2"],
  ["with an LF below the lines", valid.replace("LF:2", "LF:1"), "LF is not 2"],
  ["without an LF", valid.replace("LF:2\n", ""), "LF is not 2"],
  ["with an LH that is not the covered lines", valid.replace("LH:1", "LH:2"), "LH is not 1"],
  ["with a repeated file", valid + valid, a + " is repeated"],
  [
    "with a file repeated under another spelling",
    valid + valid.replace("SF:", "SF:./"),
    "repeated",
  ],
])("refuses a report %s", (_name, report, message) => {
  expectRefused(run(changed(), report), message);
});

test("refuses a report path that is a directory", () => {
  const repository = changed();
  expectRefused(run(repository, valid, { args: [repository.base, "coverage"] }), "cannot read");
});

test.each(["ts", "mts", "cts", "tsx", "js", "mjs", "cjs", "jsx"])(
  "refuses a report without an unchanged .%s source file",
  (extension) => {
    const path = "packages/sdk/src/x." + extension;
    const repository = change({ [a]: source(5), [path]: "x" }, { [a]: source(4) });
    expectRefused(run(repository, lcov({ [a]: range(4) })), path);
  },
);

test.each([
  notGenerated,
  "packages/sdk/src/generated/hide.ts",
  "packages/sdk/src/model/generated.ts",
  "packages/sdk/src/model/v16/generated/hide.ts",
])("refuses a report without %s, which no generator writes", (path) => {
  const repository = change({ [a]: source(5) }, { [a]: source(4), [path]: source(9) });
  expectRefused(run(repository, lcov({ [a]: range(4) })), "does not contain " + path);
  expectMeasure(run(repository, lcov({ [a]: range(4), [path]: range(9) })), 9, 9);
});

test("measures a file renamed into a generated folder that no generator writes", () => {
  const repository = change(
    { [a]: source(9), [b]: "x" },
    { [a]: null, [notGenerated]: source(9, { 4: "new" }) },
  );
  const other = { [b]: { 1: 1 } };
  expectRefused(run(repository, lcov(other)), "does not contain " + notGenerated);
  const report = lcov({ ...other, [notGenerated]: range(9, 0) });
  expectMeasure(run(repository, report), 0, 1, [notGenerated + ":4"]);
});

test("names every missing source file", () => {
  const repository = change({ "packages/sdk/src/c.ts": "x" }, { [a]: "x", [b]: "x" });
  const message = "does not contain " + a + ", " + b;
  expectRefused(run(repository, lcov({ "packages/sdk/src/c.ts": { 1: 1 } })), message);
  expectRefused(run(repository, lcov({ "other.ts": { 1: 1 } })), "other.ts");
});

test.each([
  ["a generated file", generated],
  ["a vendored file", "packages/sdk/schemas/v16/x.json"],
  ["a script", "scripts/x.mjs"],
  ["a file of no source type", "packages/sdk/src/x.json"],
  ["a file that does not exist", "packages/sdk/src/removed.ts"],
  ["a file outside the repository", "/outside/" + a],
  ["a file above the repository", "../" + a],
])("refuses a report with %s", (_name, path) => {
  const repository = change(
    { [a]: "x", [generated]: "x", "scripts/x.mjs": "x", "packages/sdk/src/x.json": "1" },
    { [a]: "y" },
  );
  expectRefused(run(repository, lcov({ [a]: { 1: 1 }, [path]: { 1: 1 } })), "not a source file");
});

test.each([
  ["a trailing newline", "one\ntwo\n", 2],
  ["no trailing newline", "one\ntwo", 2],
  ["no line", "", 0],
])("refuses a line after the end of a file with %s", (_name, content, count) => {
  const repository = change({ [a]: "one\n", [b]: content }, { [a]: "two\n" });
  const report = (lines) => lcov({ [a]: { 1: 1 }, [b]: range(lines) });
  expectMeasure(run(repository, report(count)), 1, 1);
  expectRefused(run(repository, report(count + 1)), b + " has no line " + (count + 1));
});

test.each([
  ["no base", [], "usage"],
  ["an empty base", [""], "usage"],
  ["too many arguments", ["HEAD~1", "coverage/lcov.info", "x"], "usage"],
  ["an unknown base", ["unknown"], "is not a commit"],
  ["the all-zero SHA", ["0".repeat(40)], "is not a commit"],
  ["a base that is a tree", ["HEAD^{tree}"], "is not a commit"],
  ["a base that is an option", ["--output=written"], "is not a commit"],
  ["HEAD as the base", ["HEAD"], "nothing to compare"],
])("refuses %s", (_name, args, message) => {
  const repository = changed();
  const files = readdirSync(repository.cwd);
  expectRefused(run(repository, valid, { args }), message);
  expect(readdirSync(repository.cwd)).toEqual([...files, "coverage"].sort());
});

test("refuses a base that contains HEAD", () => {
  const repository = changed();
  const head = repository.git("rev-parse", "HEAD");
  repository.git("checkout", "--quiet", repository.base);
  expectRefused(run(repository, valid, { args: [head] }), "nothing to compare");
});

test("refuses unrelated histories", () => {
  const repository = changed();
  repository.git("checkout", "--quiet", "--orphan", "unrelated");
  // Another content than the base's, or it could be the same commit.
  commit(repository, { [a]: source(11) });
  expectRefused(run(repository, valid), "no merge base");
});

test("refuses a repository without a commit", () => {
  const repository = fixtureRepository();
  onTestFinished(repository.remove);
  expectRefused(run(repository, valid, { args: ["main"] }), "HEAD");
});

test("refuses a shallow repository", () => {
  const repository = changed();
  write(repository, { [a]: source(10, { 4: "again" }) });
  repository.git("commit", "--all", "--no-gpg-sign", "-m", "Again");
  const clone = join(repository.cwd, "clone");
  repository.git("clone", "--quiet", "--depth", "2", "file://" + repository.cwd, clone);
  expectRefused(run({ ...repository, cwd: clone }, valid, { args: ["HEAD~1"] }), "shallow");
});

test("refuses a directory outside a git repository", () => {
  const repository = changed();
  rmSync(join(repository.cwd, ".git"), { recursive: true });
  expectRefused(run(repository, valid), "not a git repository");
});

test("refuses a failing git diff", () => {
  const repository = changed();
  const blob = repository.git("rev-parse", repository.base + ":" + a);
  rmSync(join(repository.cwd, ".git/objects", blob.slice(0, 2), blob.slice(2)));
  expectRefused(run(repository, valid), "git diff failed");
});

test.each([
  ["an unstaged change", { [a]: source(11) }, []],
  ["a staged change", { [a]: source(11) }, ["add", "--all"]],
  ["a deletion", { [a]: null }, []],
  ["an untracked file", { [b]: "x" }, []],
  ["an untracked generated file", { [generated]: "x" }, []],
  [
    "an untracked file that git is configured to hide",
    { [b]: "x" },
    ["config", "status.showUntrackedFiles", "no"],
  ],
])("refuses %s in the scope", (_name, files, command) => {
  const repository = changed();
  write(repository, files);
  if (command.length) repository.git(...command);
  expectRefused(run(repository, valid), "uncommitted changes");
});

test("accepts uncommitted changes outside the scope", () => {
  const repository = change({ [a]: "x", "README.md": "x" }, { [a]: "y" });
  write(repository, { "README.md": "y", "packages/sdk/test/x.ts": "x" });
  expectMeasure(run(repository, lcov({ [a]: { 1: 1 } })), 1, 1);
});
