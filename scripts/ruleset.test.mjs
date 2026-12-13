import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { expect, test } from "vite-plus/test";

const github = fileURLToPath(new URL("../.github/", import.meta.url));
const ruleset = JSON.parse(readFileSync(`${github}rulesets/main.json`, "utf8"));
const workflows = Object.fromEntries(
  readdirSync(`${github}workflows`)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => [file, readFileSync(`${github}workflows/${file}`, "utf8")]),
);

// The GitHub Actions app: gh api apps/github-actions --jq .id
const githubActions = 15368;
// Any other key is refused: someone has to look at what it does to the checks.
const known = {
  workflow: ["name", "on", "permissions", "concurrency", "jobs"],
  event: ["push", "pull_request", "schedule", "workflow_dispatch"],
  // A tag push (release.yml) reports on no pull request.
  filter: ["types", "branches", "branches-ignore", "tags", "paths", "paths-ignore"],
  job: [
    "name",
    "runs-on",
    "needs",
    "if",
    "permissions",
    "strategy",
    "uses",
    "timeout-minutes",
    "env",
    // The deployment environment of a publishing job: it gates the job, and
    // reports no check of its own.
    "environment",
    "steps",
  ],
};

/**
 * Reads the keys of a workflow down to those of its jobs, and not what is deeper.
 * This is no YAML parser: it knows the block style of these files, indented by
 * two spaces, with one-line lists of words, and throws on anything else.
 */
function readKeys(file, text) {
  const root = new Map();
  let open = [root];
  let event;
  for (const line of text.split("\n")) {
    const refuse = (reason) => {
      throw new Error(`${file}: ${reason}: ${JSON.stringify(line)}`);
    };
    if (/[\p{Cc}\p{Zl}\p{Zp}\uFEFF]/u.test(line)) refuse("tab or control character");
    if (/^ *(?:#.*)?$/.test(line)) continue;
    const indent = line.search(/[^ ]/);
    if (indent > 4 && open.length === 4) continue;
    if (event === "schedule" && /^ {4}- cron: "[^"]+"$/.test(line)) continue;
    const [, key, value] =
      /^ *([A-Za-z][\w-]*):(?: (\[[\w-]+(?:, [\w-]+)*\]|[\w.$][^#]*[^# ]|\w))?$/.exec(line) ??
      refuse("unknown shape");
    const depth = indent / 2;
    const siblings = open[depth] ?? refuse("unknown indentation");
    if (siblings.has(key)) refuse("duplicate key");
    const node = { value, children: new Map() };
    siblings.set(key, node);
    open = open.slice(0, depth + 1);
    if (value === undefined) open.push(node.children);
    if (depth < 2) event = key;
  }
  return root;
}

/** Reads the triggers and the jobs of each workflow, with the check names. */
function readJobs(files) {
  return Object.entries(files).flatMap(([file, text]) => {
    const keys = (map, kind) => {
      for (const key of map?.keys() ?? []) {
        if (!known[kind].includes(key)) throw new Error(`${file}: unknown ${kind} key: ${key}`);
      }
      return map;
    };
    const section = (node, name) => {
      if (!node?.children.size) throw new Error(`${file}: no block under ${name}`);
      return node.children;
    };
    const root = keys(readKeys(file, text), "workflow");
    const events = keys(section(root.get("on"), "on"), "event");
    for (const [name, { value, children }] of events) {
      if (value !== undefined) throw new Error(`${file}: unknown shape of ${name}`);
      if (["push", "pull_request"].includes(name)) keys(children, "filter");
    }
    return [...section(root.get("jobs"), "jobs")].map(([id, node]) => {
      const job = keys(section(node, id), "job");
      const name = job.has("name") ? job.get("name").value : id;
      if (!/^\w[\w -]*$/.test(name ?? ""))
        throw new Error(`${file}: unknown shape of the name of ${id}`);
      return { file, id, name, job, events };
    });
  });
}

/** Says why a check may not report on a pull request, or not its own result. */
function checkProblems(files, context) {
  const found = readJobs(files).filter(({ name }) => name === context);
  if (found.length !== 1) return [`${found.length} jobs report it`];
  const [{ job, events }] = found;
  // A skipped job, by its condition or a failed need, reports a success or may
  // not block. A matrix and a reusable workflow report other names.
  const problems = ["if", "needs", "strategy", "uses"]
    .filter((key) => job.has(key))
    .map((key) => `job-level ${key}`);
  if (!events.has("pull_request")) return [...problems, "no pull_request trigger"];
  // GitHub leaves the checks of a filtered workflow pending.
  for (const [key, { value }] of events.get("pull_request").children) {
    if (key !== "types") problems.push(`pull_request ${key}`);
    else {
      const types = value?.slice(1, -1).split(", ") ?? [];
      for (const type of ["opened", "synchronize", "reopened"]) {
        if (!types.includes(type)) problems.push(`pull_request types without ${type}`);
      }
    }
  }
  // A push check counts for a pull request with the same head commit, and its steps
  // are not those of a pull request.
  if (events.has("push") && events.get("push").children.get("branches")?.value !== "[main]") {
    problems.push("push to other branches than main");
  }
  return problems;
}

function duplicateNames(files) {
  const names = readJobs(files).map(({ name }) => name);
  return names.filter((name, index) => names.indexOf(name) !== index);
}

/** Whether a step or a job can fail without failing its check. */
const ignoresFailures = (text) => /^(?! *#).*continue-on-error/m.test(text);

const parameters = (rules, type) => rules.rules.find((rule) => rule.type === type)?.parameters;
const review = (rules) => parameters(rules, "pull_request");
const status = (rules) => parameters(rules, "required_status_checks");
const checks = (rules) => status(rules)?.required_status_checks ?? [];
const contexts = (rules) => checks(rules).map(({ context }) => context);
const equal = isDeepStrictEqual;
const pathFilterInvariant = "requires no job of a workflow whose pull requests have a path filter";

/** The check names of the jobs whose workflow runs only on some paths of a pull request. */
const pathFiltered = (files) =>
  readJobs(files)
    .filter(({ events }) =>
      ["paths", "paths-ignore"].some((key) => events.get("pull_request")?.children.has(key)),
    )
    .map(({ name }) => name);

const invariants = {
  "has these keys only": (rules) =>
    equal(Object.keys(rules).sort(), [
      "bypass_actors",
      "conditions",
      "enforcement",
      "name",
      "rules",
      "target",
    ]),
  "is active": (rules) => rules.enforcement === "active",
  "targets the default branch only": (rules) =>
    rules.target === "branch" &&
    equal(rules.conditions, { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } }),
  "lets nobody bypass it": (rules) => equal(rules.bypass_actors, []),
  "has each rule once and no other": (rules) =>
    equal(rules.rules.map(({ type }) => type).sort(), [
      "deletion",
      "non_fast_forward",
      "pull_request",
      "required_linear_history",
      "required_status_checks",
    ]),
  "requires one approval": (rules) => review(rules)?.required_approving_review_count === 1,
  "dismisses the approvals of an older diff": (rules) =>
    review(rules)?.dismiss_stale_reviews_on_push === true,
  "requires the approval of someone else than the last pusher": (rules) =>
    review(rules)?.require_last_push_approval === true,
  "requires no code owner, there is none": (rules) =>
    review(rules)?.require_code_owner_review === false,
  "does not require resolved threads": (rules) =>
    review(rules)?.required_review_thread_resolution === false,
  "allows squash merges only": (rules) => equal(review(rules)?.allowed_merge_methods, ["squash"]),
  "has no other review parameter": (rules) => Object.keys(review(rules) ?? {}).length === 6,
  "requires an up-to-date branch": (rules) =>
    status(rules)?.strict_required_status_checks_policy === true,
  "has no other check parameter": (rules) => Object.keys(status(rules) ?? {}).length === 2,
  "requires these checks": (rules) =>
    equal(contexts(rules).sort(), ["sast", "sdk", "title", "workflow-lint"]),
  "takes the checks from GitHub Actions only": (rules) =>
    checks(rules).every(
      (check) =>
        equal(Object.keys(check).sort(), ["context", "integration_id"]) &&
        check.integration_id === githubActions,
    ),
  "does not require dependency-scan, whose verdict changes without a commit": (rules) =>
    !contexts(rules).includes("dependency-scan"),
  // GitHub leaves the checks of a filtered workflow pending. An empty list fails
  // closed: deep.yml and interop.yml filter their paths today.
  [pathFilterInvariant]: (rules) => {
    const filtered = pathFiltered(workflows);
    return filtered.length > 0 && !filtered.some((name) => contexts(rules).includes(name));
  },
};
const broken = (rules) =>
  Object.keys(invariants).filter((invariant) => !invariants[invariant](rules));

test.each(Object.keys(invariants))("the ruleset of main %s", (invariant) => {
  expect(invariants[invariant](ruleset)).toBe(true);
});

test.each(contexts(ruleset))("the required check %s reports on every pull request", (context) => {
  expect(checkProblems(workflows, context)).toEqual([]);
});

test("no two jobs report the same check name", () => {
  expect(duplicateNames(workflows)).toEqual([]);
});

test.each(Object.keys(workflows))("%s ignores no failure with continue-on-error", (file) => {
  expect(ignoresFailures(workflows[file])).toBe(false);
});

// Everything below changes copies in memory: the checks above must see it.

function edited(change) {
  const copy = structuredClone(ruleset);
  change(copy);
  return copy;
}

/** What a change breaks, so that main.json at fault fails its own test only. */
function newlyBroken(rules) {
  const already = broken(ruleset);
  return broken(rules).filter((invariant) => !already.includes(invariant));
}

test.each([
  ["is active", (rules) => (rules.enforcement = "disabled")],
  ["has these keys only", (rules) => (rules.source = "main")],
  [
    "targets the default branch only",
    (rules) => (rules.conditions.ref_name.include = ["refs/heads/x"]),
  ],
  [
    "targets the default branch only",
    (rules) => rules.conditions.ref_name.exclude.push("refs/heads/main"),
  ],
  ["targets the default branch only", (rules) => (rules.target = "tag")],
  [
    "lets nobody bypass it",
    (rules) =>
      rules.bypass_actors.push({
        actor_id: 5,
        actor_type: "RepositoryRole",
        bypass_mode: "always",
      }),
  ],
  ["has each rule once and no other", (rules) => rules.rules.shift()],
  ["has each rule once and no other", (rules) => rules.rules.push({ type: "non_fast_forward" })],
  ["requires one approval", (rules) => (review(rules).required_approving_review_count = 0)],
  [
    "dismisses the approvals of an older diff",
    (rules) => (review(rules).dismiss_stale_reviews_on_push = false),
  ],
  [
    "requires the approval of someone else than the last pusher",
    (rules) => (review(rules).require_last_push_approval = false),
  ],
  [
    "requires no code owner, there is none",
    (rules) => (review(rules).require_code_owner_review = true),
  ],
  [
    "does not require resolved threads",
    (rules) => (review(rules).required_review_thread_resolution = true),
  ],
  ["allows squash merges only", (rules) => review(rules).allowed_merge_methods.push("merge")],
  ["has no other review parameter", (rules) => (review(rules).required_reviewers = [])],
  [
    "requires an up-to-date branch",
    (rules) => (status(rules).strict_required_status_checks_policy = false),
  ],
  ["has no other check parameter", (rules) => (status(rules).do_not_enforce_on_create = true)],
  ["requires these checks", (rules) => checks(rules).pop()],
  ["takes the checks from GitHub Actions only", (rules) => delete checks(rules)[0].integration_id],
  ["takes the checks from GitHub Actions only", (rules) => (checks(rules)[0].integration_id = 1)],
])("a ruleset that breaks only « %s » is refused", (invariant, change) => {
  expect(newlyBroken(edited(change))).toEqual([invariant]);
});

test.each([
  [
    "dependency-scan",
    "does not require dependency-scan, whose verdict changes without a commit",
    [],
  ],
  ["derived-schemas", pathFilterInvariant, ["pull_request paths"]],
  ["sdk-interop", pathFilterInvariant, ["pull_request paths"]],
  ["soap-interop", pathFilterInvariant, ["pull_request paths"]],
  ["legacy-json-interop", pathFilterInvariant, ["pull_request paths"]],
])("%s as a required check is refused", (context, invariant, problems) => {
  const rules = edited((copy) => checks(copy).push({ context, integration_id: githubActions }));
  expect(newlyBroken(rules)).toEqual(["requires these checks", invariant]);
  expect(checkProblems(workflows, context)).toEqual(problems);
});

test("a renamed context is refused", () => {
  const rules = edited((copy) => (checks(copy)[0].context = "CI / sdk"));
  expect(newlyBroken(rules)).toEqual(["requires these checks"]);
  expect(checkProblems(workflows, "CI / sdk")).toEqual(["0 jobs report it"]);
});

test("a ruleset without the rule of the pull requests or of the checks is refused", () => {
  for (const type of ["pull_request", "required_status_checks"]) {
    const rules = edited((copy) => delete copy.rules.find((rule) => rule.type === type).parameters);
    expect(newlyBroken(rules).length).toBeGreaterThan(1);
  }
});

/** Replaces the one occurrence of a text in a workflow. */
function replaced(file, from, to) {
  const parts = workflows[file].split(from);
  if (parts.length !== 2) throw new Error(`${parts.length - 1} occurrences of ${from} in ${file}`);
  return { ...workflows, [file]: parts.join(to) };
}

const types = "types: [opened, edited, synchronize, reopened]";
const title = "  title:\n    runs-on: ubuntu-latest\n";

test.each([
  ["a renamed job", "  title:\n", "  pr-title:\n", ["0 jobs report it"]],
  ["a job name", title, `${title}    name: Pull request title\n`, ["0 jobs report it"]],
  ["a path filter", types, 'paths:\n      - "docs/**"', ["pull_request paths"]],
  ["an ignored path", types, "paths-ignore: [docs]", ["pull_request paths-ignore"]],
  ["a branch filter", types, "branches: [main]", ["pull_request branches"]],
  ["an ignored branch", types, "branches-ignore: [docs]", ["pull_request branches-ignore"]],
  [
    "types without synchronize",
    types,
    "types: [opened, edited, reopened]",
    ["pull_request types without synchronize"],
  ],
  [
    "types in a block list",
    types,
    "types:\n      - opened\n      - synchronize\n      - reopened",
    ["opened", "synchronize", "reopened"].map((type) => `pull_request types without ${type}`),
  ],
  ["a job condition", title, `${title}    if: github.event.action != 'edited'\n`, ["job-level if"]],
  ["a folded job condition", title, `${title}    if:\n      false\n`, ["job-level if"]],
  [
    "a matrix",
    title,
    `${title}    strategy:\n      matrix:\n        n: [1, 2]\n`,
    ["job-level strategy"],
  ],
  ["a need", title, `${title}    needs: [other]\n`, ["job-level needs"]],
  ["a reusable workflow", title, `${title}    uses: ./x.yml\n`, ["job-level uses"]],
  [
    "a missing pull_request trigger",
    `  pull_request:\n    ${types}\n`,
    "  push:\n    branches: [main]\n",
    ["no pull_request trigger"],
  ],
  [
    "a push on every branch",
    "  pull_request:\n",
    "  push:\n  pull_request:\n",
    ["push to other branches than main"],
  ],
])("%s of a required check is refused", (_, from, to, problems) => {
  const files = replaced("pull-request.yml", from, to);
  expect(checkProblems(files, "title")).toEqual(problems);
});

test.each([
  ["a path filter", true, 'paths:\n      - "docs/**"'],
  ["an ignored path", true, "paths-ignore: [docs]"],
  ["a branch filter", false, "branches: [main]"],
])("a check whose workflow has %s is path-filtered: %s", (_, found, to) => {
  expect(pathFiltered(workflows)).not.toContain("title");
  expect(pathFiltered(replaced("pull-request.yml", types, to)).includes("title")).toBe(found);
});

test.each([
  ["job permissions in one word", title, `${title}    permissions: read-all\n`],
  ["a block of job permissions", title, `${title}    permissions:\n      contents: read\n`],
  [
    "the inputs of a manual run",
    "  pull_request:\n",
    "  workflow_dispatch:\n    inputs:\n      title:\n        type: string\n  pull_request:\n",
  ],
])("a workflow with %s is read", (_, from, to) => {
  expect(checkProblems(replaced("pull-request.yml", from, to), "title")).toEqual([]);
});

test.each([
  ["a step", "      - env:\n", "      - continue-on-error: true\n        env:\n"],
  ["a quoted key", "      - env:\n", '      - "continue-on-error": true\n        env:\n'],
  ["a job", title, `${title}    continue-on-error: true\n`],
])("continue-on-error in %s is refused", (_, from, to) => {
  expect(ignoresFailures(replaced("pull-request.yml", from, to)["pull-request.yml"])).toBe(true);
});

test("a comment on continue-on-error is accepted", () => {
  const files = replaced("pull-request.yml", "jobs:\n", "# No continue-on-error.\njobs:\n");
  expect(ignoresFailures(files["pull-request.yml"])).toBe(false);
});

test("a check name is refused in two workflows", () => {
  for (const added of [
    "jobs:\n  title:\n    runs-on: ubuntu-latest\n",
    "jobs:\n  x:\n    name: title\n    runs-on: ubuntu-latest\n",
  ]) {
    const files = replaced("security.yml", "jobs:\n", added);
    expect(duplicateNames(files)).toEqual(["title"]);
    expect(checkProblems(files, "title")).toEqual(["2 jobs report it"]);
  }
});

test.each([
  ["a list of events", `on:\n  pull_request:\n    ${types}\n`, "on: [pull_request]\n"],
  ["an event in flow style", `pull_request:\n    ${types}`, "pull_request: { paths: [docs] }"],
  ["an event with a value", `pull_request:\n    ${types}`, "pull_request: none"],
  ["a list over several lines", types, "types: [opened,\n      synchronize, reopened]"],
  ["quoted types", types, 'types: ["opened"]'],
  ["a quoted key", types, '"paths": [docs]'],
  ["a key with a space before its colon", types, "paths : [docs]"],
  ["a tab", types, `${types}\t`],
  ["a carriage return", types, `${types}\r`],
  ["a comment after a value", types, `${types} # all`],
  ["an anchor", types, "types: &types [opened]"],
  ["an alias", types, "types: *types"],
  ["a tag", types, "types: !!seq [opened]"],
  ["a merge key", types, "<<: *filters"],
  ["another indentation", `    ${types}`, "   types: [opened]"],
  ["a deeper indentation", `    ${types}`, "      types: [opened]"],
  ["a duplicate key", types, `${types}\n    types: [opened]`],
  ["an unknown filter", types, "tags-ignore: [x]"],
  ["an unknown event", "  pull_request:\n", "  pull_request_target:\n"],
  ["an unknown workflow key", "permissions:\n", "defaults:\n"],
  ["an unknown job key", title, `${title}    continue-on-error: true\n`],
  ["a second document", "jobs:\n", "---\njobs:\n"],
  ["a job on one line", title, "  title: { runs-on: ubuntu-latest }\n"],
  ["a job without keys", title, `  other:\n${title}`],
  ["a name from an expression", title, `${title}    name: \${{ github.job }}\n`],
  ["a folded name", title, `${title}    name: >-\n      title\n`],
  ["a name over two lines", title, `${title}    name: title\n      two\n`],
  ["an empty name", title, `${title}    name:\n`],
  ["steps that are not indented", "      - uses: actions", "    - uses: actions"],
])("a workflow with %s is refused, not read", (_, from, to) => {
  expect(() => checkProblems(replaced("pull-request.yml", from, to), "title")).toThrow(
    /^pull-request\.yml: (?:unknown|duplicate|tab|no block)/,
  );
});
