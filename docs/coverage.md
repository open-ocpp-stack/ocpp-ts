# Coverage

`mise exec -- bun run test:coverage` runs all the tests and measures the sources
of the SDK. CI runs it instead of `bun run test`, then checks the changed lines.
[ADR 0010](decisions/0010-self-contained-coverage-gate.md) explains the choice.
The default timeout of a test is 30 seconds there instead of 5, because the longest
differential test took up to 3.7 s under coverage on a development machine. The
property tests set their own timeout.

## What is measured

Every `.ts` file of `packages/sdk/src` and `packages/soap/src`, imported by a test
or not, except `packages/sdk/src/model/generated/`, `packages/sdk/src/validation/generated/`
and `packages/soap/src/generated/`. Another folder named `generated` is
measured. Not measured:

- `scripts/`: most of them run in child processes, which Vitest does not measure
  by default (`coverage.autoAttachSubprocess` is `false`). Their tests stay the
  only check;
- the generated types and catalogs, which `scripts/coverage-config.test.mjs` lists:
  another file in these three folders is refused;
- the vendored and derived schemas;
- `examples/` and the tests.

A file that holds only types is measured, and counts zero lines.

The two gates do not count the same things:

| Gate          | Where                        | Counts                                                         |
| ------------- | ---------------------------- | -------------------------------------------------------------- |
| thresholds    | `vite.config.ts`             | lines, branches, functions, statements of a folder or of all   |
| changed lines | `scripts/patch-coverage.mjs` | at least 90 % of the changed lines on which a statement starts |

For the second one, the other lines of a statement written on several lines do
not count, and a line with an untested branch counts as covered. The thresholds
see that branch.

## Thresholds

A threshold is the percentage that Vitest reports, truncated to two decimals, minus
0.5 point. The counts were measured on 2026-11-24, on Linux in CI and on macOS, and
are the same on both. "Margin" is how many more can be uncovered
before the gate is red, in code of today's size.

| Scope         | Metric     | Measured  | %     | Threshold | Margin |
| ------------- | ---------- | --------- | ----- | --------- | ------ |
| `wire`        | lines      | 216/216   | 100   | 99.5      | 1      |
|               | branches   | 222/222   | 100   | 99.5      | 1      |
|               | functions  | 29/29     | 100   | 99.5      | 0      |
|               | statements | 247/247   | 100   | 99.5      | 1      |
| `json-schema` | lines      | 360/360   | 100   | 99.5      | 1      |
|               | branches   | 398/405   | 98.27 | 97.77     | 2      |
|               | functions  | 62/62     | 100   | 99.5      | 0      |
|               | statements | 402/406   | 99.01 | 98.51     | 2      |
| `validation`  | lines      | 251/252   | 99.6  | 99.1      | 1      |
|               | branches   | 206/208   | 99.03 | 98.53     | 1      |
|               | functions  | 55/55     | 100   | 99.5      | 0      |
|               | statements | 258/259   | 99.61 | 99.11     | 1      |
| all           | lines      | 963/970   | 99.27 | 98.77     | 4      |
|               | branches   | 928/950   | 97.68 | 97.18     | 4      |
|               | functions  | 182/182   | 100   | 99.5      | 0      |
|               | statements | 1059/1076 | 98.42 | 97.92     | 5      |

"All" includes the three folders. The margin grows with the code: from 200
functions on, a threshold of 99.5 lets one untested function pass.

- **Raise** a threshold when the measured value has risen: take the new value
  minus 0.5 point, and update this table.
- **Lower** one only in the pull request that needs it, as a reviewed change of
  `vite.config.ts` that states its reason. Do not write a test that checks nothing
  only to keep a figure.

What hides code is refused in `packages/sdk/src` and `packages/soap/src`, where it would hide it from both
gates: the comments (`v8 ignore`, `c8 ignore`, `istanbul ignore`,
`node:coverage`, an inline `sourceMappingURL`) and the word `vitest`, because the
report drops a block under `import.meta.vitest`.

## Run it locally

```sh
mise exec -- bun run test:coverage
git fetch origin main
mise exec -- node scripts/patch-coverage.mjs origin/main
```

The second check compares commits: commit the changes of `packages/sdk/src` and `packages/soap/src` first,
then run the tests again if they changed. The report is in `coverage/`, which Git
ignores; open `coverage/lcov-report/index.html` to see the lines.

## Read a red gate

| Output                                                      | Meaning and what to do                                                                                                                                         |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Coverage for … does not meet … threshold`                  | code lost its tests or came without: test it, or see [Thresholds](#thresholds)                                                                                 |
| `n/m changed lines covered`, then `path:line`               | test the listed lines                                                                                                                                          |
| `cannot read the lcov report`, after a failed test          | a failed test leaves no report; fix the test. The upload step is red too                                                                                       |
| `does not contain`, `what is not a source file at HEAD`     | the scope of the report changed: see `coverage` in `vite.config.ts`                                                                                            |
| `stale lcov report`, `uncommitted changes`                  | commit, then run `test:coverage` again                                                                                                                         |
| `holds a lone CR, U+2028 or U+2029`                         | JavaScript ends a line there and Git does not, so the line numbers differ: write the escape (`\r`, `\u2028`, `\u2029`) in the string, and LF or CRLF line ends |
| `HEAD is not the merge of the pull request`                 | the job checked out something else: see [In CI](#in-ci)                                                                                                        |
| `is not a commit`, `nothing to compare`, or a usage message | the base is missing or useless: see [In CI](#in-ci)                                                                                                            |
| `scripts/coverage-config.test.mjs`                          | the configuration no longer measures what it should, or `@vitest/coverage-v8` and Vitest differ: update it together with vite-plus                             |

Dependabot ignores `@vitest/coverage-v8`, whose own latest version can be ahead of
the Vitest inside vite-plus. A pull request that brings a vite-plus with another
Vitest is red on that last test until `@vitest/coverage-v8` is updated in it.

## In CI

The `sdk` job runs both gates on pull requests and on pushes to `main`. A red
threshold does not skip the changed-lines check, nor the upload.

- **Pull request**: the job checks out the merge of the pull request with its
  base. The script compares that merge with its first parent, the base it was
  made with, so only the lines of the pull request count. The base commit of the
  event is not used: it can be older. If the commit checked out is not a merge, the
  step is red.
- **Re-run**: it uses
  [the same commit](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)
  of the merge, hence the same first parent, even if the base branch moved. Push or
  rebase to measure against the new one.
- **Forks and Dependabot**: the gates and the upload use no secret. See
  [Forks and Dependabot](merge-policy.md#forks-and-dependabot) for who approves the runs
  of a fork.
- **Push to `main`**: the base is the commit before the push. After a forced push
  that commit can be gone, and for a new branch it is all zeros. The script refuses
  both: the job is red. Run `patch-coverage.mjs` by hand with the right base.

The ruleset of `main` requires this job, but the maintainers can bypass it: whoever
merges looks at it (see the [merge policy](merge-policy.md)).

### The report

The artifact `coverage` of the run holds `lcov.info` and `coverage-summary.json`:
`gh run download <run id> --name coverage`. It is kept 14 days, long enough for a
review, because storage counts against the plan of the organization. A re-run
replaces it. Any older one can be made again from its commit.

There is no Codecov upload:
[ADR 0010](decisions/0010-self-contained-coverage-gate.md) gives the reasons, and
[#110](https://github.com/open-ocpp-stack/ocpp-ts/issues/110) tracks it.
