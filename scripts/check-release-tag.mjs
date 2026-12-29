// Refuses to publish a tag that is not the prerelease of every manifest, those of
// the SDK, the SOAP and the trace packages, released together (#338, #41). The release workflow publishes under the `next` dist-tag only: a
// version outside the `0.0.1-alpha.N` series is a stable release, which #41
// owns, and must not go out through this channel.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The packages a tag releases, by directory. */
export const PACKAGES = {
  sdk: "@open-ocpp-stack/ocpp-ts",
  soap: "@open-ocpp-stack/ocpp-ts-soap",
  trace: "@open-ocpp-stack/ocpp-ts-trace",
};

const PRERELEASE = /^0\.0\.1-alpha\.(0|[1-9]\d*)$/;
// 0.0.1-alpha.1 to .4 are GitHub tags only and never go to npm. This is the
// earliest version that may, not a promise that it will be the first one there.
const EARLIEST_NPM_ALPHA = 5;

/**
 * The version a tag publishes, or the reason it may not.
 * @param {string} tag the git tag, as `GITHUB_REF_NAME` gives it
 * @param {{ name?: unknown, version?: unknown, private?: unknown }} manifest
 * @param {string} [expected] the name the manifest must have
 * @returns {{ ok: true, version: string } | { ok: false, reason: string }}
 */
export function checkReleaseTag(tag, manifest, expected = PACKAGES.sdk) {
  const { name, version } = manifest;
  if (name !== expected) {
    return {
      ok: false,
      reason: `Expected the manifest of ${expected}, found ${JSON.stringify(name)}`,
    };
  }
  if (manifest.private !== undefined) {
    return { ok: false, reason: `The manifest of ${name} is marked private` };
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
  const results = Object.entries(PACKAGES).map(([directory, name]) => {
    const manifest = new URL(`../packages/${directory}/package.json`, import.meta.url);
    return checkReleaseTag(tag ?? "", JSON.parse(readFileSync(manifest, "utf8")), name);
  });
  const refused = results.find(({ ok }) => !ok);
  if (refused) {
    console.error(refused.reason);
    process.exit(1);
  }
  console.log(results[0].version);
}
