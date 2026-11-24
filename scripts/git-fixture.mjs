import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const contributor = "Fixture <fixture@example.com>";

// Run by a git hook or with an author override, the tests would otherwise
// inherit a repository and an identity that are not the fixture's.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

/** A new repository in a temporary directory, to be removed by the caller. */
export function fixtureRepository() {
  const cwd = mkdtempSync(join(tmpdir(), "ocpp-git-test-"));
  function git(...args) {
    return execFileSync(
      "git",
      ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args],
      { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  }
  function commit(...args) {
    git("commit", "--allow-empty", "--no-gpg-sign", ...args);
    return git("rev-parse", "HEAD");
  }
  git("init", "--quiet");
  return { cwd, env, git, commit, remove: () => rmSync(cwd, { recursive: true, force: true }) };
}

/** Runs a `.github` range check over one commit in a new repository. */
export function checkCommit(script, message, author = contributor) {
  const checker = fileURLToPath(new URL("../.github/" + script, import.meta.url));
  const { cwd, commit, remove } = fixtureRepository();
  try {
    const base = commit("--author", author, "-m", "Initial commit");
    commit("--author", author, "--cleanup=verbatim", "-m", message);
    return spawnSync("bash", [checker, base, "HEAD"], { cwd, env, encoding: "utf8" });
  } finally {
    remove();
  }
}
