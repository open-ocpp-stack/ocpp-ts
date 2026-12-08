import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "vite-plus/test";
import { findSecrets, main } from "./check-evidence-secrets.mjs";

const script = fileURLToPath(new URL("check-evidence-secrets.mjs", import.meta.url));
const evidence = fileURLToPath(new URL("../../docs/interop/evidence/", import.meta.url));

const rules = (value) => findSecrets(value).map(({ rule }) => rule);

test.each([
  ["an HTTP Basic credential", "Authorization: Basic dXNlcjpwYXNzd29yZA==", "http-credential"],
  ["an HTTP Bearer credential", "Bearer eyJhbGciOiJIUzI1NiJ9.e30.x", "http-credential"],
  ["a lowercase dotted Bearer credential", "Bearer abc.def.ghi", "http-credential"],
  ["a Basic credential", "Basic dXNlcjpwYXNz", "http-credential"],
  ["a PEM private key", "-----BEGIN PRIVATE KEY-----\nMIIE\n", "private-key"],
  ["a PEM EC private key", "x -----BEGIN EC PRIVATE KEY----- y", "private-key"],
  ["a URL with a user and a password", "ws://station:s3cret@csms:9000/ocpp/X", "url-userinfo"],
  ["a URL with a user", "https://token@example.com/", "url-userinfo"],
  ["a classic GitHub token", "ghp_" + "a1B2".repeat(9), "github-token"],
  ["a GitHub OAuth token", "gho_" + "a1B2".repeat(9), "github-token"],
  ["a GitHub app token", "ghs_" + "a1B2".repeat(9), "github-token"],
  ["a GitHub user-to-server token", "ghu_" + "a1B2".repeat(9), "github-token"],
  ["a GitHub refresh token", "ghr_" + "a1B2".repeat(9), "github-token"],
  ["a fine-grained GitHub token", "github_pat_" + "a1B2_".repeat(8), "github-token"],
  ["a macOS home", "/Users/someone/work/out.json", "host-path"],
  ["a Linux home", "/home/runner/work/ocpp-ts", "host-path"],
  ["the root home", "/root/.npmrc", "host-path"],
  ["a macOS private directory", "/private/var/tmp/x", "host-path"],
  ["a temporary directory", "open /tmp/sdk-interop/raw.log", "host-path"],
  ["a macOS temporary directory", "/var/folders/ab/T/x", "host-path"],
  ["the runner tool cache", "/opt/hostedtoolcache/node/26", "host-path"],
  ["a GitHub container path", "/github/workspace/out", "host-path"],
  ["a runner path", "/runner/_work/x", "host-path"],
  ["a Windows drive path", "C:\\Users\\someone\\out.json", "host-path"],
  ["a Windows drive path with slashes", "at d:/a/ocpp-ts/x.mjs", "host-path"],
])("flags %s", (_, value, rule) => {
  assert.deepEqual(rules({ text: value }), [rule]);
});

test.each([
  ["a word after Basic", "Security profile 1 uses Basic authentication"],
  ["a word after Bearer", "the Bearer token is not sent"],
  ["a capitalised word after Basic", "The station uses Basic Authentication"],
  ["a capitalised word after Basic, then a period", "It uses Basic Authentication."],
  ["a capitalised word after Bearer", "Send a Bearer Credential"],
  ["a PEM certificate", "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----"],
  ["a URL without user information", "ws://host.docker.internal:<port>/ocpp/X"],
  ["an at sign outside the authority", "ws://csms:9000/ocpp/a@b"],
  ["an e-mail address", "someone@example.com"],
  ["a short GitHub-like prefix", "ghp_short"],
  ["a token-like word", "the gh_pages branch"],
  ["a URL path that contains a home name", "https://example.com/home/github/x"],
  ["a relative path", "docs/interop/evidence/sdk/summary.json"],
  ["the placeholders of the evidence", "<port> <time> <remote>"],
  ["a URL scheme", "ws://csms:9000/ocpp/X"],
  ["a time", "2026-11-21T20:53:15.509Z"],
])("lets %s through", (_, value) => {
  assert.deepEqual(rules({ text: value }), []);
});

test.each([
  "password",
  "Password",
  "passwd",
  "secret",
  "authorization",
  "authorizationKey",
  "AuthorizationKey",
  "basicAuthPassword",
  "apiKey",
  "accessToken",
  "cookie",
  "set-cookie",
  "Set-Cookie",
])("flags a value under the key %s", (key) => {
  assert.deepEqual(findSecrets({ nested: [{ [key]: "x" }] }), [
    {
      path: `$.nested[0]${/^\w+$/.test(key) ? "." + key : `[${JSON.stringify(key)}]`}`,
      rule: "secret-key",
    },
  ]);
});

test.each([
  ["an empty password", { password: "" }],
  ["a password that is no string", { password: null, secret: 3 }],
  ["an OCPP idTag", { idTag: "04E91C5A" }],
  ["an OCPP idToken", { idToken: { idToken: "04E91C5A", type: "ISO14443" } }],
  ["a key that only contains a secret name", { secretary: "x", passwordless: "y" }],
])("lets %s through", (_, value) => {
  assert.deepEqual(findSecrets(value), []);
});

test.each([
  [
    "a 1.6 ChangeConfiguration request",
    [2, "1", "ChangeConfiguration", { key: "AuthorizationKey", value: "0123456789abcdef" }],
    "$[3].value",
  ],
  [
    "a 1.6 GetConfiguration result",
    [3, "1", { configurationKey: [{ key: "authorizationkey", readonly: false, value: "s3" }] }],
    "$[2].configurationKey[0].value",
  ],
  [
    "a 2.0.1 SetVariables request",
    {
      setVariableData: [
        {
          attributeValue: "s3cret-password",
          component: { name: "SecurityCtrlr" },
          variable: { name: "BasicAuthPassword" },
        },
      ],
    },
    "$.setVariableData[0].attributeValue",
  ],
  [
    "a 2.0.1 GetVariables result",
    {
      getVariableResult: [
        {
          attributeStatus: "Accepted",
          attributeValue: "s3cret-password",
          component: { name: "SecurityCtrlr" },
          variable: { name: "BasicAuthPassword" },
        },
      ],
    },
    "$.getVariableResult[0].attributeValue",
  ],
  [
    "a 2.0.1 NotifyReport request",
    {
      reportData: [
        {
          component: { name: "SecurityCtrlr" },
          variable: { name: "BasicAuthPassword" },
          variableAttribute: [{ type: "Actual" }, { type: "Target", value: "s3cret" }],
        },
      ],
    },
    "$.reportData[0].variableAttribute[1].value",
  ],
])("flags the value of a secret setting in %s", (_, value, path) => {
  assert.deepEqual(findSecrets(value), [{ path, rule: "secret-setting" }]);
});

test.each([
  ["a 1.6 GetConfiguration request", { key: ["AuthorizationKey", "HeartbeatInterval"] }],
  ["a 1.6 secret key with an empty value", { key: "AuthorizationKey", value: "" }],
  ["a 1.6 secret key without a value", { key: "AuthorizationKey", readonly: true }],
  ["a 1.6 setting that is no secret", { key: "HeartbeatInterval", value: "300" }],
  [
    "a 2.0.1 GetVariables request",
    { getVariableData: [{ component: { name: "X" }, variable: { name: "BasicAuthPassword" } }] },
  ],
  [
    "a 2.0.1 report without a value",
    {
      reportData: [
        { variable: { name: "BasicAuthPassword" }, variableAttribute: [{ type: "Actual" }] },
      ],
    },
  ],
  [
    "a 2.0.1 variable that is no secret",
    { variable: { name: "HeartbeatInterval" }, attributeValue: "300" },
  ],
])("lets %s through", (_, value) => {
  assert.deepEqual(findSecrets(value), []);
});

test("names the JSON path of each finding, in document order", () => {
  assert.deepEqual(
    findSecrets({
      peer: [{ url: "ws://u:p@h/x" }, { "odd key": "/tmp/x", password: "p" }],
    }),
    [
      { path: "$.peer[0].url", rule: "url-userinfo" },
      { path: '$.peer[1]["odd key"]', rule: "host-path" },
      { path: "$.peer[1].password", rule: "secret-key" },
    ],
  );
});

let scratch;
afterEach(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});

function tree(files) {
  scratch = mkdtempSync(join(tmpdir(), "ocpp-ts-evidence-secrets-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(scratch, name, ".."), { recursive: true });
    writeFileSync(join(scratch, name), content);
  }
  return scratch;
}

function run(args) {
  const out = [];
  const err = [];
  const status = main(args, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { status, out, err };
}

test("scans every JSON and JSON Lines file under the directories, and exits 1 on a finding", () => {
  const dir = tree({
    "summary.json": JSON.stringify({ cells: [] }),
    "sub/cell.json": JSON.stringify({ log: { password: "x" } }),
    "raw.jsonl": `${JSON.stringify({ ok: 1 })}\n\n${JSON.stringify({ path: "/home/x" })}\n`,
    "notes.txt": "password: /home/x",
  });
  const { status, out, err } = run([dir]);
  assert.equal(status, 1);
  assert.deepEqual(err, []);
  assert.deepEqual(out, [
    `${join(dir, "raw.jsonl")}:3: $.path: host-path`,
    `${join(dir, "sub", "cell.json")}: $.log.password: secret-key`,
  ]);
});

test("exits 0 when nothing is found", () => {
  const dir = tree({
    "a.json": JSON.stringify({ url: "ws://host.docker.internal:<port>/ocpp/X" }),
  });
  assert.deepEqual(run([dir]), { status: 0, out: [], err: [] });
});

test.each([
  ["no directory", []],
  ["an option", ["--fix"]],
])("exits 2 on usage: %s", (_, args) => {
  const { status, err } = run(args);
  assert.equal(status, 2);
  assert.match(err.join("\n"), /Usage/);
});

test("exits 2 on a missing directory", () => {
  const { status, err } = run([join(tmpdir(), "ocpp-ts-evidence-secrets-missing")]);
  assert.equal(status, 2);
  assert.match(err.join("\n"), /cannot read/);
});

test("exits 2 on invalid JSON, after reporting the findings of the other files", () => {
  const dir = tree({ "bad.json": "{", "good.json": JSON.stringify({ secret: "s" }) });
  const { status, out, err } = run([dir]);
  assert.equal(status, 2);
  assert.deepEqual(out, [`${join(dir, "good.json")}: $.secret: secret-key`]);
  assert.match(err.join("\n"), /bad\.json: invalid JSON/);
});

test("exits 2 on a directory without any JSON file, which would pass unscanned", () => {
  const { status, err } = run([tree({ "notes.txt": "x" })]);
  assert.equal(status, 2);
  assert.match(err.join("\n"), /no JSON file/);
});

test("runs as a command line", () => {
  const dir = tree({ "a.json": JSON.stringify({ password: "x" }) });
  const { status, stdout } = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
  assert.equal(status, 1);
  assert.equal(stdout, `${join(dir, "a.json")}: $.password: secret-key\n`);
});

test("the committed interop evidence holds no credential or host path", () => {
  assert.deepEqual(run([evidence]), { status: 0, out: [], err: [] });
});
