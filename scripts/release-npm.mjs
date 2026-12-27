// Describes the verified tarball of a package, the SDK or the SOAP one, and sends nothing to npm by default. Once
// the owner has opened npm to releases, a tag stages that tarball under `next`,
// or checks that a version already on npm is that tarball (#338). Writes the
// release evidence in every case.
//
// Staged publishing puts nothing live: a maintainer approves the staged version
// with 2FA on npm (`npm stage approve`), which is the protection of a release
// while the maintainers can bypass the ruleset of main and no environment reviewer is documented
// (docs/merge-policy.md).
//
// A version already on npm is the bootstrap one, published by hand before a
// trusted publisher can be configured (CONTRIBUTING.md), from the tarball a
// manual run of the workflow built and verified on main: its tag then
// stages nothing, and passes only when the tarball built from the tagged commit
// is byte for byte the one npm serves.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGES } from "./check-release-tag.mjs";

/** The package a tarball of `version` holds, by the name `npm pack` gives its file. */
export function packageOf(tarball, version) {
  const file = basename(tarball);
  const expected = Object.values(PACKAGES).map((name) => [
    name,
    `${name.slice(1).replace("/", "-")}-${version}.tgz`,
  ]);
  const found = expected.find(([, candidate]) => candidate === file);
  if (!found) {
    throw new Error(
      `Expected the tarball ${expected.map(([, name]) => name).join(" or ")}, got ${file}`,
    );
  }
  return found[0];
}

/** The digests of a tarball, `integrity` as npm writes `dist.integrity`. */
export function digests(bytes) {
  return {
    integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  };
}

/**
 * Reads what `npm view <name>@<version> dist.integrity --json` answered:
 * the integrity of a published version, `null` when npm has no such version or
 * package, or a thrown error for any other answer, so that a registry outage is
 * never taken for an absent version.
 */
export function publishedIntegrity({ status, stdout, stderr }) {
  if (status === 0) {
    const text = stdout.trim();
    if (text === "") return null;
    const value = JSON.parse(text);
    if (typeof value !== "string" || !value.startsWith("sha512-")) {
      throw new Error(`Unexpected integrity from npm: ${text}`);
    }
    return value;
  }
  if (/\bE404\b/.test(stdout + stderr)) return null;
  throw new Error(`npm view failed (${status}): ${stderr.trim() || stdout.trim()}`);
}

/**
 * Whether a run may call npm: for a tag push only, and only once the repository
 * variable `NPM_RELEASES` is `enabled`. A tag is a GitHub prerelease otherwise.
 * @param {{ EVENT?: string, NPM_RELEASES?: string }} env
 */
export function npmEnabled({ EVENT, NPM_RELEASES }) {
  return EVENT === "push" && NPM_RELEASES === "enabled";
}

/**
 * Describes the tarball and, with `useNpm`, stages it, or checks the version npm already has.
 * @param {object} release
 * @param {string} release.tarball the path of the tarball package:verify checked
 * @param {string} release.version the version of the tag
 * @param {(args: string[]) => { status: number | null, stdout: string, stderr: string }} release.npm
 * @param {boolean} [release.useNpm] without it, no npm command is called
 * @returns {{ name: string, outcome: "built" | "staged" | "already-published", digests: object, output?: string }}
 */
export function release({ tarball, version, npm, useNpm = false }) {
  const name = packageOf(tarball, version);
  const built = digests(readFileSync(tarball));
  if (!useNpm) return { name, outcome: "built", digests: built };
  const published = publishedIntegrity(
    npm(["view", `${name}@${version}`, "dist.integrity", "--json"]),
  );
  if (published !== null) {
    if (published !== built.integrity) {
      throw new Error(
        `${name}@${version} is on npm with ${published}, and the tagged commit builds ${built.integrity}`,
      );
    }
    return { name, outcome: "already-published", digests: built };
  }
  const staged = npm(["stage", "publish", tarball, "--tag", "next", "--access", "public"]);
  if (staged.status !== 0) {
    throw new Error(`npm stage publish failed (${staged.status}): ${staged.stderr.trim()}`);
  }
  const output = (staged.stdout + staged.stderr).trim();
  return { name, outcome: "staged", digests: built, output };
}

/** The files of a tarball, as `tar` lists them. */
function listFiles(tarball) {
  const listed = spawnSync("tar", ["-tzf", tarball], { encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`tar failed: ${listed.stderr}`);
  return listed.stdout.split("\n").filter(Boolean).sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [tarball, version, evidencePath, ...rest] = process.argv.slice(2);
  if (!tarball || !version || !evidencePath || rest.length > 0) {
    console.error("Usage: release-npm.mjs <tarball> <version> <evidence.json>");
    process.exit(2);
  }
  const npm = (args) => {
    const { status, stdout, stderr } = spawnSync("npm", args, { encoding: "utf8" });
    return { status, stdout, stderr };
  };
  try {
    const result = release({ tarball, version, npm, useNpm: npmEnabled(process.env) });
    const { GITHUB_SHA, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
    const evidence = {
      package: result.name,
      version,
      distTag: "next",
      outcome: result.outcome,
      commit: GITHUB_SHA ?? null,
      run: GITHUB_RUN_ID
        ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
        : null,
      tarball: basename(tarball),
      ...result.digests,
      files: listFiles(tarball),
      npmOutput: result.output ?? null,
    };
    writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + "\n");
    const summary = [
      `## ${result.name}@${version}: ${result.outcome}`,
      "",
      `- commit: \`${evidence.commit}\``,
      `- integrity: \`${evidence.integrity}\``,
      `- sha256: \`${evidence.sha256}\``,
      `- files: ${evidence.files.length}, ${evidence.bytes} bytes`,
      "",
      {
        built:
          "Nothing was sent to npm: only a tag pushed while npm releases are enabled is (CONTRIBUTING.md).",
        staged:
          "Nothing is live yet: check `npm stage download` against these digests, then `npm stage approve <stage-id>` with 2FA.",
        "already-published": "The version npm serves is the tarball of this commit.",
      }[result.outcome],
    ].join("\n");
    console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
