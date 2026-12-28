# Property tests

Nine test files check properties on random values with
[fast-check](https://fast-check.dev). They complement the deterministic tests
and do not replace them. fast-check is a root development dependency only.

A generator is never an oracle. The payloads are judged by comparing two
validators, the frames by the rules of the [codec page](ocpp-j-codec.md),
transcribed into the tests and not imported from the codec, the sessions by a
model that reads the texts on the links, and the compatibility rules by a session without
rules and the validator of its offer.

## What they compare

`packages/sdk/test/json-schema-properties.test.ts` gives the same random JSON to
the in-house engine and to Ajv standalone code, for every vendored and derived
schema. The values lean towards valid, or are mutated in up to four places, or
are arbitrary JSON. One run in five picks a keyword of the version first, then
mutates one node that carries it: each keyword must be, at least once per
version, the only issue of an instance. Both validators must give the same valid
or invalid verdict. The only accepted disagreements are the `EXPLAINED` entries of
`packages/sdk/test/differential/explained.ts`, shared with the
[differential test](decisions/0004-in-house-json-schema-subset-engine.md).

`packages/sdk/test/wire-properties.test.ts` checks the codec, for each OCPP-J
version:

- a valid frame of any kind survives encode then decode. The generated frames
  differ from their [JSON projection](ocpp-j-codec.md#json-projection) by `-0`
  only, which is written `0`. The text itself is not compared;
- a valid frame decodes from JSON texts written without the encoder;
- a frame with one known fault is refused on decode and on encode, with the
  reason the codec page documents;
- no generated text makes the decoder throw;
- the encoder refuses a value that JSON would alter.

`packages/sdk/test/wire-projection-properties.test.ts` gives the encoder atypical
objects, for each OCPP-J version: if it accepts a frame, the text decodes, in the
same version, to the frame's [JSON projection](ocpp-j-codec.md#json-projection).
It starts from a valid frame, or from one with an edited element or element count,
and transforms the frame itself, its elements, what they hold, or all of these
(`packages/sdk/test/wire-atypical.ts`): null prototypes, array subclasses, stable
and unstable getters and Proxies, hidden properties, shared references, `toJSON`
methods, throwing reads, holes, cycles and foreign prototypes. The expected
projection is built next to these objects, without the encoder. An unstable value
counts for its first read, and a second read fails the property. A frame may be
refused only as its projection is, or for a transformation that the codec page
refuses, and always with a documented reason. What the session keeps of an accepted
frame, in place of the text read back, must be what `JSON.parse` gives of this text: the
same values and order, ordinary prototypes and properties, and no object held twice.
Every transformation must be met with each pair of a frame kind (as drawn, before any
edit) and a verdict on the projection, accepted or refused, and with each pair of a
place (one it applies to, or all of them at once) and a verdict; kinds and places are
not crossed. An edit can only break the envelope, so in the elements or in what they
hold, the refused verdict stops at the envelope: the walk that reads the members of the
transformed containers never starts. A test per transformation, on fixed containers,
requires that what it counts as transformed can be observed.

`packages/sdk/test/testing-seeded-ids.test.ts` checks the seeded ids of `/testing`:
a seed gives one sequence, the ids of a sequence are distinct and have the shape of
a UUID v4, and two seeds share no id. The last check only covers the pairs drawn.

`packages/sdk/test/session-properties.test.ts` (T52) plays random scenarios through
the public API, for each OCPP-J version, on virtual time and seeded ids: the two
endpoints call each other, and a 2.1 station sends, over up to two memory links at
once and any number of successive ones, under two station identities. Replies come
from the handlers, or from a peer that answers early, late, twice, on another
connection or to nobody. Texts are lost, delayed, duplicated or refused. CALLs are canceled, aborted
or time out, and links end. Most scenarios also draw low handler bounds (in flight,
past their deadline, outlived their connection, per identity and in all) and a handler
deadline. `packages/sdk/test/session-scenarios.ts` checks, after
each burst of actions and once everything has ended: one outcome per operation, which
does not change and which its state and the texts agree with; a success is the first
reply, on its connection, to its own request; one CALL in flight per connection and
direction, in submission order; no id and no CALL, SEND or CALLRESULT text used twice; nothing carried to
another connection; and exactly the timers the model needs. A handler runs only below
every bound, a message is refused only at the bound that its `overload` event names, a
handler expires at its deadline unless it or its connection ended first, and each reply
answers a CALL that its session refused or whose handler ended or expired; once everything
has ended, each of those CALLs has its reply when its connection was still open. The
model counts the handlers that outlived their connection, and those running on the other
connections, by identity, and the orphaned ones of every identity in all: it predicts
whether the bound of an identity or the bound in all refuses a message. A full run must
meet a refusal at the bound in all that the handlers of another identity cause, and a
handler that runs while the handlers of both identities on its other connections, together,
would reach the bound of one identity. Message ids
are distinct by identity only, so the peer replies on a connection to the CALLs of its
identity only. The numbers of
the events of a session increase, and each text handed over has its event. A full run must
meet each outcome the scenarios can give, each bound and the handler deadline. The scenarios worth keeping are the
`retained` ones of the same file, played from each side. Another test plays the
scenarios of fixed seeds twice and requires the same events and texts.
A memory link takes a text at once: a write that lasts is not met here, but in
`packages/sdk/test/rpc-outbound.test.ts`.

`packages/sdk/test/session-compatibility-properties.test.ts` (T68) gives the same random
DataTransfer request to three sessions, for each OCPP-J version: without rules, in `audit` and
in `apply`. The payloads lean towards those that a rule changes, and go 100,000 levels deep.
`audit` must answer and hand over what the first session does. `apply` must hand over
only what the validator accepts. A payload that the validator accepts goes through unchanged, with
no event.
One that it refuses is answered as by the first session, unless the rules make it valid: what
is handed over is then what the capture of the offer gets as `normalized`, and its `original` is
what was received. A full run
must meet each of these cases.

`packages/sdk/test/session-validation.test.ts` gives random 1.6 Reset requests, valid
or not, to a station: its handler must get exactly those that the validator accepts, and
nothing else. The requests are arbitrary objects or close to the schema, and a full
run must meet both verdicts.

`packages/sdk/test/invariants.test.ts` checks the
[SDK invariant](specification/README.md#sdk-invariants) « Compatibility per peer », for
each OCPP-J version: one CSMS takes two to five connections, each with the policy of
the offer or its own override in strict, `audit` or `apply`, and the requests of every
connection arrive in a random order. Each request is answered, and observed, as the
policy of its own connection alone says.

## Reproducibility

The seed is fixed (97), and the run count is the only bound of a property:

| Property                                                        | Default runs             |
| --------------------------------------------------------------- | ------------------------ |
| Verdicts, one property per version                              | 40 per schema on average |
| Each malformed frame refusal, per version                       | 750                      |
| Round trip, decode, never throw and altered values, per version | 3,000                    |
| Atypical frames, per version                                    | 5,000                    |
| Each property of the seeded ids                                 | 1,000                    |
| Uses of the sessions, per version                               | 2,000                    |
| Requests with compatibility rules, per version                  | 500                      |
| Requests that reach a 1.6 handler                               | 300                      |
| Policies of the connections of one endpoint, per version        | 25                       |

| Variable                | Value                                                        |
| ----------------------- | ------------------------------------------------------------ |
| `OCPP_TS_PROPERTY_SEED` | a 32-bit signed integer                                      |
| `OCPP_TS_PROPERTY_PATH` | integers separated by `:`, as reported; needs the seed       |
| `OCPP_TS_PROPERTY_RUNS` | 1 to 10,000,000, the run count of every property that is run |

A malformed value, or a path without its seed, fails the tests. With a path or a
run count, the tests no longer require every schema, keyword, frame kind and
transformation to be met, nor every outcome of the sessions and of the rules, nor
both verdicts of the handler.

## Reading and replaying a failure

This is the report of a codec changed on purpose to accept message ids of 37
characters, without the hint, the stacks and the cause:

```text
Error: refuse a malformed message id on OCPP 1.6
Property failed after 33 tests
{ seed: 97, path: "32:0:0:0:0:0" }
Counterexample: [[3,"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",{}],{"space":"","escaped":false}]
Shrunk 5 time(s)

Got AssertionError: expected { ok: true, …(2) } to strictly equal { ok: false, …(2) }

Replay:
OCPP_TS_PROPERTY_SEED=97 OCPP_TS_PROPERTY_PATH=32:0:0:0:0:0 mise exec -- bun run test packages/sdk/test/wire-properties.test.ts -t "refuse a malformed message id on OCPP 1.6"
```

`Got` is the error of the property on the shrunk counterexample. It is also the
cause, which Vitest prints below (« Caused by ») with its stack and its diff.

The counterexample is already shrunk. The last line can be pasted at the root of
the repository. It starts at this value, and a path that still fails reports it
again. When the value passes, fast-check goes on: with the next values of that
shrinking step for a path with a `:`, or with the next random values, up to the
run count, for a single number. `OCPP_TS_PROPERTY_RUNS=1` bounds the latter to
one value and has no effect on a path with a `:`.

- Keep `-t`. A path belongs to one property. Others run an unrelated value for
  it, or fail with « Unable to replay, got wrong path ».
- Check that one test ran. A `-t` that matches nothing skips every test and
  exits 0: the summary says `73 skipped (73)`, without `passed` or `failed`.
- Compare the counterexample of a red replay with the reported one. Another value
  means that the reported one now passes, and a later one fails.
- A replay that passes means that neither the reported value nor the ones that
  follow fail: the defect is gone, or the values are no longer the same. The seed
  and path hold for the generators and the fast-check version that reported them.

## Keeping a counterexample

A seed is not a regression test. Write the shrunk value as a minimal
deterministic test, then fix:

- engine wrong: a targeted case in `json-schema-differential.test.ts` or a test
  in the engine's own `json-schema*.test.ts` files;
- Ajv wrong: a reproduction in the narrowest `EXPLAINED` entry, with the RFC rule
  that settles it, and negative values under « explained formats » in
  `json-schema-differential.test.ts`. The entry is reviewed like an engine
  change. Never widen one just to make a run pass;
- codec wrong: a case in `wire-decode.test.ts` or `wire-encode.test.ts`;
- session wrong: a scenario in `retained` (`session-properties.test.ts`), and a case in
  `rpc-outbound.test.ts` or a `session-*.test.ts` file;
- compatibility rules wrong: a case in a `session-compatibility-*.test.ts` file or in
  `compatibility-apply.test.ts`.

The first one kept is `http://@:0.0.0.0`, in `uri-invalid-authority`.

## More seeds and runs

```sh
OCPP_TS_PROPERTY_SEED=12345 OCPP_TS_PROPERTY_RUNS=20000 mise exec -- bun run test packages/sdk/test/json-schema-properties.test.ts packages/sdk/test/wire-properties.test.ts packages/sdk/test/wire-projection-properties.test.ts
```

The first two files took 52 s on a loaded development machine, and the third 8 s. A test above 60 s fails on
Vitest's timeout even without a counterexample; its run is not cut short. Prefer
several seeds to one very long run, or raise `PROPERTY_TEST_TIMEOUT` in
`property-settings.ts` locally.

## CI

The `bun run test:coverage` step of the `sdk` job in `.github/workflows/ci.yml`
runs these files under coverage, with the defaults and without a random seed. Its
test timeout of 30 s does not apply to them: they set their own,
`PROPERTY_TEST_TIMEOUT`. Bun only starts Vitest, which runs on Node.js, so these
tests do not run on Bun. Bun runs the packed SDK in `package:verify`
([package boundaries](package-boundaries.md)).

The budget is 30 s for all these files together, in CI, under coverage and as the
sum of their times. On 2026-11-25, with the defaults, the three files took 12.7 to
27.4 s in 12 jobs (#132 to #134 and #138), and the first two alone took 14.7 to
23.3 s in 4 jobs (#130 and #131). The sessions were not measured in CI yet: without coverage,
they take about 2 s on a development machine. Nor were the compatibility rules: they take
about 1.3 s there. Compare several jobs before changing a number of runs. Fewer runs of the third file are not safe: at 2,000, two seeds left one of
its cases unseen.
