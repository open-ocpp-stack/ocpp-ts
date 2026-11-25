---
status: "accepted"
date: 2026-11-25
decision-makers: Julien Herr
---

# Validate with an in-house JSON Schema subset engine

## Context and Problem Statement

Payload validation ([ADR 0006](0006-strict-validation-and-extension-registries.md))
needs a JSON Schema interpreter for the vendored OCA schemas. Which engine
runs them?

The schemas use only 13 assertions (`type`, `properties`, `required`,
`additionalProperties`, `enum`, `maxLength`, `minimum`, `maximum`,
`multipleOf`, `items`, `minItems`, `maxItems`, `format`) and local
`#/definitions/` references. OCPP 1.6 mixes draft-04 and draft-06 `$schema`
values.

## Decision Drivers

- Zero runtime dependencies, including optional and peer ones.
- No `eval` and no `new Function`, so the SDK runs under a strict CSP and in
  browsers.
- No global state: validators are created per instance (profiles, #24).
- Draft-04 and draft-06 in the same version (1.6).
- Bounded resources and secret-free diagnostics (#39).

## Considered Options

- An in-house engine for the subset the schemas use
- Ajv, including its standalone code generation
- zod `fromJSONSchema`

## Decision Outcome

Chosen option: "An in-house engine for the subset", because it is the only one
that meets the zero-dependency and no-code-generation drivers at once.

The engine lives in `packages/sdk/src/json-schema/` with no public entry
point. It is generic (nothing OCPP) and `scripts/check-boundaries.mjs` forbids
it to import outside its folder, so it can be extracted into a package later.
`createSchemaCompiler` has one cache per instance. An unsupported keyword is
refused at compile time with a `TypeError`. Depth and issue count are bounded
by documented defaults.

### Consequences

- Good, because the package keeps zero runtime dependencies and works under a
  strict CSP.
- Good, because the supported keywords are explicit and a guard fails on any
  other keyword in the vendored schemas.
- Bad, because the maintenance is lasting: string formats, numeric edge
  cases (`multipleOf` with floats, code-point `maxLength`) and performance are
  ours.
- Bad, because `multipleOf` has three numeric limits, apart from its deliberate
  tolerance ([#146](https://github.com/open-ocpp-stack/ocpp-ts/issues/146)
  decides on them before v1.0): from a quotient
  of 2^49 every value passes; a quotient that overflows is refused; and under an
  integer divisor, an integer beyond 2^53 is checked on its binary value, so 1e23
  is refused under 10 and 5. With 0.1, the only divisor of the vendored schemas,
  the first starts at 5.6e13 and the third cannot occur; an extension schema
  (ADR 0006) with a small divisor meets the first sooner, at about 5.6e7 for 1e-7.

### Confirmation

- A subset of the official JSON-Schema-Test-Suite (MIT, pinned at tag
  `Test-JSON-Schema-Acceptance-1.041`, commit
  `245a45abc90190c0bff04d97e6d2b541b4bb9f12`) runs the draft-04 and draft-06
  cases of the supported keywords, and asserts that unsupported groups throw.
  [The pin](#json-schema-test-suite-pin-2026-11-25-87) is older than the
  upstream layout.
- A keyword guard compiles every vendored schema and fails on any keyword the
  engine does not support.
- A boundary rule keeps the module independent of the rest of the SDK.
- A differential test (`packages/sdk/test/json-schema-differential.test.ts`)
  compares the engine's verdicts with Ajv standalone code and fails on any
  disagreement missing from `test/differential/explained.ts`. Ajv is a
  development dependency of the workspace root only.
- A property test (`packages/sdk/test/json-schema-properties.test.ts`) compares
  the same verdicts, with the same accepted disagreements, on seeded random
  payloads and combined mutations: see [property tests](../property-tests.md).

## Pros and Cons of the Options

### An in-house engine for the subset

- Good, because zero dependency, no `eval`, no global state.
- Good, because it handles draft-04 and draft-06 per file.
- Bad, because we own correctness and performance.

### Ajv, including standalone code

- Good, because it is mature and complete.
- Bad, because the default compiler needs `unsafe-eval`.
- Bad, because standalone code generation moves compilation to build time
  but adds generated code to the package and a dev-time dependency chain.
- Bad, because it brings four or more dependencies.

### zod `fromJSONSchema`

- Good, because zod may already be in an application.
- Bad, because the conversion is experimental and does not handle draft-06.
- Bad, because it depends on a global registry.
- Bad, because the SDK would depend on zod at runtime.

## More Information

### Differential test result (2026-11-23, [#74](https://github.com/open-ocpp-stack/ocpp-ts/issues/74))

Outcome: keep the engine. No verdict disagreement is left unexplained on the
corpus compared, listed below. On OCPP payloads of a plausible magnitude under
the vendored schemas, the engine is right wherever the two differ, except for its
deliberate tolerance on `multipleOf`, described below.

Compared with Ajv 8.20.0 standalone code, ajv-draft-04 1.0.0 and ajv-formats
3.0.1 (`full` mode), one Ajv instance per document and per dialect:

- the 387 vendored schemas, each under the draft it declares (56 draft-04, 331
  draft-06), on 120,588 generated instances (39,531 valid, 81,057 invalid).
  Every assertion reachable from a schema's root is violated at least once;
- the 84 schemas derived for OCPP 1.2 and 1.5 (ADR 0008), all draft-04, in the
  same way, on 5,934 generated instances (1,415 valid, 4,519 invalid);
- the groups of the vendored JSON-Schema-Test-Suite the engine supports, in
  both drafts;
- targeted cases run under both drafts: `date-time`, `uri`, code-point
  `maxLength`, fractional `multipleOf`, local `$ref`, recursion and resource
  bounds. Both drafts give the same verdicts;
- the two exchanges recorded between reference implementations
  (`docs/interop/evidence/`), the only payloads here that others produced.

Only the verdict is compared, not the diagnostics. Both sides see values
`JSON.parse` can return.

| Disagreement                                                                         | Accepted by | Settled by                                    |
| ------------------------------------------------------------------------------------ | ----------- | --------------------------------------------- |
| `date-time` with whitespace instead of `T`                                           | Ajv         | engine right, RFC 3339 §5.6                   |
| `date-time` offset `+01` or `+0100`                                                  | Ajv         | engine right, RFC 3339 §5.6                   |
| `date-time` hour 24 or minute 60 with a matching offset                              | Ajv         | engine right, RFC 3339 §5.6                   |
| `date-time` fraction of 15 nines or more                                             | engine      | engine right, RFC 3339 §5.6                   |
| `uri` with an empty path (`http:`)                                                   | engine      | engine right, RFC 3986 §3.3                   |
| `uri` with two `@` or a non-numeric port                                             | Ajv         | engine right, RFC 3986 §3.2                   |
| `uri` with a bracketed host after one slash                                          | Ajv         | engine right, RFC 3986 §3                     |
| `uri` with a leading zero in an embedded IPv4 address                                | Ajv         | engine right, RFC 3986 §3.2.2                 |
| `multipleOf`: exact multiple refused (450000.1 and 0.1)                              | engine      | engine right, exact decimal arithmetic        |
| `multipleOf`: tiny quotient within 1e-10 of 0                                        | Ajv         | engine right, exact decimal arithmetic        |
| `multipleOf`: non-multiple whose quotient overflows                                  | Ajv         | engine right, exact decimal arithmetic        |
| `multipleOf`: non-multiple within the engine's tolerance (44228.99999999999 and 0.1) | engine      | deliberate engine deviation                   |
| `multipleOf`: any value from a quotient of 2^49 (5.6e13 for 0.1)                     | engine      | Ajv right, engine limit                       |
| `multipleOf`: exact multiple whose quotient overflows (1.8e308)                      | Ajv         | Ajv right, engine limit                       |
| `multipleOf`: exact multiple beyond 2^53, integer divisor (1e23 and 10)              | Ajv         | Ajv right, engine limit                       |
| `properties` entry named `__proto__`                                                 | Ajv         | engine right, an ordinary JSON member name    |
| Nesting deeper than `maxDepth`                                                       | Ajv         | engine bound; no vendored schema is that deep |

The `1e23` row was added on 2026-11-25
([#137](https://github.com/open-ocpp-stack/ocpp-ts/issues/137)): the first corpus
had no such value under such a divisor. A targeted case now does.

RFC 3339 §5.6 ends with a note letting an application choose a space separator
for readability. The engine keeps to the grammar's `T`, as it does elsewhere.

The `multipleOf` tolerance is a deliberate deviation, not strict decimal
conformance: the engine accepts a quotient `q` such that
`abs(q - round(q)) <= 4 * Number.EPSILON * abs(q)`. It spares values that are
only inexact because they were computed, such as 44228.99999999999, which is
`64.1 * 230 * 3` in binary floating point and which Ajv refuses under 0.1. It
cannot tell them from other non-multiples as close, such as 1000000.0000000002
under 0.1, which it accepts too, and it widens with the quotient until it
accepts every finite one from 2^49. Ajv's absolute 1e-10, set by this test, is a
tolerance too and not a norm. The instances generated from the vendored schemas
do not meet this deviation; the targeted cases and the reproductions do.

The tolerance is kept. Exact decimal arithmetic would remove it, and the three
engine limits with it, but would refuse 3,595 of the 10,001 values computed as `i * 0.1`.
This run also measured it at about 430 ns instead of 8.5 ns per non-integer check,
with a version that used BigInt for every one of them. A version with a fast path
does not have that cost:
[the decision of 2026-11-25](#multipleof-tolerance-2026-11-25-137) gives its
figures and the reason that remains.

Ajv runs with options that align it with draft-04 and draft-06 semantics,
commented one by one in `test/differential/ajv-reference.ts`. The one that
matters most is `multipleOfPrecision: 10`: its default refuses 3,228 of the
10,001 tenths between 0 and 1000.

Limits: apart from those two exchanges, the corpus is generated, so agreement on
it does not guarantee agreement on every real OCPP message. The generator
mutates one location at a time, and does not support a recursive schema (none
is vendored). Memory safety under hostile input is
[#39](https://github.com/open-ocpp-stack/ocpp-ts/issues/39). The legacy schemas
of [#85](https://github.com/open-ocpp-stack/ocpp-ts/issues/85) enter the corpus
through the schema manifest.

### Performance

Measured with `node scripts/benchmark-json-schema.mjs` after a build.

Node v26.13.1, darwin arm64, Ajv 8.20.0, median of 5 runs.
387 minimal, 387 maximal and 7641 invalid payloads over 387 schemas.
The engine also reads the schemas: 944 KiB (119 KiB gzip) as compact JSON.

| Measure                                      |     In-house engine | Ajv standalone, `allErrors: true` | Ajv standalone, `allErrors: false` |
| -------------------------------------------- | ------------------: | --------------------------------: | ---------------------------------: |
| Code generation, build time                  |                none |                          835.6 ms |                           995.4 ms |
| Compile or load, run time                    |              4.5 ms |                           38.1 ms |                            38.6 ms |
| Retained heap after one use, inputs excluded |            5.75 MiB |                          8.95 MiB |                           8.71 MiB |
| Minimal valid payloads                       |           3,028 k/s |                         8,392 k/s |                          8,407 k/s |
| Maximal valid payloads                       |             434 k/s |                           838 k/s |                            854 k/s |
| Invalid payloads                             |             501 k/s |                           967 k/s |                          1,321 k/s |
| Validator code                               | 27 KiB (8 KiB gzip) |           6426 KiB (507 KiB gzip) |            6334 KiB (496 KiB gzip) |

Ajv validates 1.9 to 2.8 times faster with `allErrors: true`. The engine still
takes about 2 µs per maximal payload, for 27 KiB of code instead of 6.3 MiB. It
reads the schemas, which the package ships anyway.

### Maintenance assessment

|                      | In-house engine                                                                                                         | Ajv standalone                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Keywords             | 13 assertions to own, guarded by tests; others refused at compile time                                                  | all, maintained upstream                                                                  |
| Drafts               | draft-04 and draft-06 behave the same within the subset                                                                 | draft-06 needs its metaschema; draft-04 needs `ajv-draft-04`, last released in 2021       |
| Draft-07             | not accepted; one `$schema` entry as long as no new keyword is used                                                     | default dialect                                                                           |
| Extension registries | compiled at run time from application schemas (ADR 0006)                                                                | impossible without Ajv's compiler at run time, hence `unsafe-eval`                        |
| Shipped code         | 27 KiB                                                                                                                  | 6.3 MiB, plus the `ajv` and `ajv-formats` helpers it requires, as dependencies or bundled |
| Upgrade path         | a new schema edition compiles or is refused with the keyword named                                                      | regenerate and review the generated code at each Ajv or schema change                     |
| Correctness          | a deliberate `multipleOf` tolerance and three limits on large values, reachable by extension schemas; format rules ours | `date-time`, `uri` and `multipleOf` deviations above, some on plausible OCPP values       |

### JSON-Schema-Test-Suite pin (2026-11-25, [#87](https://github.com/open-ocpp-stack/ocpp-ts/issues/87))

Outcome: keep the 33 vendored files (32 test files and the license) at the
pinned commit. They are byte-identical to it.

The tag
[`Test-JSON-Schema-Acceptance-1.041`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/tree/Test-JSON-Schema-Acceptance-1.041)
points to
[`245a45a`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/tree/245a45abc90190c0bff04d97e6d2b541b4bb9f12),
an
[ancestor](https://github.com/json-schema-org/JSON-Schema-Test-Suite/compare/245a45abc90190c0bff04d97e6d2b541b4bb9f12...e2a68a15cd490750fd6b95e604e4054d7d978d1f)
of the default branch `main`, read at
[`e2a68a1`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/tree/e2a68a15cd490750fd6b95e604e4054d7d978d1f)
(2026-11-16). `main` has since replaced the layout:

- the pinned commit has a directory per draft (`tests/draft4/`,
  `tests/draft6/`); `main` has no `tests/` at its root, and one file per topic in
  [`validation/tests/`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/tree/e2a68a15cd490750fd6b95e604e4054d7d978d1f/validation/tests),
  an object whose `tests` member lists the cases;
- a test case applies to every dialect unless its `compatibility` member says
  otherwise
  ([rule](https://github.com/json-schema-org/JSON-Schema-Test-Suite/blob/e2a68a15cd490750fd6b95e604e4054d7d978d1f/validation/README.md#test-case-compatibility)),
  such as `"4,<=2019"` for draft-04 to 2019-09;
- `format` cases move from `optional/format/` to `format-*.json`, and the ones
  that depend on it are tagged `format-assertion` or `format-annotation`, to be
  run only by an implementation with that behavior
  ([rule](https://github.com/json-schema-org/JSON-Schema-Test-Suite/blob/e2a68a15cd490750fd6b95e604e4054d7d978d1f/validation/README.md#test-case-tags));
- `definitions.json` is removed for both drafts
  ([`22e6730`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/commit/22e6730f6faf6f574533d907a70e52e73cc822e5)).

Why the fixtures stay: at the pinned commit the directory selects the draft, so
the test needs no selection of its own. Following `main` means implementing the
`compatibility` and tag rules in the test, and an error there would drop cases
without a failure. It would also lose `definitions.json`, one group per draft,
which the engine refuses at compile time.

Nothing upstream asks for it yet. In a one-off run at `e2a68a1`, limited to the
15 files that replace the vendored ones, the cases with the same schema (leaving
out `$schema`) and instance as a vendored case (352 for draft-04, 363 for
draft-06) have the same verdict, and the engine agrees with every case whose
schema it compiles (287 and 295).

The cost: upstream recommends following
[`main`](https://github.com/json-schema-org/JSON-Schema-Test-Suite/blob/e2a68a15cd490750fd6b95e604e4054d7d978d1f/README.md),
and the cases it adds or corrects after the pin do not run here.

Re-pin when upstream changes the verdict of a vendored case, or adds a draft-04
or draft-06 case that the engine gets wrong; when the subset gains a keyword or
a draft whose cases the pinned commit lacks; or when the commit is no longer
available upstream. A re-pin selects the cases by `compatibility` and tags, and
asserts which ones it selects. It must not lose a draft-04 or draft-06 keyword
covered today.

The suite test compares each file with its digest in the manifest. To check the
tag, then the manifest, against upstream by hand:

```sh
manifest=packages/sdk/test/fixtures/json-schema-test-suite/manifest.json
repository=$(jq -r .repository $manifest)
commit=$(jq -r .commit $manifest)
upstream=$(mktemp -d)
git ls-remote "$repository" "refs/tags/$(jq -r .tag $manifest)^{}" | grep "^$commit"
curl -fsSL "$repository/archive/$commit.tar.gz" | tar -xz --strip-components=1 -C "$upstream"
jq -r '.files | to_entries[] | "\(.value)  \(.key)"' $manifest | (cd "$upstream" && shasum -a 256 -c)
```

`git ls-remote` prints the commit, and `shasum` 33 `OK` lines.

### `multipleOf` tolerance (2026-11-25, [#137](https://github.com/open-ocpp-stack/ocpp-ts/issues/137))

Outcome: keep the tolerance. The engine does not change. The three numeric limits
are not part of this decision: see
[`multipleOf` numeric limits](#multipleof-numeric-limits-2026-11-25-146).

The alternative is exact decimal arithmetic on the shortest decimal that reads
back as the value. It was prototyped with a fast path in binary floating point:
under 0.1, BigInt is only reached from an absolute value of 1e14. The prototype
gave the verdict of the test oracle (`isDecimalMultiple`) on 2,769,949 seeded
checks.

The cost is not the reason. Measured on Node v26.13.1 and Bun 1.4.5, darwin
arm64, on a machine shared with other work, engine of this ADR against
prototype:

| Measure                                                                              |           Engine |        Prototype |
| ------------------------------------------------------------------------------------ | ---------------: | ---------------: |
| 1.6 `SetChargingProfile`, 24 fractional limits, six processes each, Node             |  4.34 to 4.48 µs |  4.27 to 4.46 µs |
| The same, Bun                                                                        |  2.71 to 2.76 µs |  2.74 to 2.89 µs |
| One check through the engine, tenths under 0.1, median of three processes, Node, Bun | 15.1 ns, 15.4 ns | 15.5 ns, 11.8 ns |
| The function alone, where BigInt is reached (123456789012345.5 and up), Node, Bun    |   1.5 ns, 1.4 ns |   231 ns, 174 ns |
| Engine files, built                                                                  |     27,889 bytes |     28,537 bytes |

On the payloads of [Performance](#performance), the same for both, the median
ratio of the throughputs (prototype over engine, Node) is between 0.993 and 1.004
over 20 paired runs, on six sets: minimal, maximal and invalid payloads, for the
387 schemas and for the three that use `multipleOf`. The valid payloads of those
three only hold zeros there, hence the `SetChargingProfile` above. The figures of
2026-11-23 (430 ns instead of 8.5 ns) compared a version that always used BigInt,
in another loop.

The reason is the verdicts. On the ordinary values sampled, the engine gives no
wrong one: it refuses none of the tenths `i / 10` up to 10,000,000 (100,000,001
values) and accepts none of the values `k / 100` up to 10,000 and `k / 1000` up to
1,000 that are not tenths (900,000 and 990,000). It also accepts values that are
only inexact because they were computed, as Ajv mostly does with its 1e-10. Exact
arithmetic would refuse them. Refusals under 0.1:

| Sample                                               | Values | Engine | Exact | Ajv, `multipleOfPrecision: 10` |
| ---------------------------------------------------- | -----: | -----: | ----: | -----------------------------: |
| Power `A * 230 * phases`, A written `i / 10`         |  1,602 |      0 |   116 |                             15 |
| The same, A computed as `i * 0.1`                    |  1,602 |      0 |   604 |                             24 |
| The same, A written `i / 10`, times `(230 * phases)` |  1,602 |      0 |   246 |                             32 |
| `i * 0.1`, i from 0 to 10,000                        | 10,001 |      0 | 3,595 |                              0 |

The 1,602 powers are A from 0 to 80 A in steps of 0.1 A (i from 0 to 800), on one
and three phases, multiplied from left to right unless the row says otherwise.
The number of exact refusals depends on how the sender spells the computation, as
the three rows show.

What keeping it costs: the tolerance accepts non-multiples, such as
1000000.0000000002, 44228.99999999999 and 56000000000000.05 under 0.1, and
56000000.00000005 under 1e-7. Ajv refuses all four.
`packages/sdk/test/json-schema-keywords.test.ts` names them, and
`packages/sdk/test/validation.test.ts` checks a tenth, a computed power and a
non-multiple through `createValidator` in the three 1.6 messages that use
`multipleOf`.

With the prototype, the differential test met no unexplained disagreement with
Ajv either.

`node scripts/measure-multiple-of.mjs`, run after a build, holds the prototype. It
prints the four rows of refusals above, and times the engine against a copy that
runs the prototype: one check through the engine, and the `SetChargingProfile`.
Absolute times depend on the loop and the load: compare the two columns.
Not in it: the seeded checks against the oracle, the two larger samples of
ordinary values, the paired throughput runs, the function alone and the size of
the files.

### `multipleOf` numeric limits (2026-11-25, [#146](https://github.com/open-ocpp-stack/ocpp-ts/issues/146))

Outcome: the three limits stay for now, as defects and not as a choice.
[#146](https://github.com/open-ocpp-stack/ocpp-ts/issues/146) decides on each
before v1.0. The reason for the tolerance does not cover them.

| Limit                                                        | Wrong verdict                                                                                          | Ajv         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ----------- |
| Saturation: from a quotient of 2^49, every finite one passes | accepted, not multiples: 56294995342131.25 under 0.1 and 56294995.35000001 under 1e-7                  | refuses     |
| Overflow: an infinite quotient is refused                    | refused, multiples: 1.8e307 and 1e308 under 0.1, 1e308 under 1e-8                                      | accepts     |
| Unsafe integers: `%` on binary values beyond 2^53            | refused, multiples: 1e23 under 10 and 5; accepted, not a multiple: 1152921504606847000 (2^60) under 16 | accepts all |

They are tolerable until then because of their reach: 0.1 is the only divisor of
the vendored schemas, where saturation starts at 5.6e13, overflow at 1.8e307, and
the third cannot occur. An extension schema chooses its own divisor, so
[validation](../validation.md#multipleof) states them as part of the public
contract. The keyword test names these verdicts apart from those of the tolerance,
and the differential test has one entry for each limit.

A throwaway prototype (22 lines added, 4 removed) checked exactly from a quotient
of 2^49 and for integers beyond 2^53, and kept the tolerance elsewhere. In the
keyword, differential, property and JSON-Schema-Test-Suite tests, the 17 that then
failed record the limits, and no new disagreement with Ajv appeared. It fixed
overflow, saturation and unsafe integers on the values above, and still accepted
56000000000000.05 under 0.1, below the threshold. It also refused values that the
engine accepts because they were computed: of `(2^49 + 1 + i * 1009) * d` for i
from 0 to 99,999, 40,000 under d = 0.1 and 34,192 under d = 1e-7. The trade differs
by limit, hence one decision for each.

### Revisit trigger

An unexplained disagreement in the differential test on a realistic payload, a
keyword or draft outside the subset in a future schema edition, a schema (an
extension with a small divisor, for instance) whose plausible values reach one
of the three `multipleOf` limits, or a measurement showing validation as a
bottleneck reopens this decision.
