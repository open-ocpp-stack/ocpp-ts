// Refuses to publish a tag that is not the prerelease of the SDK manifest
// (#338). The release workflow publishes under the `next` dist-tag only: a
// version outside the `0.0.1-alpha.N` series is a stable release, which #41
// owns, and must not go out through this channel.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PRERELEASE = /^0\.0\.1-alpha\.(0|[1-9]\d*)$/;
// 0.0.1-alpha.1 to .4 are GitHub tags only and never go to npm. This is the
// earliest version that may, not a promise that it will be the first one there.
const EARLIEST_NPM_ALPHA = 5;

/**
 * The version a tag publishes, or the reason it may not.
 * @param {string} tag the git tag, as `GITHUB_REF_NAME` gives it
 * @param {{ name?: unknown, version?: unknown, private?: unknown }} manifest
 * @returns {{ ok: true, version: string } | { ok: false, reason: string }}
 */
export function checkReleaseTag(tag, manifest) {
  const { name, version } = manifest;
  if (name !== "@open-ocpp-stack/ocpp-ts") {
    return { ok: false, reason: `Expected the SDK manifest, found ${JSON.stringify(name)}` };
  }
  if (manifest.private !== undefined) {
    return { ok: false, reason: "The SDK manifest is marked private" };
  }
  const alpha = typeof version === "string" ? PRERELEASE.exec(version)?.[1] : undefined;
  if (alpha === undefined) {
    return {
      ok: false,
      reason: `Version ${JSON.stringify(version)} is not a 0.0.1-alpha.N prerelease`,
    };
  }
  if (Number(alpha) < EARLIEST_NPM_ALPHA) {
    return {
      ok: false,
      reason: `Version ${version} is a GitHub tag only: the earliest version eligible for npm is 0.0.1-alpha.${EARLIEST_NPM_ALPHA}`,
    };
  }
  if (tag !== `v${version}`) {
    return { ok: false, reason: `Tag ${JSON.stringify(tag)} does not match v${version}` };
  }
  return { ok: true, version };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [tag] = process.argv.slice(2);
  const manifest = JSON.parse(
    readFileSync(new URL("../packages/sdk/package.json", import.meta.url), "utf8"),
  );
  const result = checkReleaseTag(tag ?? "", manifest);
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }
  console.log(result.version);
}
