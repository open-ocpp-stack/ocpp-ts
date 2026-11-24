// Fails when less than 90 % of the changed lines of packages/sdk/src are
// covered: node scripts/patch-coverage.mjs <base> [lcov file]
// Exit codes: 0 pass, 1 below 90 %, 2 cannot measure.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { relative, resolve } from "node:path";

const scope = "packages/sdk/src/";
// Named in full, like in vite.config.ts: another folder of that name is measured.
const generated = [scope + "model/generated/", scope + "validation/generated/"];
const isSource = (path) =>
  path.startsWith(scope) &&
  !generated.some((folder) => path.startsWith(folder)) &&
  /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path);

// GIT_DIFF_OPTS would override -U0, and GIT_DIR the current directory.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

/** Runs git, or throws a message followed by the first line of git's own. */
function git(cwd, message, args) {
  const { error, status, stdout, stderr } = spawnSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 2 ** 28,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (status === 0 && !error) return stdout;
  const [reason] = (error?.message ?? stderr).trim().split("\n");
  throw new Error(message + (reason && ": " + reason));
}

/** The hits of each instrumented line of each file of an lcov report. */
function parseLcov(text, root) {
  if (text === "") throw new Error("the lcov report is empty");
  const files = new Map();
  const lines = text.replace(/\n$/, "").split("\n");
  let path, hits, found, hit;
  for (const [index, line] of lines.entries()) {
    const refuse = (reason) => {
      throw new Error("malformed lcov report, line " + (index + 1) + ": " + reason);
    };
    const [, key, value] = /^(TN|SF|FN|FNDA|FNF|FNH|DA|LF|LH|BRDA|BRF|BRH):(.*)$/.exec(line) ?? [];
    if (!key && line !== "end_of_record") refuse("unknown record");
    if (key === "TN" || key === "SF") {
      if (path !== undefined) refuse(key + " inside a file block");
      if (key === "TN") continue;
      path = repositoryPath(root, value);
      hits = new Map();
      found = hit = undefined;
      if (files.has(path)) refuse(path + " is repeated");
      continue;
    }
    if (path === undefined) refuse((key ?? line) + " outside a file block");
    if (key === "DA") {
      const [, number, count] = /^([1-9]\d*),(\d+)$/.exec(value) ?? [];
      if (!number) refuse("DA is not a line number and a hit count");
      if (hits.has(Number(number))) refuse("line " + number + " is repeated");
      hits.set(Number(number), Number(count));
    } else if (key === "LF") found = value;
    else if (key === "LH") hit = value;
    else if (line === "end_of_record") {
      const covered = [...hits.values()].filter((count) => count > 0).length;
      if (found !== String(hits.size)) refuse("LF is not " + hits.size);
      if (hit !== String(covered)) refuse("LH is not " + covered);
      files.set(path, hits);
      path = undefined;
    }
  }
  if (path !== undefined) throw new Error("malformed lcov report: no end_of_record for " + path);
  return files;
}

/** The path from the root of a file that may be named through a symbolic link. */
function repositoryPath(root, name) {
  const path = resolve(root, name);
  try {
    return relative(root, realpathSync(path));
  } catch {
    return relative(root, path);
  }
}

/** The blob of each source file at HEAD. */
function sourceFiles(root) {
  const tree = git(root, "git ls-tree failed", ["ls-tree", "-r", "-z", "HEAD", "--", scope]);
  const entries = tree.split("\0").slice(0, -1);
  const files = entries.map((entry) => {
    const tab = entry.indexOf("\t");
    return [entry.slice(tab + 1), entry.slice(0, tab).split(" ")[2]];
  });
  return new Map(files.filter(([path]) => isSource(path)));
}

/** The changed source files at HEAD, with their blob at the base unless they are new. */
function changedFiles(root, base) {
  const fields = git(root, "git diff failed", [
    "diff",
    "--raw",
    "-z",
    "--no-abbrev",
    "-M",
    base,
    "HEAD",
    "--",
    scope,
  ]).split("\0");
  const changes = new Map();
  for (let index = 0; index < fields.length - 1; index++) {
    const [, , blob, , status] = fields[index].split(" ");
    const from = fields[++index];
    const path = status.startsWith("R") ? fields[++index] : from;
    // What was no source file was not measured before: all of it counts.
    const isNew = status === "A" || !isSource(from);
    if (status !== "D" && isSource(path)) changes.set(path, isNew ? undefined : blob);
  }
  return changes;
}

/**
 * The lines that a blob adds to another one. Comparing blobs, not paths, keeps
 * file names, .gitattributes and textconv out of the diff.
 */
function addedLines(root, before, after) {
  const lines = new Set();
  if (before === after) return lines;
  const diff = git(root, "git diff failed", [
    "diff",
    "-U0",
    "--inter-hunk-context=0",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--text",
    before,
    after,
  ]).split("\n");
  let index = diff.findIndex((line) => line.startsWith("@@ "));
  if (index === -1) throw new Error("git diff failed: no hunk between " + before + " and " + after);
  while (index < diff.length - 1) {
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(diff[index++]);
    if (!hunk) throw new Error("git diff failed: unexpected line " + diff[index - 1]);
    let removed = Number(hunk[1] ?? 1);
    let added = Number(hunk[3] ?? 1);
    for (let line = 0; line < added; line++) lines.add(Number(hunk[2]) + line);
    // The counts of the header, not the look of the lines, end the hunk.
    while (removed > 0 || added > 0 || diff[index]?.startsWith("\\")) {
      const line = diff[index++];
      if (line?.startsWith("-")) removed--;
      else if (line?.startsWith("+")) added--;
      else if (!line?.startsWith("\\")) throw new Error("git diff failed: unexpected line " + line);
    }
  }
  return lines;
}

function measure(args) {
  const [base, report = "coverage/lcov.info"] = args;
  if (!base || !report || args.length > 2)
    throw new Error("usage: node scripts/patch-coverage.mjs <base> [lcov file]");
  const top = git(process.cwd(), "no work tree", ["rev-parse", "--show-toplevel"]);
  const root = realpathSync(top.replace(/\n$/, ""));
  const ask = (message, command) => git(root, message, command).trim();
  if (ask("git rev-parse failed", ["rev-parse", "--is-shallow-repository"]) !== "false")
    throw new Error("the repository is shallow, its history may miss the merge base");
  const commit = (name) =>
    ask(JSON.stringify(name) + " is not a commit", [
      "rev-parse",
      "--verify",
      "--quiet",
      "--end-of-options",
      name + "^{commit}",
    ]);
  const head = commit("HEAD");
  const mergeBase = ask("HEAD and the base have no merge base", ["merge-base", commit(base), head]);
  if (mergeBase === head) throw new Error("the base contains HEAD, nothing to compare");
  // The report describes the work tree, the diff describes HEAD.
  const status = ["status", "--porcelain", "-z", "--untracked-files=all", "--", scope];
  if (git(root, "git status failed", status) !== "")
    throw new Error("uncommitted changes in " + scope);

  let text;
  try {
    text = readFileSync(resolve(root, report), "utf8");
  } catch (error) {
    throw new Error("cannot read the lcov report: " + error.message, { cause: error });
  }
  const coverage = parseLcov(text, root);
  const sources = sourceFiles(root);
  const foreign = [...coverage.keys()].filter((path) => !sources.has(path));
  if (foreign.length)
    throw new Error(
      "the lcov report holds what is not a source file at HEAD: " + foreign.join(", "),
    );
  const missing = [...sources.keys()].filter((path) => !coverage.has(path));
  if (missing.length) throw new Error("the lcov report does not contain " + missing.join(", "));

  for (const [path, hits] of coverage) {
    const content = git(root, "git cat-file failed", ["cat-file", "blob", sources.get(path)]);
    // Lines for JavaScript but not for git: the report would name other lines
    // than the diff.
    if (/\r(?!\n)|[\u2028\u2029]/.test(content))
      throw new Error(
        path + " holds a lone CR, U+2028 or U+2029, which git does not count as a line end",
      );
    const count = content.match(/\n|[^\n]$/g)?.length ?? 0;
    for (const line of hits.keys())
      if (line > count) throw new Error("stale lcov report: " + path + " has no line " + line);
  }

  let total = 0;
  const uncovered = [];
  for (const [path, blob] of changedFiles(root, mergeBase)) {
    const added = blob && addedLines(root, blob, sources.get(path));
    for (const [line, count] of [...coverage.get(path)].sort(([a], [b]) => a - b)) {
      if (added && !added.has(line)) continue;
      total++;
      if (count === 0) uncovered.push(path + ":" + line);
    }
  }
  return { total, uncovered };
}

try {
  const { total, uncovered } = measure(process.argv.slice(2));
  const covered = total - uncovered.length;
  if (total === 0) console.log("No changed instrumentable line in " + scope);
  else {
    // Rounded down: 89.999 % is shown as 89.99 %, not as 90 %.
    const percentage = (Math.floor((covered * 10_000) / total) / 100).toFixed(2);
    console.log(
      covered + "/" + total + " changed lines covered, " + percentage + " % (minimum 90 %)",
    );
    for (const line of uncovered) console.log(line);
  }
  if (covered * 10 < total * 9) process.exitCode = 1;
} catch (error) {
  const reason = error.message.replace(/\p{Cc}/gu, " ");
  console.error("Cannot measure patch coverage: " + reason);
  process.exitCode = 2;
}
