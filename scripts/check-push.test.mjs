import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { contributor, fixtureRepository } from "./git-fixture.mjs";

const checker = fileURLToPath(new URL("../.github/check-push.sh", import.meta.url));
const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const zeros = "0".repeat(40);
const unsigned = "Missing author sign-off";
const unconventional = "Invalid Conventional Commit";
const byHand = "check the commits by hand";

let repository;
let base;
beforeEach(() => {
  repository = fixtureRepository();
  base = commit("Initial commit");
});
afterEach(() => repository.remove());

const commit = (message) => repository.commit("-m", message);
const signed = (subject) => commit(subject + "\n\nSigned-off-by: " + contributor);
const orphan = (subject) =>
  repository.git(
    "commit-tree",
    "HEAD^{tree}",
    "-m",
    subject,
    "-m",
    "Signed-off-by: " + contributor,
  );

function checkPush(...args) {
  const { cwd, env } = repository;
  return spawnSync("bash", [checker, ...args], { cwd, env, encoding: "utf8" });
}

function expectUnusable(result, message) {
  expect(result.stderr).toContain(message);
  expect(result.stderr).toContain(byHand);
  expect(result.status).toBe(1);
}

test("accepts a push of valid commits", () => {
  signed("feat: a frame");
  const result = checkPush(base, signed("fix: a frame"));
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test("rejects a commit without a sign-off", () => {
  const result = checkPush(base, commit("fix: a frame"));
  expect(result.stderr).toContain(unsigned);
  expect(result.stderr).not.toContain(unconventional);
  expect(result.status).toBe(1);
});

test("rejects a malformed header", () => {
  const result = checkPush(base, signed("Fix a frame"));
  expect(result.stderr).toContain(unconventional);
  expect(result.stderr).not.toContain(unsigned);
  expect(result.status).toBe(1);
});

test("reports a missing sign-off and a malformed header together", () => {
  const result = checkPush(base, commit("Fix a frame"));
  expect(result.stderr).toContain(unsigned);
  expect(result.stderr).toContain(unconventional);
  expect(result.status).toBe(1);
});

test("rejects a commit below the last of the push", () => {
  const bad = commit("Fix a frame");
  const result = checkPush(base, signed("fix: a frame"));
  expect(result.stderr).toContain(`${unsigned} for ${bad}`);
  expect(result.stderr).toContain(`${unconventional} ${bad}`);
  expect(result.status).toBe(1);
});

test("rejects the header of a merge commit", () => {
  const { git } = repository;
  git("checkout", "--quiet", "-b", "topic");
  signed("fix: a frame");
  git("checkout", "--quiet", "-");
  const message = "Merge pull request #1 from x/y\n\nSigned-off-by: " + contributor;
  git("merge", "--quiet", "--no-ff", "--no-gpg-sign", "-m", message, "topic");
  const result = checkPush(base, git("rev-parse", "HEAD"));
  expect(result.stderr).toContain("(Merge pull request #1 from x/y)");
  expect(result.stderr).not.toContain(unsigned);
  expect(result.status).toBe(1);
});

test.each(["", zeros])("rejects a push without a previous commit %j", (before) => {
  expectUnusable(checkPush(before, signed("fix: a frame")), "no previous commit");
});

test.each(["1".repeat(40), "--all"])("rejects a previous commit out of the clone %j", (before) => {
  expectUnusable(checkPush(before, signed("fix: a frame")), `(${before}) is not a commit`);
});

test("rejects a previous commit that the push replaced", () => {
  const before = orphan("fix: a frame");
  expectUnusable(checkPush(before, signed("fix: a frame")), "not an ancestor");
});

test("rejects a push that goes back to an older commit", () => {
  expectUnusable(checkPush(signed("fix: a frame"), base), "not an ancestor");
});

test("rejects a push of no commit", () => {
  const after = signed("fix: a frame");
  expectUnusable(checkPush(after, after), "empty");
  expectUnusable(checkPush("HEAD", after), "empty");
});

test.each(["", zeros, "1".repeat(40), "--all"])("rejects the pushed commit %j", (after) => {
  expectUnusable(checkPush(base, after), `pushed commit (${after}) is not a commit`);
});

test.each([[[]], [["HEAD"]], [["HEAD", "HEAD", "HEAD"]]])("rejects the arguments %j", (args) => {
  const result = checkPush(...args);
  expect(result.stderr).toContain("Usage: ");
  expect(result.status).toBe(1);
});

test("the CI checks the sign-offs and the headers of a pull request", () => {
  const steps = ci.replace(/^ *#.*\n/gm, "").split(/^ {6}- /m);
  expect(steps.filter((step) => /check-(?:dco|commits)\.sh/.test(step))).toEqual([
    `name: Check commit sign-offs and conventional format
        if: github.event_name == 'pull_request'
        env:
          BASE: \${{ github.event.pull_request.base.sha }}
          HEAD: \${{ github.event.pull_request.head.sha }}
        run: |
          bash .github/check-dco.sh "$BASE" "$HEAD"
          bash .github/check-commits.sh "$BASE" "$HEAD"
`,
  ]);
});

// main already holds the commits: a bad message must not hide its tests.
test("the CI checks a push last, whatever the earlier steps of the job said", () => {
  const steps = ci.split(/^ {6}- /m);
  expect(steps.filter((step) => step.includes("check-push.sh"))).toEqual([steps.at(-1)]);
  expect(steps.at(-1)).toContain("if: ${{ !cancelled() && github.event_name == 'push' }}\n");
  expect(steps.at(-1)).toContain("BEFORE: ${{ github.event.before }}\n");
  expect(steps.at(-1)).toContain("AFTER: ${{ github.sha }}\n");
  expect(steps.at(-1)).toContain('run: bash .github/check-push.sh "$BEFORE" "$AFTER"\n');
});
