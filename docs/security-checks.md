# Security checks

The [Security workflow](../.github/workflows/security.yml) checks the workflows,
the dependencies and the sources of this repository.
[ADR 0009](decisions/0009-project-semgrep-rules-and-offline-dependency-scan.md)
explains the choice of the tools.

## Checks

| Job               | Tool                                                    | Covers                                                             | Required for a merge                             |
| ----------------- | ------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------ |
| `workflow-lint`   | actionlint 1.7.12 with shellcheck 0.12.0, zizmor 1.33.1 | the workflows and the Dependabot configuration in `.github`        | yes                                              |
| `dependency-scan` | osv-scanner 2.8.0                                       | known vulnerabilities and malicious packages of `bun.lock`         | no, its verdict changes without a change of code |
| `sast`            | Semgrep CE 1.190.0                                      | JavaScript and TypeScript code of `packages/sdk/src` and `scripts` | yes                                              |

The names of the required checks are `workflow-lint` and `sast`. The ruleset of `main`
requires them, but the maintainers can
[bypass it](merge-policy.md#what-is-enforced-today): whoever merges looks at them, as
the [merge policy](merge-policy.md) says.

On pull requests, a required check gives the same verdict for the same commit,
unless a download fails: each run installs its pinned tools, shellcheck included,
or pulls the image.

No job has a path filter. GitHub leaves the checks of a workflow skipped by a
path filter
[pending](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax),
which blocks a merge that requires them, and counts a job skipped by a condition
as a
[success](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-jobs-with-conditions).

Each check first has to find a deliberate case, so that a tool that stops
finding anything fails:

| Job               | Deliberate case                                                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflow-lint`   | in `scripts/fixtures/workflow-lint`, a template injection reported by both tools and an unquoted variable reported by shellcheck through actionlint                         |
| `dependency-scan` | two advisories of an old lodash, one exemption that applies and one that has expired, in `scripts/fixtures/dependency-scan`; the tests of `scripts/check_osv_exemptions.py` |
| `sast`            | the `ruleid:` and `ok:` lines beside each rule in `.semgrep`, under the extensions ts, mts, cts, mjs, js and cjs                                                            |

A pull request can change the checks and their fixtures, and the workflow runs
the changed version. Review every change of `.github/`, `.semgrep/`,
`osv-scanner.toml`, `mise.security.toml`, `scripts/check_osv_exemptions.py` and
`scripts/fixtures/` with that in mind. The ruleset requires an approval, which the
maintainers can bypass
([#92](https://github.com/open-ocpp-stack/ocpp-ts/issues/92),
[#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109)).

### When they run

Every job runs on each pull request, on each push to `main`, each Monday at
05:23 UTC, and by hand (`gh workflow run security.yml`).

On pull requests and pushes zizmor is offline, so that a commit keeps its
verdict. Weekly and manual runs give it the token of the job, for the five audits
that it skips without one: `impostor-commit`, `known-vulnerable-actions`,
`ref-confusion`, `ref-version-mismatch` and `stale-action-refs`. The last one
adds nothing here: zizmor 1.33.1 reports its findings under `--persona pedantic`
only.

### Run them locally

```sh
bash .github/check-workflows.sh
bash .github/check-dependencies.sh
bash .github/check-sast.sh
```

- All need jq. `check-workflows.sh` and `check-dependencies.sh` need mise, which
  installs the versions of `mise.security.toml`.
- `check-workflows.sh` gives actionlint the pinned shellcheck, whatever the one of
  the machine, and fails without it: actionlint would skip the `run:` scripts
  and exit 0. pyflakes is off, because actionlint would run the one of the
  machine, if any. Nothing checks a `shell: python` script; there is none today.
- `check-workflows.sh --online` adds the online audits and needs `GH_TOKEN`:
  `GH_TOKEN=$(gh auth token) bash .github/check-workflows.sh --online`. Without
  a token it stops, because zizmor would skip them and exit 0.
- `check-dependencies.sh` needs python3 3.11 or later and unzip. Each run
  downloads the npm database (about 200 MB) to a temporary directory. No
  package name is sent.
- `check-sast.sh` needs Docker. The image takes about 1.7 GB in Docker. After
  the pull the scan has no network.

## Read a red check

| Output                                                                      | Meaning                                       | What to do                                                              |
| --------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------- |
| a finding of actionlint or zizmor in `.github`                              | a workflow is wrong or unsafe                 | fix it, or see [workflow findings](#workflow-findings)                  |
| `actionlint did not report …`, `zizmor did not report …`                    | a linter no longer finds its deliberate case  | look at what changed: the tool, its options, the fixture                |
| `Inline zizmor ignores are refused`, then `path:line:`                      | a comment hides a finding                     | remove it, then see [workflow findings](#workflow-findings)             |
| `Expected shellcheck from …`                                                | the pinned shellcheck is not the one found    | look at `mise.security.toml` and at the installation of mise            |
| `package@version: id summary`, then `osv-scanner exited with 1 on bun.lock` | an advisory matches a package of `bun.lock`   | [triage](#triage) it, even if the pull request did not touch `bun.lock` |
| `osv-scanner.toml: …`                                                       | an exemption has a wrong shape or has expired | fix the dependency, or have a new exemption reviewed                    |
| `osv-scanner exited with` another code, or `did not report …`               | the database is missing or the tool changed   | run again; if it stays, look at the tool and the database               |
| `path:line: rule: message`                                                  | a Semgrep rule matches the code               | change the code, or see [SAST findings](#sast-findings)                 |
| `semgrep reported errors`, `did not scan these files`                       | Semgrep could not read a file                 | its silence proves nothing: make the file readable for it, or update it |
| `The rules … do not match their fixtures`                                   | a rule changed or lost its fixture            | fix the rule or add the missing fixture                                 |
| a download fails                                                            | GitHub or Docker Hub did not answer           | run the job again                                                       |

A weekly run that is red on `main` is triaged like a red pull request.

## Triage

This section is project policy.

### Exposure

The published package has no runtime dependency: `packages/sdk/package.json`
declares no dependency of any kind. Every package of `bun.lock` is a development
dependency. A vulnerable one exposes the CI and the machines of contributors,
not the users of the SDK.

Two cases reach the users and are treated as a runtime vulnerability:

- a finding in `packages/sdk/src`;
- a development dependency whose fault changes the published files, such as the
  compiler.

A finding is reachable when the checks, tests, scripts or build of this
repository run the vulnerable code on data that someone else can control, such
as a pull request or a downloaded file. In doubt, it is reachable.

### Times

The severity is the one of the advisory; an advisory without one counts as high
until someone has assessed it. The time starts when the finding is
first seen.

| Severity                         | Reachable                       | Not reachable |
| -------------------------------- | ------------------------------- | ------------- |
| runtime vulnerability, any level | before the next merge to `main` | 7 days        |
| critical or high                 | before the next merge to `main` | 7 days        |
| medium                           | 7 days                          | 30 days       |
| low                              | 30 days                         | 90 days       |

Within that time, fix the finding or, if there is no fix or the finding does not
apply, have an exemption reviewed. Only the fix itself may merge before a
reachable critical or high finding is fixed.

The OSV database also lists malicious packages (`MAL-…`). Treat one as reachable
and critical: do not install, and change every secret that the machines that
installed it could read.

### Fix

Find what brings the package with `mise exec -- bun why <package>`. Update that
dependency. If no version of it takes the fixed package, add an
[override](https://bun.sh/docs/pm/overrides) to the root `package.json`, and
remove it once it is no longer needed.

### Record

Write in the pull request or the issue that handles the finding:

- the id of the advisory, the package and its version, and what brings it;
- the severity, and why the finding is reachable or not;
- the decision (update, override, exemption), who took it, and the date.

Do not write the details of an unfixed vulnerability of the published package in
a place that is or may become public.

### Exemptions

An exemption is an `[[IgnoredVulns]]` entry of
[`osv-scanner.toml`](../osv-scanner.toml), and nothing else is accepted there:

- `id`: the advisory. Exempting an id also hides its aliases: the CVE id hides
  the GHSA advisory.
- `reason`: why the finding does not affect this repository, or what it waits
  for.
- `effectiveUntil`: a date at most 90 days ahead. The exemption ends at the start
  of that day, in UTC.

A maintainer reviews the pull request that adds it. When it expires,
`dependency-scan` becomes red, even if the advisory is gone: remove the entry, or
renew it with a new date and a new review. Never move the date without looking at
the advisory again.

The scan runs with `--all-vulns`, so it also reports the findings that
osv-scanner would hide as unimportant.

### Workflow findings

Fix the workflow. If the finding is a deliberate choice, add an entry with its
reason to [`.github/zizmor.yml`](../.github/zizmor.yml). There is one today: the
Dependabot cooldown of three days. `check-workflows.sh` refuses the inline
`# zizmor: ignore[…]` comments. The `--no-ignores` option of zizmor would also
drop the `ignore` rules of `.github/zizmor.yml`.

Two other places can hide a finding, and nothing refuses them: the `ignore`
patterns of a `.github/actionlint.yaml` and the `# shellcheck disable=` comments
of a `run:` script. There is none today. In review, refuse one without a comment
that gives its reason.

### SAST findings

Change the code. If the finding is a false positive, narrow the rule and add an
`ok:` line to its fixture. There is no inline exemption: `nosemgrep` comments
have no effect. Never change a fixture only to make a check pass.

## SAST rules

| Rule                    | Scope              | Refuses                                                                                                    |
| ----------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `child-process-exec`    | SDK and scripts    | `exec` and `execSync` of `child_process` with a command that is not a fixed string; their promisified form |
| `child-process-shell`   | SDK and scripts    | a child process with a `shell` option, unless it is `false` or the call is one fixed string                |
| `dynamic-code-eval`     | SDK and scripts    | `eval`                                                                                                     |
| `dynamic-code-function` | SDK and scripts    | `Function` and `new Function`                                                                              |
| `dynamic-code-timer`    | SDK and scripts    | `setTimeout` and `setInterval` with a string: a literal, a template, a concatenation, `String(…)`          |
| `sdk-regexp-from-value` | `packages/sdk/src` | `RegExp` built from anything but a fixed pattern                                                           |
| `sdk-math-random`       | `packages/sdk/src` | `Math.random`                                                                                              |

### Known gaps

The rules match the shapes above. They do not see:

- a `child_process` function reached through an alias (`const run = cp.exec`),
  brackets (`cp["exec"]`), `.default`, `process.getBuiltinModule` or
  `import("node:child_process").then(({ exec }) => …)`;
- `exec` called by another function: `exec.call(null, command)`,
  `[command].forEach(exec)`;
- the `shell` option when the options come from a spread, a parameter or a
  mutation;
- an explicit shell: `spawn("sh", ["-c", command])`;
- `Function`, `RegExp` and `Math` under another name, `Math?.random()` and
  `const { random } = globalThis.Math`;
- `Reflect.construct(Function, …)`;
- the pattern that `text.match(value)`, `text.matchAll(value)` and
  `text.search(value)` build from a string;
- a global object other than the plain names `globalThis`, `window`, `self` and
  `global`: `globalThis?.eval`, `globalThis!.eval`, `globalThis.window.eval`,
  and `(globalThis as any).setTimeout` with a string;
- a string that a timer receives through a parameter or a call
  (`setTimeout(getCode())`), from `value ?? "run()"`, or from a concatenation
  whose only literal is in parentheses (`a + ("b" + c)`) or whose only string is
  `String(a)` (`String(a) + b`);
- `vm`, and code compiled through `.constructor(…)`.

False positives: a local variable with the name of a global object
(`const self = this; self.eval(x)`): rename it. `globalThis.RegExp("^a$")`: write
`RegExp("^a$")`.

Not scanned:

- `packages/sdk/test`, `examples/`, `docs/` and the files at the root;
- any package other than `packages/sdk`: add its sources to
  `.github/check-sast.sh` in the change that creates it;
- Python files, and the shell scripts of `.github`. The shell of the `run:`
  steps of the workflows is checked by shellcheck through actionlint.
  [#121](https://github.com/open-ocpp-stack/ocpp-ts/issues/121) tracks shellcheck
  on `.github/*.sh`.

Six files of the SDK use `export type * from`, which Semgrep 1.190.0 cannot
parse, with or without `as <name>`. Only that error, on that token, is accepted:
Semgrep skips the word `type` and reads the rest of the file.

It cannot parse these either, and the check is red on a file that uses one:

- the variance annotations `in` and `out` of a type parameter;
- `import defer * as ns from "…"`.

This is on purpose: Semgrep can skip code around the error. Write the file
another way, or extend the tolerance in `.github/check-sast.sh` as a reviewed
change that shows what Semgrep skips.

## GitHub features

Read with the GitHub API on 2026-12-27, the day the repository became public. What is
left to decide or to check is in
[#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109).

| Feature                         | State                                                                                                             | What it means                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependabot alerts               | enabled, 0 open alert                                                                                             | the dependency graph holds the direct development dependencies only, so no alert can name another package of `bun.lock`; `dependency-scan` covers every package there                                                                                                                                                   |
| Dependabot security updates     | enabled                                                                                                           | no automatic fix is expected; GitHub [does not support them for Bun](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories)                                                                                                                                    |
| Dependabot version updates      | configured for Bun and GitHub Actions in [`.github/dependabot.yml`](../.github/dependabot.yml)                    | weekly updates, delayed by three days, or seven for npm majors                                                                                                                                                                                                                                                          |
| Code scanning                   | CodeQL default setup: GitHub Actions, Java and Kotlin, JavaScript and TypeScript, Python; default queries, weekly | its first run on `main` finished without an error. Its findings are not compared with the [SAST rules](#sast-rules) yet, and it is not a required check. Its terms are to be read again for the vendored OCA schemas ([ADR 0009](decisions/0009-project-semgrep-rules-and-offline-dependency-scan.md#more-information)) |
| Secret scanning                 | enabled, with push protection                                                                                     | GitHub refuses a push that holds a secret it recognizes. The patterns of no known provider and the validity checks are off                                                                                                                                                                                              |
| Private vulnerability reporting | enabled                                                                                                           | the [security policy](../SECURITY.md) sends reporters to its form                                                                                                                                                                                                                                                       |
| Rulesets and branch protection  | ruleset active on `main`, with a bypass for the maintainers                                                       | see the [merge policy](merge-policy.md#what-is-enforced-today)                                                                                                                                                                                                                                                          |

## Update the tools

Dependabot updates the pinned actions. It does not track the pins below. Look at
them by hand when a check is red because of a tool, and at each release.

| Pin                                            | File                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| actionlint, shellcheck, zizmor and osv-scanner | `mise.security.toml`                                                        |
| Semgrep: version and digest                    | `image` in `.github/check-sast.sh`                                          |
| Node.js and Bun                                | `mise.toml`, `packageManager` in `package.json`, `.github/workflows/ci.yml` |

1. Read the release notes between the two versions.
2. Change the pin. For Semgrep, read the digest with
   `docker buildx imagetools inspect semgrep/semgrep:<version>`. Use the `Digest`
   of the image index, and check that its manifests include `linux/amd64` (CI)
   and `linux/arm64`. Change the tag and the digest together: Docker uses the
   digest and does not compare it with the tag.
3. Run the script of the tool. Its deliberate case must still be found.
4. For Semgrep, check whether `export type * from` is now parsed, and remove its
   tolerance if it is.
5. Update the versions on this page.
