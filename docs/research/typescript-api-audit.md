# Audit of the TypeScript API (M4.5)

The evidence and the decisions of the quality gate between M4 and M5
([epic #399](https://github.com/open-ocpp-stack/ocpp-ts/issues/399)). The audit started on
`82a2209` and was completed on `cbc3001`, on 2026-12-25. The owner approved all the
decisions below on the same day.

The audit found two defects in the published types, both in declarations and neither at
run time: the brands of the sessions and offers lost their types in the packed package
([#407](https://github.com/open-ocpp-stack/ocpp-ts/pull/407)), and an application could not
emit declarations for an offer with vendor actions
([#408](https://github.com/open-ocpp-stack/ocpp-ts/pull/408)). No decision changes the
protocol, a normative source or the functional shape of the API.

Outcomes: **keep** as it is, **fix** before M5, **defer** to a linked issue, **reject**.

## Type soundness (#400, #161)

| Observation                                      | Evidence                                                                                                                                                                                                                              | Outcome                                                                                                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brands of sessions, offers and endpoints         | Declared `private`, they lost their types in the `.d.ts` files: the packed package accepted programs that the sources refuse.                                                                                                         | **Fix**, [#407](https://github.com/open-ocpp-stack/ocpp-ts/pull/407): `protected`, and `package:verify` compiles the type tests against the packed declarations                                         |
| `HasUnion`, `OneAction`, `Single`, `NamedVendor` | [Mutations](#mutations-of-the-type-machinery): each removal turns type tests red.                                                                                                                                                     | **Keep**                                                                                                                                                                                                |
| `Unsettled`, `Narrowed`, `NoOtherKey`            | Same, 4 to 22 errors.                                                                                                                                                                                                                 | **Keep**                                                                                                                                                                                                |
| `NoInfer` and `const` type parameters            | Five of them can go without a red test. They are redundant in these positions, and harmless.                                                                                                                                          | **Keep**: a removal gains nothing measurable                                                                                                                                                            |
| Variance of the brands                           | Making a brand covariant gives 60 to 104 errors. Semgrep 1.186.0 and 1.190.0 both fail to parse `in` and `out`.                                                                                                                       | **Reject** the annotations ([#161](https://github.com/open-ocpp-stack/ocpp-ts/issues/161)): the type tests hold the inferred variance, and [security checks](../security-checks.md) documents the limit |
| Internal assertions                              | 173 `as`, 46 `!` and 4 `any` in the sources without the generated files. The ones at a trust boundary follow a validation, an authorization or an erasure of a type parameter. No unsound one was found by reading; that is no proof. | **Keep**, with a [rule for new ones](../../CONTRIBUTING.md#typescript)                                                                                                                                  |
| Correlation of version, binding, role and action | Existing negative tests: `session-actions`, `negotiated-sessions`, `session-vendor-actions`, `on-calls`, `soap-payloads`, `send-payload` and `call-result-error` (`packages/sdk/test/*.types.ts`).                                    | **Keep**                                                                                                                                                                                                |

### Mutations of the type machinery

Each mechanism was replaced by its simpler form in `packages/sdk/src/rpc`, then
`tsc --noEmit` was run with TypeScript 7.1.2 on `cbc3001`.

| Mutation                                          | Errors |
| ------------------------------------------------- | -----: |
| `OneAction` gives `unknown`                       |      5 |
| `Single` gives its argument                       |      3 |
| Vendor names no longer have to be settled         |      4 |
| A vendor name may be registered twice             |      2 |
| `Unsettled` gives `never`                         |     22 |
| `Unsettled` without its function                  |      4 |
| `VendorAction` with covariant payloads            |      1 |
| `Narrowed` gives its argument                     |     16 |
| `NoOtherKey` gives `unknown`                      |      7 |
| `SessionBrand` covariant                          |    104 |
| `OfferBrand` covariant                            |     70 |
| `EndpointBrand` without its offers                |     60 |
| `onCall` without `NoInfer` on its handler         |      2 |
| `OfferOptions` without `NoInfer` on its version   |      1 |
| `createStation` without `const`                   |      1 |
| `call` without `NoInfer` on its request           |      0 |
| Functions without `NoInfer` on the session's type |      0 |
| Functions without `const` on the session's type   |      0 |
| Functions without `const` on the action's type    |      0 |
| `defineOffer` without `const` on the version      |      0 |

## Use of the API (#401)

Small programs shaped like the simulator, the TCK and the gateway were compiled against
the packed package.

| Observation                             | Evidence                                                                                                                     | Outcome                                                                                                                     |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Handler map written outside `onCalls`   | It lost its literals and its contextual types, because `CallHandlers` was internal.                                          | **Fix**, [#408](https://github.com/open-ocpp-stack/ocpp-ts/pull/408): `CallHandlers` is public                              |
| Generic wrapper around `call`           | It needed types derived from `typeof call`.                                                                                  | **Fix**, #408: `OutgoingAction`, `CallArguments` and `CallResult`                                                           |
| Session of several versions             | The error said "not assignable to `never`".                                                                                  | **Fix**, #408: the error says to narrow the session first                                                                   |
| Refused response of a handler           | A misspelt property can compile. The peer got `InternalError`, and the `handler-error` event did not name the field.         | **Fix**, [#409](https://github.com/open-ocpp-stack/ocpp-ts/pull/409): the event carries the failure, without payload values |
| Refusal of union actions and sessions   | Accepting them lets the payload of one action go with another. A `switch` narrows, and one handler map serves 2.0.1 and 2.1. | **Keep**                                                                                                                    |
| A correlated request object             | It would be a second way to do what a `switch` does.                                                                         | **Reject**                                                                                                                  |
| Functions rather than classes, `Result` | No program needed a cast on them.                                                                                            | **Keep**                                                                                                                    |

## Generated models (#402)

About 12,000 payloads were derived from the schemas of 1.2 to 2.1: a valid one, then one
change at a time. Each was compiled against the generated type and given to the validator.

| Observation                                                                | Evidence                                                                                     | Outcome                                                                                                                                                 |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required, unknown, null and misplaced properties, primitives, enumerations | The types and the validator agree on every rule of structure. No generator defect was found. | **Keep**                                                                                                                                                |
| Lengths, formats, bounds, `multipleOf`, item counts                        | The types accept them, the validator refuses them. This is intentional.                      | **Fix**: [documented](../validation.md#what-the-types-do-not-check)                                                                                     |
| Arrays with `minItems`                                                     | A non-empty tuple type refuses the result of `.map()`.                                       | **Reject**, then reversed by [#431](https://github.com/open-ocpp-stack/ocpp-ts/issues/431): `NonEmpty<T>`, with `isNonEmpty` for the result of `.map()` |
| Generation, provenance and `$ref` reuse                                    | `check` regenerates and compares every output.                                               | **Keep**                                                                                                                                                |

The first consumer reversed one of these decisions. Checking 386 types of OCPP CP Simulator
against the models ([#431](https://github.com/open-ocpp-stack/ocpp-ts/issues/431)) showed that
it types `minItems` 1 as a non-empty tuple, as the OCPP-S types of the SDK do since
[#348](https://github.com/open-ocpp-stack/ocpp-ts/issues/348). An empty list is refused at
run time in both; the types now say so on both bindings. The objection above is answered by a
type guard, not by a cast: [building a payload](../validation.md#building-a-payload).

## Vendor extensions (#403, #147)

| Observation                                           | Evidence                                                                                                                                                   | Outcome                                                                                                              |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Payload types declared by hand beside a JSON schema   | A type that contradicts its schema compiles: a handler typed `number` was given a string.                                                                  | **Fix**: [the trust contract is documented](../validation.md#the-types-of-an-extension-are-a-declaration) and tested |
| Typed codecs that tie the type to the schema          | They need a new API, and no consumer asks for it yet.                                                                                                      | **Defer** after v1, [#147](https://github.com/open-ocpp-stack/ocpp-ts/issues/147)                                    |
| Direction of a vendor action                          | A program calls on the wrong side, and the session refuses it at run time. Explicit type arguments on `defineAction` prevent keeping the `routes` literal. | **Defer** with #147                                                                                                  |
| Zod, TypeBox or another schema library in the package | The integrator keeps the choice, and the core has no runtime dependency.                                                                                   | **Reject**                                                                                                           |

## Published packages (#404, #164)

| Observation                            | Evidence                                                                                                                                            | Outcome                                                                                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VendorAction` not exported            | An application that exports an offer with vendor actions fails to emit its declarations (TS2742, TS2883, TS4023).                                   | **Fix**, #408                                                                                                                                     |
| No documented minimum of TypeScript    | 5.7.3, 5.9.3, 6 and 7 compile without `skipLibCheck`, with NodeNext and Bundler. 5.4.5 and 5.6.3 need `skipLibCheck`; 5.0 to 5.2 have no `NoInfer`. | **Fix**, [#410](https://github.com/open-ocpp-stack/ocpp-ts/pull/410): 5.7, tested                                                                 |
| SOAP package checked with one compiler | TypeScript 7 and NodeNext only.                                                                                                                     | **Fix**, #410: the three versions, both resolutions                                                                                               |
| Compile cost                           | An application adds about 0.1 s with TypeScript 7 and 0.6 s with TypeScript 6 to an empty file.                                                     | **Fix**, [#412](https://github.com/open-ocpp-stack/ocpp-ts/pull/412): a script and a baseline, without a CI threshold. The cost does not block M5 |
| Snapshot of the exported names         | 1,349 exports over 26 entry points, listed in about a second.                                                                                       | **Defer** to M6, [#41](https://github.com/open-ocpp-stack/ocpp-ts/issues/41), when the API settles. API Extractor was not tried                   |
| CommonJS and browsers                  | No requirement.                                                                                                                                     | **Reject**: outside this gate                                                                                                                     |

## Checks (#405)

| Candidate                                                                                  | Evidence                                                                                                                         | Outcome                                                                                             |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `no-floating-promises`, `no-misused-promises`, `await-thenable`                            | None in the sources, one in a script, 16 in tests, all on purpose. Planted bugs are found. About 1 s.                            | **Fix**, [#411](https://github.com/open-ocpp-stack/ocpp-ts/pull/411); the last two are off in tests |
| `noImplicitReturns`, `noImplicitOverride`, `noUnusedLocals`, `allowUnreachableCode: false` | No error.                                                                                                                        | **Fix**, #411                                                                                       |
| `no-unsafe-*`, `no-non-null-assertion`, `only-throw-error`, `switch-exhaustiveness-check`  | No defect among the reports read. The noisiest gave 159, 67 and 46.                                                              | **Reject**                                                                                          |
| `no-unnecessary-type-assertion`                                                            | 6 reports in the sources and 36 elsewhere, all of style.                                                                         | **Reject**                                                                                          |
| `noFallthroughCasesInSwitch`, `noUnusedParameters`                                         | No error in the SDK's sources, and no defect that they would have found.                                                         | **Reject** for now: free to add with a first case                                                   |
| `isolatedDeclarations`, `erasableSyntaxOnly`, `noPropertyAccessFromIndexSignature`         | 39, 15 and 19 errors in the sources, without a gain for a consumer.                                                              | **Reject**                                                                                          |
| `expectTypeOf` for type tests                                                              | The `*.types.ts` files run with TypeScript 7 and 6, on the sources and on the packed package. A second system would repeat them. | **Reject**                                                                                          |
| Rules for contributors                                                                     | None were written.                                                                                                               | **Fix**: [CONTRIBUTING](../../CONTRIBUTING.md#typescript)                                           |

## Limits

- GitHub Actions starts no job on this repository at the moment, for a billing reason. The
  results come from local runs, on Linux with Node.js 26.15.1 and Bun 1.5.0. They are no
  green CI.
- The trial scripts (mutations, derived payloads, lint trials) are not in the repository.
  The commands and files named above are enough to repeat each result.
- The conditions of the M4 publication are unchanged: a CI run on the released commit, and
  the OCA's written answer on redistribution. This gate waives neither.
