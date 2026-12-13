import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { checkReleaseTag } from "./check-release-tag.mjs";

const script = fileURLToPath(new URL("./check-release-tag.mjs", import.meta.url));
const manifest = JSON.parse(
  readFileSync(new URL("../packages/sdk/package.json", import.meta.url), "utf8"),
);
const sdk = { name: "@open-ocpp-stack/ocpp-ts", version: "0.0.1-alpha.4" };

test("accepts the tag of the manifest's prerelease", () => {
  expect(checkReleaseTag("v0.0.1-alpha.4", sdk)).toEqual({ ok: true, version: "0.0.1-alpha.4" });
  expect(checkReleaseTag("v0.0.1-alpha.12", { ...sdk, version: "0.0.1-alpha.12" })).toEqual({
    ok: true,
    version: "0.0.1-alpha.12",
  });
});

test.each([
  ["a tag of another version", "v0.0.1-alpha.3", sdk, "does not match v0.0.1-alpha.4"],
  ["a tag without its v", "0.0.1-alpha.4", sdk, "does not match"],
  ["an empty tag", "", sdk, "does not match"],
  ["a stable version", "v0.1.0", { ...sdk, version: "0.1.0" }, "is not a 0.0.1-alpha.N"],
  ["a 1.0 release", "v1.0.0", { ...sdk, version: "1.0.0" }, "is not a 0.0.1-alpha.N"],
  ["another prerelease series", "v0.1.0-beta.1", { ...sdk, version: "0.1.0-beta.1" }, "is not"],
  ["a leading zero", "v0.0.1-alpha.04", { ...sdk, version: "0.0.1-alpha.04" }, "is not"],
  ["no version", "v", { name: sdk.name }, "is not"],
  ["the SOAP manifest", "v0.0.1-alpha.4", { ...sdk, name: "@open-ocpp-stack/ocpp-ts-soap" }, "SDK"],
  ["a private manifest", "v0.0.1-alpha.4", { ...sdk, private: true }, "private"],
])("refuses %s", (_, tag, candidate, reason) => {
  const result = checkReleaseTag(tag, candidate);
  expect(result.ok).toBe(false);
  expect(result.reason).toContain(reason);
});

test("the SDK manifest is publishable under next", () => {
  expect(manifest.private).toBeUndefined();
  expect(manifest.publishConfig).toEqual({ access: "public", tag: "next" });
  expect(manifest.repository.url).toBe("git+https://github.com/open-ocpp-stack/ocpp-ts.git");
});

test("the CLI prints the version of a matching tag and refuses another", () => {
  const ok = spawnSync(process.execPath, [script, `v${manifest.version}`], { encoding: "utf8" });
  expect(ok.status).toBe(0);
  expect(ok.stdout.trim()).toBe(manifest.version);
  const refused = spawnSync(process.execPath, [script, "v9.9.9"], { encoding: "utf8" });
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain("does not match");
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(none.status).toBe(1);
});
