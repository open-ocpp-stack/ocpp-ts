import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { digests, npmEnabled, publishedIntegrity, release } from "./release-npm.mjs";

const script = fileURLToPath(new URL("./release-npm.mjs", import.meta.url));
const version = "0.0.1-alpha.5";
let dir;
let tarball;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ocpp-release-test-"));
  tarball = join(dir, `open-ocpp-stack-ocpp-ts-${version}.tgz`);
  writeFileSync(tarball, "the verified tarball");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake npm: answers `view` with `view`, records every call. */
function fakeNpm(view, stage = { status: 0, stdout: "+ staged", stderr: "" }) {
  const calls = [];
  const npm = (args) => {
    calls.push(args);
    return args[0] === "view" ? view : stage;
  };
  return { npm, calls };
}

const absent = { status: 0, stdout: "", stderr: "" };

test("digests are npm's integrity and a sha256", () => {
  const bytes = Buffer.from("abc");
  expect(digests(bytes)).toEqual({
    integrity:
      "sha512-3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw==",
    sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    bytes: 3,
  });
});

test.each([
  ["an empty answer", absent, null],
  ["E404 for an unknown package", { status: 1, stdout: "", stderr: "npm error code E404" }, null],
  ["E404 in the JSON error", { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: "" }, null],
  ["an integrity", { status: 0, stdout: '"sha512-abc"\n', stderr: "" }, "sha512-abc"],
])("reads %s", (_, answer, expected) => {
  expect(publishedIntegrity(answer)).toBe(expected);
});

test.each([
  ["a registry failure", { status: 1, stdout: "", stderr: "npm error code ETIMEDOUT" }],
  ["a value that is no integrity", { status: 0, stdout: '"sha1-abc"', stderr: "" }],
  ["a value that is no string", { status: 0, stdout: '{"a":1}', stderr: "" }],
])("refuses %s rather than take it for an absent version", (_, answer) => {
  expect(() => publishedIntegrity(answer)).toThrow();
});

test("stages an absent version under next, public", () => {
  const { npm, calls } = fakeNpm(absent);
  const result = release({ tarball, version, npm, useNpm: true });
  expect(result.outcome).toBe("staged");
  expect(result.output).toBe("+ staged");
  expect(calls).toEqual([
    ["view", `@open-ocpp-stack/ocpp-ts@${version}`, "dist.integrity", "--json"],
    ["stage", "publish", tarball, "--tag", "next", "--access", "public"],
  ]);
});

test("stages the SOAP tarball as its own package", () => {
  const { npm, calls } = fakeNpm(absent);
  const soap = join(dir, `open-ocpp-stack-ocpp-ts-soap-${version}.tgz`);
  writeFileSync(soap, "the verified SOAP tarball");
  const result = release({ tarball: soap, version, npm, useNpm: true });
  expect(result).toMatchObject({ name: "@open-ocpp-stack/ocpp-ts-soap", outcome: "staged" });
  expect(calls).toEqual([
    ["view", `@open-ocpp-stack/ocpp-ts-soap@${version}`, "dist.integrity", "--json"],
    ["stage", "publish", soap, "--tag", "next", "--access", "public"],
  ]);
});

test("calls no npm command by default", () => {
  const { npm, calls } = fakeNpm(absent);
  const result = release({ tarball, version, npm });
  expect(result).toEqual({
    name: "@open-ocpp-stack/ocpp-ts",
    outcome: "built",
    digests: digests(Buffer.from("the verified tarball")),
  });
  expect(calls).toEqual([]);
});

test.each([
  ["a tag push, npm releases enabled", { EVENT: "push", NPM_RELEASES: "enabled" }, true],
  ["a tag push, the variable absent", { EVENT: "push", NPM_RELEASES: "" }, false],
  ["a tag push, another value", { EVENT: "push", NPM_RELEASES: "true" }, false],
  ["a manual run", { EVENT: "workflow_dispatch", NPM_RELEASES: "enabled" }, false],
  ["a run by hand", {}, false],
])("decides on npm for %s", (_, env, expected) => {
  expect(npmEnabled(env)).toBe(expected);
});

test("the workflow gives the script its event and the repository variable", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  );
  expect(workflow).toContain("EVENT: ${{ github.event_name }}");
  expect(workflow).toContain("NPM_RELEASES: ${{ vars.NPM_RELEASES }}");
  // The SDK first: the others have it as a peer.
  const tarballs = [...workflow.matchAll(/\$OCPP_PACK_DIR\/(\S+)-\$VERSION\.tgz/g)];
  expect(tarballs.map(([, name]) => name)).toEqual([
    "open-ocpp-stack-ocpp-ts",
    "open-ocpp-stack-ocpp-ts-soap",
    "open-ocpp-stack-ocpp-ts-trace",
  ]);
});

test("the CLI sends nothing to npm for a tag push by default, and writes the evidence", () => {
  const packed = join(dir, "package");
  mkdirSync(packed);
  writeFileSync(join(packed, "package.json"), "{}");
  rmSync(tarball);
  expect(spawnSync("tar", ["-czf", tarball, "-C", dir, "package"]).status).toBe(0);
  const evidence = join(dir, "evidence.json");
  const summary = join(dir, "summary.md");
  const { status } = spawnSync(process.execPath, [script, tarball, version, evidence], {
    encoding: "utf8",
    env: {
      ...process.env,
      EVENT: "push",
      NPM_RELEASES: "",
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_SHA: "abc123",
    },
  });
  expect(status).toBe(0);
  const written = JSON.parse(readFileSync(evidence, "utf8"));
  expect(written).toMatchObject({
    package: "@open-ocpp-stack/ocpp-ts",
    version,
    distTag: "next",
    outcome: "built",
    commit: "abc123",
    tarball: `open-ocpp-stack-ocpp-ts-${version}.tgz`,
    files: ["package/", "package/package.json"],
    npmOutput: null,
    ...digests(readFileSync(tarball)),
  });
  expect(readFileSync(summary, "utf8")).toContain("Nothing was sent to npm");
});

test("the CLI refuses an unknown flag", () => {
  const evidence = join(dir, "evidence.json");
  const { status } = spawnSync(
    process.execPath,
    [script, tarball, version, evidence, "--publish"],
    {
      encoding: "utf8",
    },
  );
  expect(status).toBe(2);
});

test("never publishes directly", () => {
  const { npm, calls } = fakeNpm(absent);
  release({ tarball, version, npm, useNpm: true });
  expect(calls.some((args) => args[0] === "publish")).toBe(false);
});

test("stages nothing for the bootstrap version when npm serves the same bytes", () => {
  const { integrity } = digests(Buffer.from("the verified tarball"));
  const { npm, calls } = fakeNpm({ status: 0, stdout: JSON.stringify(integrity), stderr: "" });
  expect(release({ tarball, version, npm, useNpm: true }).outcome).toBe("already-published");
  expect(calls).toHaveLength(1);
});

test("fails when npm serves other bytes for the version", () => {
  const { npm, calls } = fakeNpm({ status: 0, stdout: '"sha512-other"', stderr: "" });
  expect(() => release({ tarball, version, npm, useNpm: true })).toThrow(
    /is on npm with sha512-other/,
  );
  expect(calls).toHaveLength(1);
});

test("fails when staging fails", () => {
  const { npm } = fakeNpm(absent, { status: 1, stdout: "", stderr: "npm error code E403" });
  expect(() => release({ tarball, version, npm, useNpm: true })).toThrow(
    /stage publish failed \(1\): .*E403/,
  );
});

test("refuses a tarball of another version", () => {
  const { npm, calls } = fakeNpm(absent);
  expect(() => release({ tarball, version: "0.0.1-alpha.6", npm, useNpm: true })).toThrow(
    /Expected the tarball/,
  );
  expect(calls).toEqual([]);
});

test("the CLI wants its three arguments", () => {
  const { status, stderr } = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(status).toBe(2);
  expect(stderr).toContain("Usage");
});

test("the CLI fails on a tarball of another name, before any npm call", () => {
  const evidence = join(dir, "evidence.json");
  const { status, stderr } = spawnSync(
    process.execPath,
    [script, tarball, "0.0.1-alpha.9", evidence],
    {
      encoding: "utf8",
    },
  );
  expect(status).toBe(1);
  expect(stderr).toContain("Expected the tarball");
});
