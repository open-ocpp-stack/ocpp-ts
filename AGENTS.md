# Repository instructions

Use English for code, documentation and commit messages. Follow
[CONTRIBUTING.md](CONTRIBUTING.md) for DCO, Conventional Commits, Changesets
and Keep a Changelog.

## Specification and planning

Use the [SDK specification](docs/specification/README.md),
[roadmap](ROADMAP.md) and [test plan](docs/testing/test-plan.md) for
requirements, milestone scope and verification evidence. Keep implemented
behavior, proposed APIs and accepted ADRs distinct. When adding evidence,
link reproducible tests or peer runs to the relevant T01–T110 cases.

## Commands

```sh
mise install
mise exec -- bun install --frozen-lockfile --linker isolated
mise exec -- bun run check
mise exec -- bun run test
mise exec -- bun run test:coverage
mise exec -- bun run build
mise exec -- bun run package:verify
```

While iterating, run one test file with `mise exec -- bun run test <path>`
(Vitest, `scripts/*.test.mjs` included; not `node --test`), and
fix formatting that `check` reports with `mise exec -- bun x vp fmt <files>`.

Benchmark the JSON Schema engine by hand after a build (not in CI):
`mise exec -- node scripts/benchmark-json-schema.mjs [runs]` (5 by default), and the
`multipleOf` verdicts with `scripts/measure-multiple-of.mjs [runs]` (3 by default),
and the compatibility rules at their budget with `scripts/measure-compatibility.mjs [runs]`
(5 by default, under Node and Bun), and the SOAP package's `xsd:anyURI` against the
JDK's Xerces with `scripts/measure-anyuri.mjs [samples]` (a JDK on the PATH),
and what a CALL costs a session with `scripts/measure-session.mjs [runs] [dist]`
(5 by default, under Node and Bun; `dist` is another build to compare with).
Measure what the public types cost a consumer's compiler with
`scripts/measure-types.mjs [runs]`: see [compile cost](docs/type-cost.md).
Measure the hot paths, under Node and Bun, before and after a change with
`scripts/benchmark-hot-paths.mjs [rounds] [--baseline <checkout>]`: see
[performance](docs/performance.md).

Import boundaries are checked by `package:verify` only, not by `check` or `test`;
check them alone with `mise exec -- node scripts/check-boundaries.mjs`.

For the runtime and interoperability matrix, see
[docs/interop](docs/interop/README.md#supported-runtime-and-interoperability-matrix);
[package verification](docs/package-boundaries.md#verification) covers the
`package:verify` runtime runs.
A new entry point needs `packages/sdk/package.json` `exports`, `knip.json`
entries, `scripts/verify-package.mjs` (entry points, exports and the exact
tarball allowlist) and `docs/package-boundaries.md` updated together. A new
internal module under `packages/sdk/src/` changes the tarball allowlist only.
Before pushing, run `build` and `package:verify` as well as `check` and `test`:
nothing else catches either.

## Layout

`packages/sdk/src/`: `wire` (OCPP-J codec), `rpc` (session, ports), `testing`
(virtual time, seeded ids), `model` (generated types, action maps),
`validation`, `compatibility` (profiles and rules, see
[rpc](docs/rpc.md#compatibility)), `transports/memory`; each is a public entry
point in `packages/sdk/package.json` `exports`, and `model` and `validation`
also export one subpath per edition (`./model/v16`). `json-schema` is internal
and not exported. `packages/soap` and `packages/trace` are optional packages with the SDK as a peer: the SDK never
imports them, and `packages/trace` imports only its types
([ADR 0025](docs/decisions/0025-optional-trace-package.md)). See [validation](docs/validation.md) for the payload
checks and their error codes, and [wire inspection](docs/wire-inspection.md) for
passive relays.

## Normative sources

For changes to supported editions or schemas, follow
[normative provenance](docs/normative-provenance.md) and verify the
official archive digests before regenerating the capability matrix. From M1,
the repository and the package may carry the official JSON schemas verbatim
(`packages/sdk/schemas/`, checked against its manifest) and types generated
from them without their `description` text. Keep source archives,
specification PDFs and WSDLs out of the repository and the package, and never
edit, format or lint the vendored schemas. The repository and the package also
carry the 1.2 and 1.5 JSON schemas this project derives from the pinned WSDLs
(`packages/sdk/derived-schemas/`, not OCA files): never hand-edit them,
regenerate them with
`python3 scripts/derive-legacy-schemas.py --archive-dir <dir> --write`. Inspect
`packages/sdk/schemas/`, `packages/sdk/derived-schemas/` and
`packages/sdk/src/model/generated/` with `wc`, `head` or `grep`; do not read
them whole. After changing `normative/` or the schemas, regenerate with
`mise exec -- node scripts/generate-model.mjs --write` (`check` runs `--check`).

Take OCPP-J frame rules and error codes from the pinned sources, cited by
section as in `docs/ocpp-j-codec.md`, never from memory; OCPP 1.6 keeps the
spellings `FormationViolation` and `OccurenceConstraintViolation`.

Before claiming normative behavior, cite the pinned OCA edition, section and
errata. See [reference sources](docs/reference-sources.md) for what mirrors,
guides and proposals may be used for, and how to label vendor behavior,
implementation policy and unverified interpretation.

## TypeScript

Follow the [TypeScript rules](CONTRIBUTING.md#typescript). Before proposing a refactoring
of the generic types, a lint rule or a compiler option, look for it in the
[audit](docs/research/typescript-api-audit.md): it may have been measured and refused.

## Tests

Add a focused regression test for behavior changes, and positive and negative
type tests for public API changes. Type tests are `packages/sdk/test/*.types.ts`,
compiled by `check` (not `test`), with negative cases as
`// @ts-expect-error <reason>`. Review generated diffs and run the
[reference interop replay](docs/interop/README.md) for changes to the harness.
`interop.yml` runs the SDK against the pinned peers by itself when its paths
change (transports, RPC, wire, dependencies, packaging, pins, harness; see
[continuous verification](docs/interop/README.md#continuous-verification)); by hand, once it is on
`main`, with `gh workflow run interop.yml --ref <branch>`.
Run `gh workflow run deep.yml --ref <branch>` (reference replay without the SDK,
normative sources, derived schemas) on the top branch of a change to the codec,
session or schemas.

`json-schema-differential.test.ts` compares the JSON Schema engine with Ajv.
Settle a new disagreement by fixing the engine, or by a narrow entry in
`packages/sdk/test/differential/explained.ts` with its rule and a reproduction.
The `multipleOf` tolerance is deliberate (ADR 0004), and its three numeric limits
are not (#146): change neither in passing.
A keyword added to the engine also goes into `ASSERTIONS` (with its mutations in
`replacements`) or `NEUTRAL` in `packages/sdk/test/differential/instances.ts`.
Keep relative imports out of that file and `ajv-reference.ts`: the benchmark
loads both under Node. The OCPP schema comparisons of
`json-schema-differential.test.ts` run up to about 20 times slower inside a full
run on a loaded machine, so they carry their own 60 s timeout
(`SCHEMA_COMPARISON_TIMEOUT`, #220): keep it rather than dropping mutations,
and do not raise the global timeout.

[Property tests](docs/property-tests.md) explains how to replay a failure. CI runs
`test:coverage` and checks the changed lines: see [coverage](docs/coverage.md).
[Security checks](docs/security-checks.md) run locally with
`.github/check-workflows.sh`, `check-sast.sh` and `check-dependencies.sh`.

## Merging

Follow the [merge policy](docs/merge-policy.md): the maintainers can bypass the ruleset
of `main`, so the owner (`juherr`) reviews, until the first distributable version, and the merger
looks at the [required checks](docs/merge-policy.md#interim-policy). Merge by squash. The job
`title` requires a pull request title that is a Conventional Commit header, without
its number. Update a branch by rebase. Never push to `main` or rewrite it.
The squash message keeps every commit body: when a later commit corrects an
earlier body, reword that commit before the last push, or merge with a message
that drops the wrong claim and keeps every trailer.
A new or renamed CI job: `.github/rulesets/main.json` (applied by hand after the merge) and
`scripts/ruleset.test.mjs`.

## Architecture

Keep model and RPC free of SOAP and XML implementation code and dependencies,
and keep SOAP/XML dependencies outside the JSON installation path. Generated SOAP
payload types (data contracts, types only) may live in the model
([ADR 0020](docs/decisions/0020-binding-aware-payload-contracts.md)). Keep SDK runtime independent of simulator code and
toolkit independent of the viewer. Follow the
[session API decision record](docs/decisions/0001-functional-session-api.md) for session semantics
and stabilization criteria. Expected failures are `Result` values
(`{ ok: false, error }`), never thrown; only programmer errors throw (ADR 0001).
A valid wire frame is not a valid typed message:
the session must never hand application code (call results, `onCall`/`onSend`
handlers) a value its public type excludes; check both directions when
changing one.

## Conventions

Record architecture decisions as MADR 4.0.0 records in `docs/decisions/`
(`NNNN-title.md`, listed in its `README.md`), with the options considered.
Name milestone branches `m<milestone>/<issue>-<slug>` (e.g. `m1/16-codec`); a
stacked PR targets the branch below it and its prose body says « Stacked on #n ».
