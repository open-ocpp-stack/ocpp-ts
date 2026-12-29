import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { checkReleaseTag, PACKAGES } from "./check-release-tag.mjs";

const script = fileURLToPath(new URL("./check-release-tag.mjs", import.meta.url));
const [manifest, soapManifest, traceManifest] = ["sdk", "soap", "trace"].map((directory) =>
  JSON.parse(
    readFileSync(new URL(`../packages/${directory}/package.json`, import.meta.url), "utf8"),
  ),
);
const sdk = { name: "@open-ocpp-stack/ocpp-ts", version: "0.0.1-alpha.5" };

test("accepts the tag of the manifest's prerelease", () => {
  expect(checkReleaseTag("v0.0.1-alpha.5", sdk)).toEqual({ ok: true, version: "0.0.1-alpha.5" });
  expect(checkReleaseTag("v0.0.1-alpha.12", { ...sdk, version: "0.0.1-alpha.12" })).toEqual({
    ok: true,
    version: "0.0.1-alpha.12",
  });
});

test.each([
  ["a tag of another version", "v0.0.1-alpha.3", sdk, "does not match v0.0.1-alpha.5"],
  ["a tag without its v", "0.0.1-alpha.5", sdk, "does not match"],
  ["an empty tag", "", sdk, "does not match"],
  [
    "alpha.4, tagged on GitHub only",
    "v0.0.1-alpha.4",
    { ...sdk, version: "0.0.1-alpha.4" },
    "is a GitHub tag only: the earliest version eligible for npm is 0.0.1-alpha.5",
  ],
  ["alpha.0", "v0.0.1-alpha.0", { ...sdk, version: "0.0.1-alpha.0" }, "is a GitHub tag only"],
  [
    "a leading zero",
    "v0.0.1-alpha.05",
    { ...sdk, version: "0.0.1-alpha.05" },
    "is not a 0.0.1-alpha.N",
  ],
  ["a stable version", "v0.1.0", { ...sdk, version: "0.1.0" }, "is not a 0.0.1-alpha.N"],
  ["a 1.0 release", "v1.0.0", { ...sdk, version: "1.0.0" }, "is not a 0.0.1-alpha.N"],
  ["another prerelease series", "v0.1.0-beta.1", { ...sdk, version: "0.1.0-beta.1" }, "is not"],
  ["a leading zero", "v0.0.1-alpha.05", { ...sdk, version: "0.0.1-alpha.05" }, "is not"],
  ["no version", "v", { name: sdk.name }, "is not"],
  [
    "the SOAP manifest in the place of the SDK's",
    "v0.0.1-alpha.5",
    { ...sdk, name: PACKAGES.soap },
    "Expected the manifest of @open-ocpp-stack/ocpp-ts, found",
  ],
  ["a private manifest", "v0.0.1-alpha.5", { ...sdk, private: true }, "private"],
])("refuses %s", (_, tag, candidate, reason) => {
  const result = checkReleaseTag(tag, candidate);
  expect(result.ok).toBe(false);
  expect(result.reason).toContain(reason);
});

test("checks the SOAP manifest as it does the SDK's", () => {
  const soap = { ...sdk, name: PACKAGES.soap };
  expect(checkReleaseTag("v0.0.1-alpha.5", soap, PACKAGES.soap)).toEqual({
    ok: true,
    version: "0.0.1-alpha.5",
  });
  for (const [candidate, reason] of [
    [sdk, "Expected the manifest of @open-ocpp-stack/ocpp-ts-soap"],
    [{ ...soap, private: true }, "ocpp-ts-soap is marked private"],
    [{ ...soap, version: "0.0.1-alpha.6" }, "does not match v0.0.1-alpha.6"],
  ]) {
    const result = checkReleaseTag("v0.0.1-alpha.5", candidate, PACKAGES.soap);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain(reason);
  }
});

test.each([
  ["sdk", manifest],
  ["soap", soapManifest],
  ["trace", traceManifest],
])("the %s manifest is publishable under next", (directory, candidate) => {
  expect(candidate.name).toBe(PACKAGES[directory]);
  expect(candidate.private).toBeUndefined();
  expect(candidate.publishConfig).toEqual({ access: "public", tag: "next" });
  expect(candidate.repository).toEqual({
    type: "git",
    url: "git+https://github.com/open-ocpp-stack/ocpp-ts.git",
    directory: `packages/${directory}`,
  });
  // One tag releases them all.
  expect(candidate.version).toBe(manifest.version);
});

test("the CLI answers for the SDK manifest as checkReleaseTag does, and refuses another tag", () => {
  // Whether the manifest's own version is eligible for npm or not.
  const expected = checkReleaseTag(`v${manifest.version}`, manifest);
  const own = spawnSync(process.execPath, [script, `v${manifest.version}`], { encoding: "utf8" });
  if (expected.ok) {
    expect(own.status).toBe(0);
    expect(own.stdout.trim()).toBe(manifest.version);
  } else {
    expect(own.status).toBe(1);
    expect(own.stderr.trim()).toBe(expected.reason);
  }
  const refused = spawnSync(process.execPath, [script, "v9.9.9"], { encoding: "utf8" });
  expect(refused.status).toBe(1);
  expect(refused.stderr.trim()).toBe(checkReleaseTag("v9.9.9", manifest).reason);
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(none.status).toBe(1);
});
