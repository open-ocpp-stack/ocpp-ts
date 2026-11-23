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
