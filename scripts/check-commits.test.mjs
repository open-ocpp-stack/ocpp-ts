import { expect, test } from "vite-plus/test";
import { checkCommit } from "./git-fixture.mjs";

test.each([
  "fix: reject malformed frames",
  "feat(rpc)!: change the send result\n\nBREAKING CHANGE: Return a receipt.",
  "docs: explain the release process",
])("accepts a conventional message %j", (message) => {
  const result = checkCommit("check-commits.sh", message);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test.each([
  "Update the SDK",
  "feat(rpc):missing space",
  "fix: ",
  "fix: reject malformed frames\nBody without a blank line.",
])("rejects a malformed message %j", (message) => {
  const result = checkCommit("check-commits.sh", message);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Invalid Conventional Commit");
});

const signOff = "Signed-off-by: Fixture <fixture@example.com>";

test.each([
  ["fix: [skip ci] a frame", "[skip ci]"],
  ["fix: a frame\n\nNot now: [ci skip].", "[ci skip]"],
  [`fix: a frame\n\nAn earlier [no ci] paragraph.\n\nMore.\n\n${signOff}`, "[no ci]"],
  ["fix: a frame [skip actions]", "[skip actions]"],
  [`fix: a frame\n\nRefs #1 [actions skip]\n${signOff}`, "[actions skip]"],
  ["fix: a frame\n\n[SKIP CI]", "[SKIP CI]"],
  ["fix: é\n\nUne trame [Skip Actions]", "[Skip Actions]"],
  ["skip-checks: true", "skip-checks: true"],
  [`fix: a frame\n\n${signOff}\nskip-checks: true`, "skip-checks: true"],
  [`fix: a frame\n\n${signOff}\n\n\nSkip-Checks:true\n`, "Skip-Checks:true"],
  [`fix: a frame\n\nskip-checks: true\n${signOff}`, "skip-checks: true"],
  [`fix: a frame\n\nskip-checks:true\n\n${signOff}`, "skip-checks:true"],
  ["fix: a frame\n\n \tskip-checks:\t true \t\n\nMore.", "skip-checks:\t true"],
  ["fix: a frame\n\nskip-checks: true\r\nMore.", "skip-checks: true"],
])("rejects the workflow-skip instruction of %j", (message, found) => {
  const result = checkCommit("check-commits.sh", message);
  expect(result.stderr).toContain(`(${message.split("\n")[0]}): "${found}"\n`);
  expect(result.stderr).not.toContain("Invalid Conventional Commit");
  expect(result.status).toBe(1);
});

test.each([
  "fix: skip ci",
  "fix: a frame\n\nNo ci, skip actions, ci skip and actions skip.",
  "fix: a frame [skip-ci] [ci] [skip] [skip  ci] [ci-skip]",
  "fix: a frame\n\n[skip\nci]",
  "fix: a frame\n\nskip-checks: false",
  "fix: a frame\n\nskip-checks: true is a trailer, and so is\nthe line of skip-checks: true",
  "fix: a frame\n\nskip-checks: trueish\nno-skip-checks: true\nskip-checks true",
  "fix: a frame\n\nskip-checks:\ntrue",
])("accepts %j, which is no workflow-skip instruction", (message) => {
  const result = checkCommit("check-commits.sh", message);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test("reports a malformed header before a workflow-skip instruction", () => {
  const result = checkCommit("check-commits.sh", "Fix a frame [skip ci]");
  expect(result.stderr).toContain("Invalid Conventional Commit");
  expect(result.stderr).not.toContain("workflow");
  expect(result.status).toBe(1);
});
