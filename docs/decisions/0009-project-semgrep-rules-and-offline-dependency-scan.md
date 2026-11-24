---
status: "accepted"
date: 2026-11-24
decision-makers: Julien Herr
---

# Scan with project Semgrep rules and an offline OSV database

## Context and Problem Statement

Issue [#94](https://github.com/open-ocpp-stack/ocpp-ts/issues/94) asks for
static analysis (SAST), dependency and workflow checks. The repository is
private and belongs to an organization on the Free plan. GitHub code scanning
answers 403 there: "Advanced Security must be enabled for this repository to
use code scanning." Which tools run the checks, and which of them block a
merge?

## Decision Drivers

- The licence of each tool and rule allows its use in CI on this repository
  today, and the publication of this repository later.
- No code, package name or metric is sent to a third party.
- A required check gives a commit the same verdict every day.
- The published SDK keeps zero runtime dependencies.
- A check that stops finding anything fails.

## Considered Options

For static analysis:

- CodeQL
- Semgrep CE with the rules of its registry
- Semgrep CE with rules written for this repository
- The existing oxlint run only

For dependencies:

- Dependabot alerts only
- osv-scanner with a downloaded database, next to Dependabot

## Decision Outcome

Chosen options: "Semgrep CE with rules written for this repository", because
the licence of CodeQL excludes this repository and the licence of the registry
rules does not allow us to distribute them; and "osv-scanner with a downloaded
database, next to Dependabot", because Dependabot sees the direct dependencies
only.

- **Semgrep** 1.186.0 runs from an image pinned by digest, without network and
  with metrics off. The rules are in `.semgrep/`. There is no inline exemption
  (`--disable-nosem`): a false positive is a rule to narrow.
- **osv-scanner** 2.7.1 downloads the whole npm database, then matches
  `bun.lock` offline. An exemption is an `[[IgnoredVulns]]` entry of
  `osv-scanner.toml`, with a reason and an end at most 90 days ahead.
- **actionlint** 1.7.12, with **shellcheck** 0.11.0 for the `run:` scripts, and
  **zizmor** 1.32.0 check the workflows. They run offline on pull requests and on
  `main`. The audits of zizmor that need a GitHub token run weekly and by hand.
  An ignore of zizmor is an entry of `.github/zizmor.yml` with its reason: inline
  ignores are refused.
- `workflow-lint` and `sast` are meant to be required for a merge.
  `dependency-scan` is not: its verdict changes with the database, without a
  change of code, so a new advisory would block every pull request.
- The tools are pinned in `mise.security.toml`, so that the `sdk` job does not
  install them. They are not npm dependencies of the workspace or of the SDK.
- There is no Renovate. The pins that Dependabot does not track are few, and
  they are updated by hand.

### Consequences

- Good, because the checks need no paid plan and send no code or package name.
- Good, because the rules are ours and can be published with the repository.
- Good, because each check must find a deliberate case before its silence
  counts.
- Bad, because seven rules cover the code shapes they describe and nothing else.
  An alias of `exec`, for example, is missed
  ([known gaps](../security-checks.md#known-gaps)).
- Bad, because the rules and the pins are ours to maintain.
- Bad, because nothing enforces the required checks on this plan
  ([#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109)).
- Bad, because a pull request can change the checks and their fixtures. Only
  the review of `.github/`, `.semgrep/` and `osv-scanner.toml` prevents it.

### Confirmation

- `.github/check-sast.sh` requires each rule to match its fixtures under every
  extension, and each source file to be scanned without error.
- `.github/check-dependencies.sh` requires osv-scanner to report two known
  advisories, to apply an exemption to its own advisory only, and to ignore an
  expired exemption.
- `.github/check-workflows.sh` requires actionlint and zizmor to report a
  deliberate template injection, and actionlint to report an unquoted variable
  with the pinned shellcheck. It refuses inline zizmor ignores.
- `scripts/check_osv_exemptions.py` refuses an exemption of another shape, and
  `scripts/test_check_osv_exemptions.py` tests it.

## Pros and Cons of the Options

### CodeQL

- Good, because it is GitHub's own analysis, with maintained queries.
- Bad, because its
  [terms](https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md)
  do not allow it here. They grant, "only with an Open Source Codebase": "If the
  Open Source Codebase is hosted and maintained on GitHub.com, generate CodeQL
  databases for or during automated analysis, CI, or CD." They forbid "To
  otherwise or in any other context generate any CodeQL database for or during
  automated analysis, CI or CD" and "To otherwise or in any other context use the
  Software in connection with any codebase that is not an Open Source Codebase
  (e.g., code in a private repo in GitHub)". These restrictions do not apply under
  "a paid customer license for GitHub Advanced Security".

### Semgrep CE with the rules of its registry

- Good, because there are many rules, maintained by others.
- Bad, because the
  [Semgrep Rules License](https://semgrep.dev/legal/rules-license/) v1.0 says:
  "You may use the rules only for your own internal business purposes. This
  license does not allow you to distribute the rules, or to make them available
  to others as a service." A copy in this repository would be distributed the
  day the repository becomes public.
- Bad, because using them from the registry, which the licence allows for
  internal business purposes, needs the network at each run, and the verdict of
  a commit could change with the registry.

### Semgrep CE with rules written for this repository

- Good, because it runs without network and gives a commit the same verdict
  every day.
- Good, because the rules state what the project refuses: dynamic code, child
  processes with a shell, and, in the SDK, patterns built from values and
  `Math.random`.
- Bad, because coverage grows only when someone writes a rule and its fixture.

### The existing oxlint run only

`vp check` runs oxlint 1.94.0 with its default rules.

- Good, because there is nothing to add.
- Bad, because it does not block. On a file with `eval`, `new Function`, a
  string passed to `setTimeout`, `child_process.exec`, `new RegExp` of a value
  and `Math.random`, it reported `eval` only, as a warning, and `vp check`
  exited 0. Other rules, such as `no-new-func`, exist but are not enabled.

### Dependabot alerts only

- Good, because they are already enabled and need no CI time.
- Bad, because the dependency graph of the repository holds 11 npm packages,
  the direct development dependencies, where `bun.lock` holds 334 packages
  (2026-11-24). An alert about another package is not possible.

### osv-scanner with a downloaded database, next to Dependabot

- Good, because it reads every package of `bun.lock`.
- Good, because the download of the database is its only use of the network.
- Bad, because each run downloads about 200 MB.
- Bad, because it knows published advisories only, and does not know whether
  the vulnerable code is reached.

## More Information

[Security checks](../security-checks.md) describes the checks, the triage
policy, the exemptions and the state of the GitHub features.

Revisit when the repository becomes public or gets GitHub Advanced Security: the
terms of CodeQL then allow it. They define an open source codebase as "a codebase
that is released under an OSI-approved License". The original code is under
Apache-2.0, but the vendored OCA schemas are not
([ADR 0003](0003-vendored-oca-schemas-and-generated-types.md)): read the terms
again then.
[#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109) tracks it, with
the enforcement of the required checks.
