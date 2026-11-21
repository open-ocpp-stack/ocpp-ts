import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const checker = fileURLToPath(new URL("../.github/check-commits.sh", import.meta.url));

function checkMessage(message) {
  const cwd = mkdtempSync(join(tmpdir(), "ocpp-commit-test-"));
  function git(...args) {
    return execFileSync(
      "git",
      ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args],
      {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
  }

  try {
    git("init", "--quiet");
    git("commit", "--allow-empty", "--no-gpg-sign", "-m", "Initial commit");
    const base = git("rev-parse", "HEAD");
    git("commit", "--allow-empty", "--no-gpg-sign", "--cleanup=verbatim", "-m", message);
    return spawnSync("bash", [checker, base, "HEAD"], { cwd, encoding: "utf8" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test.each([
  "fix: reject malformed frames",
  "feat(rpc)!: change the send result\n\nBREAKING CHANGE: Return a receipt.",
  "docs: explain the release process",
])("accepts a conventional message %j", (message) => {
  const result = checkMessage(message);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test.each([
  "Update the SDK",
  "feat(rpc):missing space",
  "fix: ",
  "fix: reject malformed frames\nBody without a blank line.",
])("rejects a malformed message %j", (message) => {
  const result = checkMessage(message);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Invalid Conventional Commit");
});
