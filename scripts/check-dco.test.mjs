import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const checker = fileURLToPath(new URL("../.github/check-dco.sh", import.meta.url));
const contributor = "Fixture <fixture@example.com>";
const dependabot = "dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>";
const dependabotSignOff = "dependabot[bot] <support@github.com>";
// The shape of a Dependabot message, whose "---" line is also the divider
// after which git interpret-trailers stops reading.
const dependabotMessage = [
  "build(deps-dev): Bump typescript from 6.0.3 to 7.0.2",
  "",
  "Bumps [typescript](https://github.com/microsoft/TypeScript) from 6.0.3 to 7.0.2.",
  "",
  "---",
  "updated-dependencies:",
  "- dependency-name: typescript",
  "  dependency-version: 7.0.2",
  "...",
].join("\n");
const signed = (message, signOff) => message + "\n\nSigned-off-by: " + signOff;

function checkCommit(author, message) {
  const cwd = mkdtempSync(join(tmpdir(), "ocpp-dco-test-"));
  const [, name, email] = /^(.*) <(.*)>$/.exec(author);
  function git(...args) {
    return execFileSync("git", ["-c", "user.name=" + name, "-c", "user.email=" + email, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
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
  ["a contributor's own sign-off", contributor, signed("fix: a frame", contributor)],
  [
    "a contributor's sign-off after a divider line",
    contributor,
    signed("fix: a frame\n\n---\nnotes", contributor),
  ],
  ["Dependabot's sign-off", dependabot, signed(dependabotMessage, dependabotSignOff)],
])("accepts %s", (_name, author, message) => {
  const result = checkCommit(author, message);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test.each([
  ["an unsigned contributor commit", contributor, "fix: a frame"],
  ["an unsigned Dependabot commit", dependabot, dependabotMessage],
  [
    "Dependabot's sign-off on another author's commit",
    contributor,
    signed("fix: a frame", dependabotSignOff),
  ],
  ["another sign-off on a Dependabot commit", dependabot, signed(dependabotMessage, contributor)],
  [
    "Dependabot's sign-off on a look-alike author's commit",
    "dependabot[bot] <dependabot@example.com>",
    signed(dependabotMessage, dependabotSignOff),
  ],
])("rejects %s", (_name, author, message) => {
  const result = checkCommit(author, message);
  expect(result.stderr).toContain("Missing author sign-off");
  expect(result.status).toBe(1);
});
