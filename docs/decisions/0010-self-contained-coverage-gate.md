---
status: "accepted"
date: 2026-11-24
decision-makers: Julien Herr
---

# Gate coverage inside CI, without an external service

## Context and Problem Statement

Issue [#93](https://github.com/open-ocpp-stack/ocpp-ts/issues/93) asks for a
coverage gate while the model, the codec and the validation engine are being
developed. It names Codecov, with one status for the changed lines and one for
the whole project. The repository is private, in an organization on the Free
plan, and has no Codecov account. What measures coverage, and what fails when it
drops?

## Decision Drivers

- A missing or broken report fails. It is never green.
- The same commit gets the same verdict every day.
- The gate needs no secret, so that a pull request of a fork or of Dependabot
  gets the same one.
- No code, path or metric is sent to a third party without a decision.
- No universal 100 % and no test written only to reach a figure.
- The published SDK keeps zero runtime dependencies.

## Considered Options

- Thresholds and a changed-lines check inside CI
- Codecov on its free plan, now
- Codecov on a paid plan
- Thresholds only, or no gate

## Decision Outcome

Chosen option: "Thresholds and a changed-lines check inside CI", because it
gives the two signals of the issue today, with neither an account nor a secret.

- **Measure**: `@vitest/coverage-v8` 5.1.0 on `packages/sdk/src`, without the
  generated files. `bun run test:coverage` runs it; `bun run test` stays the
  command for daily work.
- **Project signal**: thresholds in `vite.config.ts` for the codec, the JSON
  Schema engine, the validation and the whole SDK, on lines, branches, functions
  and statements. A threshold is the measured value minus 0.5 point.
- **Patch signal**: `scripts/patch-coverage.mjs` fails below 90 % of the changed
  lines. It refuses a report that is missing, malformed or stale, or that does not
  hold exactly the source files.
- **Guard**: `scripts/coverage-config.test.mjs` refuses what Vitest accepts in
  silence.
- **Report**: CI keeps the lcov file and the summary as an artifact.
- Codecov is left to [#110](https://github.com/open-ocpp-stack/ocpp-ts/issues/110).
  CI holds no inactive upload step in the meantime.

The margin is 0.5 point because on these folders it is one line, or one or two
branches ([table](../coverage.md#thresholds)). One defensive branch then needs no
artificial test, and one untested function is refused.

### Consequences

- Good, because both signals run on every pull request and on `main`.
- Good, because lowering a threshold is a visible change of `vite.config.ts`.
- Bad, because there is no history, no graph and no comment on the pull request.
- Bad, because the script and the thresholds are ours to maintain. A threshold
  does not rise by itself.
- Bad, because the script counts the lines on which a statement starts. A
  branch left untested on a covered line is seen by the thresholds only.
- Bad, because a pull request can change the gate. Only the review of
  `vite.config.ts`, `package.json` (the flags of `test:coverage`), `.github/` and
  `scripts/` prevents it.
- Bad, because nothing requires the job for a merge on this plan
  ([#109](https://github.com/open-ocpp-stack/ocpp-ts/issues/109)).

### Confirmation

- `scripts/patch-coverage.test.mjs` runs the script on fixture repositories.
- `scripts/coverage-config.test.mjs` fails when a threshold matches no source
  file, when the measured files differ from those that the script expects, on an
  unlisted file in a generated folder, when the provider and Vitest have different
  versions, and on an ignore hint.
- Two full runs of one tree gave identical `coverage-summary.json` and
  `lcov.info` files (2026-11-24). The property tests use a fixed seed.
- An untested function of ten lines added to the codec made
  `bun run test:coverage` fail, and the script once committed (2026-11-24).

## Pros and Cons of the Options

### Thresholds and a changed-lines check inside CI

- Good, because it depends on nothing outside of the repository.
- Good, because the failure cases of the report are tested.
- Bad, because of the consequences above.

### Codecov on its free plan, now

- Good, because it shows history and annotates pull requests.
- Bad, because for a private repository the free plan covers one user and gives
  the patch status only
  ([#110](https://github.com/open-ocpp-stack/ocpp-ts/issues/110)).
- Bad, because its GitHub App is installed by hand, and the reports go to a third
  party.

### Codecov on a paid plan

- Good, because it adds the project status.
- Bad, because it is a recurring cost for a signal that the thresholds give.
- Bad, because the reports go to a third party.

### Thresholds only, or no gate

- Good, because there is no script to maintain.
- Bad, because thresholds alone let a change leave all of its few lines untested
  where the margin is wide enough, in `rpc` for example.
- Bad, because without a gate a drop is found at the release.

## More Information

[Coverage](../coverage.md) describes what is measured, the thresholds and how to
read a red gate.

Revisit with #110, when a Codecov account exists.
