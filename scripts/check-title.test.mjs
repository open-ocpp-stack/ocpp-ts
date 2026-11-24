import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const github = fileURLToPath(new URL("../.github", import.meta.url));
const workflow = readFileSync(join(github, "workflows/pull-request.yml"), "utf8");

function checkTitle(...args) {
  return spawnSync("bash", [join(github, "check-title.sh"), ...args], { encoding: "utf8" });
}

/** Runs the command of the workflow the way its step does, in a new directory. */
function runStep(title) {
  const cwd = mkdtempSync(join(tmpdir(), "ocpp-title-test-"));
  try {
    symlinkSync(github, join(cwd, ".github"));
    const command = /^ +run: (.+)$/m.exec(workflow)[1];
    const { status, stderr } = spawnSync("bash", ["-e", "-c", command], {
      cwd,
      env: { ...process.env, TITLE: title },
      encoding: "utf8",
    });
    return { status, stderr, files: readdirSync(cwd) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test.each([
  "feat: add a transport",
  "fix(rpc): reject malformed frames",
  "docs: explain the release process",
  "feat!: support OCPP 1.2 and 1.5 models",
  "feat(provenance)!: pin the OCPP 1.2 and 1.5 archives",
  "build(deps-dev): Bump typescript from 6.0.3 to 7.0.2",
  "docs: document the OCPP 1.2 and 1.5 compatibility matrix (#103)",
])("accepts the title %j", (title) => {
  const result = checkTitle(title);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test.each([
  "Update the SDK",
  "Pin normative OCPP sources and capabilities",
  "feat(rpc):missing space",
  "fix: ",
  "",
  'Revert "feat: x"',
])("rejects the title %j", (title) => {
  const result = checkTitle(title);
  expect(result.stderr).toContain(`Invalid pull request title (${title})`);
  expect(result.status).toBe(1);
});

test.each(["feat: add a transport\n", "feat: add a transport\nand more", "feat: add\ra transport"])(
  "rejects the title on several lines %j",
  (title) => {
    const result = checkTitle(title);
    expect(result.stderr).toContain("must be one line");
    expect(result.status).toBe(1);
  },
);

test.each([
  ["fix: [skip ci] x", "[skip ci]"],
  ["fix: x [ci skip]", "[ci skip]"],
  ["fix: x [no ci] y", "[no ci]"],
  ["fix: x[skip actions]", "[skip actions]"],
  ["fix([actions skip]): x", "[actions skip]"],
  ["fix: x [CI SKIP]", "[CI SKIP]"],
  ["fix: [Skip Actions]", "[Skip Actions]"],
  ["skip-checks: true", "skip-checks: true"],
  ["Skip-Checks: TRUE ", "Skip-Checks: TRUE"],
])("rejects the workflow-skip instruction of the title %j", (title, found) => {
  const result = checkTitle(title);
  expect(result.stderr).toContain(`Invalid pull request title (${title}): `);
  expect(result.stderr).toContain(`"${found}"`);
  expect(result.status).toBe(1);
});

test.each([
  "ci: skip ci",
  "ci: refuse [skip-ci], [ci] and [skip  ci]",
  "skip-checks: false",
  "skip-checks: true or not",
  "fix: skip-checks: true",
])("accepts the title %j, which is no workflow-skip instruction", (title) => {
  const result = checkTitle(title);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

test.each(["[Skip Actions]", "Skip-Checks:true"])(
  "reports the malformed header of the title %j before its workflow-skip instruction",
  (title) => {
    const result = checkTitle(title);
    expect(result.stderr).toContain('Use "type(scope): description"');
    expect(result.stderr).not.toContain("workflow");
    expect(result.status).toBe(1);
  },
);

test.each([[[]], [["fix:", "a", "frame"]]])("rejects the arguments %j", (args) => {
  const result = checkTitle(...args);
  expect(result.stderr).toContain("Usage: ");
  expect(result.status).toBe(1);
});

test.each([
  ["$(touch x)", 1],
  ["`touch x`", 1],
  ['"; touch x; "', 1],
  ["'; touch x; '", 1],
  ["%s%n", 1],
  ["fix: $(touch x)", 0],
  ["fix: `touch x`", 0],
  ['fix: a"; touch x; "', 0],
  ["fix: a'; touch x; '", 0],
  ["fix: *", 0],
])("reads the title %j as data in the workflow step", (title, status) => {
  const result = runStep(title);
  expect(result.files).toEqual([".github"]);
  expect(result.status).toBe(status);
  if (status === 0) expect(result.stderr).toBe("");
  else expect(result.stderr).toContain(`Invalid pull request title (${title})`);
});

// A `run:` with an expression would execute the title as a script.
test("the workflow passes the title through env", () => {
  const expressions = workflow.split("\n").filter((line) => line.includes("${{"));
  expect(expressions.map((line) => line.trim())).toEqual([
    "group: pull-request-${{ github.event.pull_request.number }}",
    "TITLE: ${{ github.event.pull_request.title }}",
  ]);
  expect(workflow).toContain('run: bash .github/check-title.sh "$TITLE"\n');
});

test("the workflow runs its title job on each change of any pull request", () => {
  expect(workflow).toContain(
    "\non:\n  pull_request:\n    types: [opened, edited, synchronize, reopened]\npermissions:\n",
  );
  expect(workflow.match(/^ {2}\S+:$/gm)).toEqual(["  pull_request:", "  title:"]);
  // A job skipped by a condition reports success.
  expect(workflow).not.toMatch(/^[ -]*if:/m);
  // The check is named after the job id.
  expect(workflow).not.toMatch(/^ {4}name:/m);
});

test("the workflow runs the scripts of its own commit", () => {
  const code = workflow.replace(/^ *#.*\n/gm, "");
  expect(code).toContain("uses: actions/checkout@");
  expect(code).not.toMatch(/\b(?:ref|repository)["']? *:/);
});
