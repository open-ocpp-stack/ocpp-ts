# Validation

`/validation` checks OCPP-J messages of one version, strictly by default
(`formats: "ignore"` is the one opt-in, see [Strictness](#strictness)). It returns the
OCPP error code a receiver would answer with; it sends nothing. Answering a
CALL, a CALLRESULT or a SEND is the job of a [session](rpc.md).

## Three layers

A receiver applies them in this order and stops at the first failure.

| Order | Layer           | API                                      | Checks                                                                        |
| ----- | --------------- | ---------------------------------------- | ----------------------------------------------------------------------------- |
| 1     | Parse validity  | version-aware codec (#16)                | JSON text, frame shape, message type, message id                              |
| 2     | Authorization   | `authorizeAction(input)`                 | action known to the version, on this binding, in this frame, from this sender |
| 3     | Schema validity | `createValidator(options).validate(...)` | payload against the version's JSON schema                                     |

The schemas of 1.6, 2.0.1 and 2.1 are the vendored OCA ones. Those of 1.2 and 1.5
are derived by this project: see [OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md).

Authorization reads the action catalog only: no payload, no schema. Schema
validity reads the payload only: it does not know who sent it. It checks the
payload against its schema and stops there if the schema refuses it. Then come
the [specification divergences](#specification-divergences) of OCPP 1.2 and 1.5,
then the DataTransfer `data`, [decoded](#json-in-the-data-of-ocpp-16) first when
its registration asks for it on OCPP 1.6, and the CustomData
[extensions](#extensions).

## Contracts

| Call                                    | Returns                              | Throws                                                                                                                                                                                                                                            |
| --------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorizeAction(input, options?)`      | `Result<void, AuthorizationFailure>` | `TypeError`: non-string action, unknown version, frame or role, a binding the version does not have, `send` before 2.1, a refused registered action                                                                                               |
| `validator.validate(a, k, p, context?)` | `Result<void, ValidationFailure>`    | `TypeError`: non-string action, unknown kind, `send` before 2.1, malformed `context`                                                                                                                                                              |
| `validator.safeParse(a, k, p)`          | `Result<payload, ValidationFailure>` | same as `validate`                                                                                                                                                                                                                                |
| `validator.parse(a, k, p)`              | the payload, unchanged and typed     | same, plus `ValidationError` (carries `.failure`) when invalid                                                                                                                                                                                    |
| `createValidator(options)`              | a frozen `Validator`                 | `TypeError`: schema set of another version, limit not a positive integer, `formats` neither `"check"` nor `"ignore"`, a refused extension (see Extensions), a refused `specificationDivergences` level, malformed `divergences` in the schema set |

- An unknown action is a failure, never a throw: any string is accepted as an
  action, `toString` and `__proto__` included.
- `validate` and `safeParse` never throw for JSON data, that is any value
  `JSON.parse` can return. A payload built in code with a throwing getter or a
  `Proxy` can still throw while it is read.
- A `null` payload is refused by a policy of the SDK, strict validation, and not by a rule of OCPP.
  J16 §4.2.1 and §4.2.2, and P4 §4.1.5, allow both `null` and `{}` for a message without a payload
  and only recommend `{}`; the schemas, which the validators apply, describe an object. Its category is `structure`, like that of any payload that is
  not an object, and its code that of a [session](rpc.md#answers): `FormationViolation` on
  1.6, `ProtocolError` on 2.x. A [passive observer](wire-inspection.md#validating-the-payloads)
  validates `payload ?? {}`.
- `failure.code` is the code of the first diagnostic.
- On OCPP 1.2 and 1.5, a success of `validate` or `safeParse` may also carry
  `warnings` (see [Specification divergences](#specification-divergences)).
- On OCPP 1.6, a success of `validate` or `safeParse` for a DataTransfer may also
  carry `decodedData` (see [JSON in the `data` of OCPP 1.6](#json-in-the-data-of-ocpp-16)).

### What the types do not check

The generated types describe the structure of a payload: its properties, which are
required, their primitives and enumerations. They do not describe values. These rules are
checked at run time only, by the validator and by a session on every payload:

- lengths (`maxLength`), numeric bounds and `multipleOf`;
- formats such as `date-time` and `uri`: they are `string`;
- the number of items, beyond the first one: a list whose schema has `minItems` 1 is a
  [non-empty tuple](#building-a-payload), and nothing says a `maxItems`;
- integers: they are `number`.

A payload that compiles can still be refused. TypeScript also lets a variable with
properties of its own pass where a type has none of them; the validator refuses these where
the schema is closed.

### Building a payload

The payload types are deeply `readonly`: a payload is not changed once it is given or
received. `/model` has three helpers to build one step by step, without a cast:

- `Draft<T>` is `T`, writable at every depth. A complete draft is assignable to `T`.
- `NonEmpty<T>` is `readonly [T, ...T[]]`, the type of a list that needs an item, on OCPP-J as
  on [OCPP-S](soap.md#payload-types). In a draft, it is created with its first item, then takes `push`.
- `isNonEmpty(items)` narrows a list whose length the compiler does not know, such as the
  result of `map` or `filter`. What to do of an empty one, often to leave an optional list
  out, is the application's choice.

```ts
import { isNonEmpty } from "@open-ocpp-stack/ocpp-ts/model";
import type { Draft, RequestOf } from "@open-ocpp-stack/ocpp-ts/model";

type TransactionEvent = RequestOf<"2.0.1", "TransactionEvent">;

export function transactionUpdate(powers: readonly number[], charging: boolean): TransactionEvent {
  const timestamp = "2026-01-01T00:00:00Z";
  const event: Draft<TransactionEvent> = {
    eventType: "Updated",
    timestamp,
    triggerReason: "MeterValuePeriodic",
    seqNo: 1,
    transactionInfo: { transactionId: "tx-1" },
  };
  if (charging) event.transactionInfo.chargingState = "Charging";

  // `map` gives a list that may be empty; `sampledValue` needs an item.
  const sampledValue = powers.map((value) => ({ value }));
  if (isNonEmpty(sampledValue)) {
    event.meterValue = [{ timestamp, sampledValue }];
    event.meterValue.push({ timestamp, sampledValue: [{ value: 0 }] });
  }
  return event;
}

// 2 meter values
console.log(transactionUpdate([7200, 7400], true).meterValue?.length, "meter values");
```

These types help the construction, and are no lasting guarantee. A `Draft` of a non-empty list can still
be emptied by `pop()` or `splice()`, with no compile error, and what `isNonEmpty` has checked holds
only until the list changes. The validation at run time is what checks a payload: a session
validates each one that it sends, and `validate` one that goes elsewhere.

A payload without properties, such as the request of `Heartbeat` on 1.6, is `{ readonly [key:
string]: never }`: a closed object that admits none. `{}` and a `Record<string, never>` are
assignable to it. An `interface Empty {}` of the application is not, since a value of that
type may hold any property: use the type of the action, `RequestOf<"1.6", "Heartbeat">`.

A list written in a variable without a type, `const data = [reading]`, is inferred as an
array that may be empty. Give the variable its type, or write the list in place.

## Error codes

Sources: J16 = OCPP-J 1.6 §4.2.3 Table 7; P4-201 = OCPP 2.0.1 Part 4 §4.3
Table 8; P4-21 = OCPP 2.1 Part 4 §4.3 Table 9. The standard defines the codes
and a one-line meaning each; it never maps a schema keyword or an
authorization failure to a code. « Not specified » marks a mapping that is
this SDK's choice, read from the code's meaning; each has its reason
[below](#why-these-codes).

OCPP 1.2 and 1.5 have the error codes of 1.6, by the choice of
[ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md#frames): no
pinned source defines JSON error codes for them. The 1.6 column of the table
below applies to them.

| Category                | Engine keywords                                         | 1.6                            | 2.0.1 and 2.1                   | Mapping                                                |
| ----------------------- | ------------------------------------------------------- | ------------------------------ | ------------------------------- | ------------------------------------------------------ |
| `structure`             | `additionalProperties`, `type` of the payload itself    | `FormationViolation`           | `ProtocolError`                 | the tables' wording, « not conform the PDU structure » |
| `occurrence`            | `required`, `minItems`, `maxItems`                      | `OccurenceConstraintViolation` | `OccurrenceConstraintViolation` | not specified                                          |
| `type`                  | `type` of a field, `format`                             | `TypeConstraintViolation`      | `TypeConstraintViolation`       | not specified                                          |
| `value`                 | `enum`, `maxLength`, `minimum`, `maximum`, `multipleOf` | `PropertyConstraintViolation`  | `PropertyConstraintViolation`   | not specified                                          |
| `limit`                 | `maxDepth`, `maxIssues` (engine bounds)                 | `GenericError`                 | `GenericError`                  | not specified                                          |
| `unknown-action`        | no schema / not in the catalog                          | `NotImplemented`               | `NotImplemented`                | not specified (« not known by receiver »)              |
| `binding-not-supported` | known action that SOAP does not carry                   | `NotSupported`                 | not reported                    | not specified (« recognized but not supported »)       |
| `wrong-frame`           | known action, no route of that frame                    | `NotSupported`                 | `NotSupported`                  | not specified (« recognized but not supported »)       |
| `direction-not-allowed` | known route kind, not from this sender to this receiver | `NotSupported`                 | `NotSupported`                  | not specified (« recognized but not supported »)       |

- `binding-not-supported` is an OCPP-J code like the others, for an action refused
  on SOAP: which SOAP fault answers it is not decided here.
- 1.6 keeps the misspellings `FormationViolation` and
  `OccurenceConstraintViolation` on the wire (1.6 errata sheet §5.1, §5.2).
- 2.x tables also list `FormatViolation`, `RpcFrameworkError`,
  `InternalError` and `SecurityError`, which belong to the codec or the
  application, and `MessageTypeNotSupported`, deprecated by the 2026-11 errata
  (2.0.1 errata §4.2, 2.1 errata §4.3). The validator never returns them.
  2.1 examples answer an invalid response with `FormatViolation`; see the
  note under Malformed messages.
- An engine keyword missing from the table falls back to `limit`.
- `dataEncoding` is not an engine keyword: it reports a 1.6 DataTransfer `data`
  that [cannot be decoded](#json-in-the-data-of-ocpp-16), with the category `value`.
- `not` is not an engine keyword either: it reports, at `/data` with the
  category `occurrence`, the `data` of a 1.6 DataTransfer `UnknownVendorId`
  response, which OCPP 1.6 core §4.3 says SHALL not be present.
- The tables are data in `packages/sdk/src/validation/codes.ts`, one row per
  version.

### Why these codes

No text settles these mappings, and the tests of the certification do not either: OCPP
2.0.1 and 2.1 Part 6 name none of the codes of the validator. Implementations do not agree
(read on 2026-12-25, SteVe `853e413`, CitrineOS `4fd7599`, mobilityhouse/ocpp `636562e`,
ocpp-rpc `9a8ef4a`):

| What is wrong         | SteVe                         | CitrineOS                                             | mobilityhouse/ocpp        | ocpp-rpc                       |
| --------------------- | ----------------------------- | ----------------------------------------------------- | ------------------------- | ------------------------------ |
| Missing property      | `PropertyConstraintViolation` | `FormationViolation` on 1.6, `FormatViolation` on 2.x | `ProtocolError`           | `OccurenceConstraintViolation` |
| Additional property   | accepted                      | the same                                              | `FormatViolation`         | `PropertyConstraintViolation`  |
| Wrong type of a field | `PropertyConstraintViolation` | the same                                              | `TypeConstraintViolation` | `TypeConstraintViolation`      |
| Text too long         | `PropertyConstraintViolation` | the same                                              | `TypeConstraintViolation` | `FormatViolation`              |

A peer therefore cannot rely on the exact code, and neither should an application. The SDK
follows the one-line meanings of the tables:

| Mapping                                                   | Reason                                                                                                                                                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `additionalProperties` → `structure`                      | The PDU has no such field: « not conform the PDU structure » is `FormationViolation` in J16 and `ProtocolError` in P4. `FormatViolation` of 2.x is « syntactically incorrect », and the JSON is correct.                   |
| `type` of the payload → `structure`                       | A payload that is `null`, an array or a scalar has no field at all to be of a wrong type. The code is that of the codec for an array or a scalar (row 8 of its [decisions](ocpp-j-codec.md#decoder-decisions)).            |
| `required` → `occurrence`                                 | A required field has the cardinality 1..1 in Part 2, and occurs zero times: « at least one of the fields violates occurrence constraints ».                                                                                |
| `minItems`, `maxItems` → `occurrence`                     | They are the cardinality of a list, such as 1..\*. P2-201 B06.FR.16, B08.FR.17 and N06.FR.06 give this code for a list with more elements than the station allows.                                                         |
| `type` of a field → `type`                                | The table's own example: « "somestring": 12 ».                                                                                                                                                                             |
| `format` → `type`                                         | The only formats are `date-time` and `uri`: `dateTime` is a primitive data type of OCPP, so a text that is no date breaks a data type, not a range of values.                                                              |
| `enum` → `value`                                          | « at least one field contains an invalid value ». The 1.6 errata sheet asks for `PropertyConstraintViolation` when `chargingRateUnit` is neither `A` nor `W` (§3.24, and §3.38 for any enumeration of a charging profile). |
| `maxLength`, `minimum`, `maximum`, `multipleOf` → `value` | The field has its data type, and a value outside what its description allows. `TypeConstraintViolation` would also be read from `CiString20Type`, a type with a length; the SDK keeps one code for every bound of a value. |
| `limit` → `GenericError`                                  | The engine stopped before the verdict: the payload is not known to break a rule, and no code says so. « Any other error not covered by the more specific error codes ».                                                    |
| `unknown-action` → `NotImplemented`                       | « Requested Action is not known by receiver ».                                                                                                                                                                             |
| The three others → `NotSupported`                         | « Requested Action is recognized but not supported by the receiver »: the action exists, and this receiver does not take it on this binding, in this frame or from this role.                                              |

## Malformed messages

What the standard asks of a receiver whose message is parsed but invalid.

| Case                    | 1.6                                          | 2.0.1                                                                   | 2.1                                          |
| ----------------------- | -------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| Schema-invalid request  | CALLERROR, code by table (errata sheet §3.3) | « SHALL » CALLERROR (§4.1.7, FR.03) versus « allowed to drop » (§4.2.3) | as 2.0.1                                     |
| Schema-invalid response | not specified                                | not specified                                                           | CALLRESULTERROR (FR.06), code by table [^fv] |
| Schema-invalid SEND     | no SEND                                      | no SEND                                                                 | no answer: a SEND is never answered (§4.2.4) |

The validator returns the code in every case; whether to answer, drop or
ignore is decided by a [session](rpc.md#answers). It answers an invalid request,
drops an invalid SEND, and settles the call of an invalid response, which it
answers on 2.1 with one CALLRESULTERROR when it is the
[first reply](rpc.md#invalid-responses) to its call.

[^fv]:
    P4-21 §4.2.5 (diagram) and a P2-21 use case (local cost, tariff in
    `AuthorizeResponse`) answer an invalid response with a CALLRESULTERROR
    carrying `FormatViolation` (or `InternalError` in the use case). These
    are examples, not a mapping: the validator returns the code of the
    Error codes table, and the « not specified » mappings stand.

## Bindings

`authorizeAction` takes the `binding` the frame travels on, `json` by default. The
versions before 2.0 also have `soap`; `soap` with 2.0.1 or 2.1 does not compile and
throws a `TypeError`.

- 1.2 and 1.5 have the same actions on both bindings. 1.6 has 39 on JSON and 28 on
  SOAP: the Security Whitepaper covers OCPP 1.6-J only (§1.4,
  [ADR 0007](decisions/0007-ocpp-16-security-whitepaper-in-the-16-catalog.md)). Its 11
  actions are refused on 1.6 SOAP as `binding-not-supported`, in both directions, and
  `GetLog` from a CSMS still passes on 1.6 JSON.
- Every action that SOAP carries has the same routes as on JSON. No SEND travels over
  SOAP: no version with a SOAP binding has one.
- A registered action is JSON-only (implementation policy): on SOAP it is refused as
  `binding-not-supported`.
- The types take the binding too, with the same default: `ActionName<"1.6", "soap">`,
  `CallAction<"1.6", "csms", "soap">`, `SendAction<"2.1", "station", "json">`. A union of
  versions or bindings gives the actions of all its valid pairs.
- `actionCatalog` lists the JSON actions. Schema validity does not depend on the
  binding: `createValidator` knows none, and checks JSON payloads.

## Strictness

- No version conversion: a 2.0.1 validator knows no 2.1 action, and
  `authorizeAction` refuses an action of another version as `unknown-action`.
- No lenient admission: a payload is checked as received, with no type
  coercion and no property the schema forbids. Leaving formats unchecked, below,
  relaxes no other rule. `createValidator` takes no
  compatibility profile: only sessions run
  [their rules](rpc.md#compatibility), on every version a session has.
- A 1.2 or 1.5 JSON session runs the profiles of its offer or its connection,
  as the later versions do. The rename of the `values` of the GIR 1.5 page to
  `value` is the one rule allowed above signed SampledValues
  ([corrections the protection blocks](rpc.md#corrections-the-protection-blocks)).
  No function that the package exports runs rules outside a session: an
  application renames the property itself before it calls a 1.5 validator.
- [`multipleOf`](#multipleof) is the exception: it has a deliberate tolerance and three
  numeric limits.
- Formats are checked by default. `createValidator({ ..., formats: "ignore" })`
  leaves every `format` keyword (`date-time`, `uri`) unevaluated, in the normative
  schemas, in those of the extension registries and in the specification
  divergence rules, and judges the payload on
  every other rule, with the same diagnostics and codes (#476). It is for a
  consumer that observes a peer rather than refusing it, such as a test tool
  that must see what a CSMS does after a malformed date. The option is on the
  public `/validation` entry because it relaxes no protocol rule of a session:
  an offer's validator always checks formats, and `defineOffer` takes no such
  option. A consumer that needs both levels creates two validators. A format the
  engine does not know is still refused when the schema is compiled.

## `multipleOf`

`multipleOf` is not checked in exact decimal arithmetic. It applies to the numbers
that `JSON.parse` returns, in binary floating point. The vendored schemas use it in
1.6 only, always with 0.1, for `limit` and `minChargingRate` in `SetChargingProfile`,
`RemoteStartTransaction` and the `GetCompositeSchedule` response. An
[extension](#extensions) schema gets the same check with the divisor it declares.

**Tolerance.** Unless the value and the divisor are both integers, the value passes
when its quotient `q = value / divisor` is within `4 * Number.EPSILON * abs(q)` of an
integer. This is deliberate
([ADR 0004](decisions/0004-in-house-json-schema-subset-engine.md#multipleof-tolerance-2026-11-25-137)):
it accepts a value that is only inexact because it was computed.

| Value under 0.1                                 | Verdict                                                  |
| ----------------------------------------------- | -------------------------------------------------------- |
| 44229.1                                         | accepted                                                 |
| 44228.99999999999, computed as 64.1 \* 230 \* 3 | accepted                                                 |
| 1000000.0000000002                              | accepted: the check cannot tell it from a computed value |
| 44228.95                                        | refused, category `value`                                |

The tolerance grows with the quotient. An application that needs exact decimal
multiples checks them itself.

**Numeric limits.** These are known defects, not a choice.
[#146](https://github.com/open-ocpp-stack/ocpp-ts/issues/146) decides on them before
v1.0, so do not rely on these verdicts.

| Limit           | Applies to                                                             | Verdict                                                                                       | Under 0.1    | Under 1e-7   |
| --------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------ | ------------ |
| Saturation      | a quotient of 2^49 or more, unless value and divisor are both integers | every value with a finite quotient is accepted                                                | from 5.6e13  | from 5.6e7   |
| Overflow        | a quotient that overflows to `Infinity`                                | every value is refused, exact multiples included                                              | from 1.8e307 | from 1.8e301 |
| Unsafe integers | an integer divisor and a value beyond 2^53                             | the binary value decides: 1e23 is refused under 10, and 1152921504606847000 accepted under 16 | no           | no           |

## Bounds and diagnostics

- Engine defaults: `maxDepth` 64, `maxIssues` 100, set per validator through
  `limits`. The thresholds are revisited by #39. The diagnostics that follow the
  normative schema (divergence rules that block first, then DataTransfer `data`,
  then every CustomData object) share one `maxIssues` budget; when any is
  dropped, the list ends with one `maxIssues` diagnostic at the root, as for a
  normative overflow. Warnings have a bound of their own
  (see [Specification divergences](#specification-divergences)).
- A diagnostic carries the JSON Pointer, the keyword, the category and the
  code, and on OCPP 1.2 and 1.5 the `rule` of a divergence that blocks, never a
  value of the payload. That of `required` also carries `missingProperty`, the name
  of the property that the object at its pointer lacks: two missing properties give
  two different diagnostics. The name comes from the schema, normative or registered.
- A diagnostic also gives the value of the rule it breaks, read from the schema
  (normative, registered or of a divergence rule), never from the payload (#475):
  `expected` names the type of a `type` diagnostic (`integer`, `object`…) and the
  format of a `format` one (`date-time`, `uri`); `limit` gives the bound of a
  `maxLength`, `minItems`, `maxItems`, `minimum` or `maximum` diagnostic and the
  step of a `multipleOf` one. An application can then say what to send instead,
  for example `/duration must be an integer`, without reading the schema again.
- An `enum` diagnostic gives no list of the allowed values, on purpose: OCPP 2.x
  enumerations reach dozens of values, which would make every diagnostic, and
  every message built from it, as long as the schema. An application that shows
  them reads them from the schema at the diagnostic's pointer. `maxDepth` and
  `maxIssues` give no `limit` either: they are the validator's own `limits`,
  which the application set. Warnings of a divergence rule give neither member,
  and session events keep leaving them out with `instancePath`: they carry only
  the `keyword`, `category`, `code` and `rule` of each diagnostic.
- A diagnostic of `additionalProperties` points at the object that has a property too
  many and does not name it, on purpose: the peer chooses that name, which can hold
  anything, at any length. Two of them on one object are the same. An application
  that may show the name reads the payload it validated.
- `ValidationError`'s message names the
  version, action, kind, diagnostic count and the first code and pointer only.
- A pointer is not free of payload content. The engine's pointers name only
  schema property names and array indices, but the CustomData walk, and any
  free-form area a registry schema checks or the depth bound of a decoded
  `data` reaches, reports at payload-chosen keys:
  those keys reach `instancePath`, hence the `ValidationError` message. The
  redaction policy is #39. Session events leave `instancePath` out of the
  diagnostics they carry ([events](rpc.md#the-compatibility-event)): only the
  opt-in capture gets it.

## Specification divergences

The OCPP 1.2 and 1.5 specifications and WSDLs disagree on some points. The
schemas of these versions are derived from the WSDLs
([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)) and
always apply. The validator also has named rules for points where a payload that
the schema accepts follows only one of the two sources, and
`specificationDivergences` sets what breaking one does. One level governs all of
them, and no other check. It is not a lax mode: no level makes valid a payload
that its schema refuses
([ADR 0006](decisions/0006-strict-validation-and-extension-registries.md#specification-divergences)).

| Level              | Payload that its schema accepts and a rule refuses      |
| ------------------ | ------------------------------------------------------- |
| `"ignore"`         | valid; the rules are not evaluated                      |
| `"warn"` (default) | valid; the success lists the broken rules in `warnings` |
| `"block"`          | invalid; each diagnostic of a rule has its id in `rule` |

By default the WSDLs decide the verdict, and the specification only adds
warnings. Set `"block"` to refuse also what breaks a rule, for example in a
conformance tool. `"block"` is not a claim of conformance: it knows the named
rules only.

The versions 1.6, 2.0.1 and 2.1 have no divergence rules. Their validators refuse the
option, in the types and with a `TypeError`, and their results and diagnostics
have neither `warnings` nor `rule`. An unknown level is a `TypeError` too. A
`version` typed as a union takes a level only when each of its versions has
divergences: `"1.2" | "1.5"` does, `"1.5" | "1.6"` does not.

```ts
import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v15";

// One character more than the specification allows; the WSDL states no length.
const payload = { vendorId: "v".repeat(256) };

const warning = createValidator({ version: "1.5", schemas });
const accepted = warning.safeParse("DataTransfer", "request", payload);
if (accepted.ok) {
  for (const { rule, instancePath, source } of accepted.warnings ?? []) {
    // 1.5-data-transfer-request-vendor-id /vendorId 6.13
    console.log(rule, instancePath, source.section);
  }
}

const blocking = createValidator({
  version: "1.5",
  schemas,
  specificationDivergences: "block",
});
const refused = blocking.safeParse("DataTransfer", "request", payload);
if (!refused.ok) {
  for (const { code, instancePath, rule } of refused.error.diagnostics) {
    // PropertyConstraintViolation /vendorId 1.5-data-transfer-request-vendor-id
    console.log(code, instancePath, rule ?? "not a divergence");
  }
}
```

- A warning is `{ rule, instancePath, keyword, category, source }`. `source` is
  the `document` and `section` of the specification. Like a diagnostic, it has
  no value of the payload.
- A diagnostic of a rule is an ordinary one, with the category and code of the
  [error codes](#error-codes) (1.2 and 1.5 have those of 1.6), plus `rule`. Any
  other diagnostic has no `rule`.
- `warnings` is absent from a success that breaks no rule, from every result at
  `"ignore"`, and from every failure, whether the schema or an extension refuses
  the payload.
- `parse` returns the payload only: use `safeParse` or `validate` to read the
  warnings. At `"block"` it throws like for any invalid payload.
- A validator typed over a union of versions, such as
  `Validator<"1.5" | "1.6">`, does not show `warnings`. Narrow a
  `Validator<"1.5"> | Validator<"1.6">` by `version` to read them.

### Order and budget

The rules run once the schema accepts the payload, in the order of the schema
set, and before the DataTransfer `data` schema. An extension action has no rule.

- At `"block"`, the rules and the extensions share the `maxIssues` budget, rules
  first. When a rule issue is dropped, the extensions are not evaluated. The
  list ends with one `maxIssues` diagnostic when anything was dropped.
- At `"warn"`, the list of warnings has a bound of `maxIssues` of its own and
  takes nothing from the budget of the extensions. It is cut there with nothing
  that says so, since a warning always names a rule.

### What is a rule

Rules come from the structural columns of the specification: types and the
bounds in their cells, lengths, cardinality, enumeration members and data type
definitions. Today there are three kinds:

- string lengths, with the keyword `maxLength`, hence the category `value`;
- lower bounds of `connectorId`, 0 or 1 depending on the action, with the
  keyword `minimum` and the category `value` too;
- `1.2-remote-start-transaction-connector-id`. The specification lists
  `connectorId` in the 1.2 RemoteStartTransaction request and the WSDL omits it.
  The schema and the type have it, as the one exception of ADR 0008, so the rule
  works the other way: `"block"` refuses its presence, at the root pointer, with
  the keyword `additionalProperties` and the category `structure`; `"warn"`
  accepts it with a warning; `"ignore"` accepts it. The specification bounds
  that `connectorId` too, which is the lower bound
  `1.2-remote-start-transaction-request-connector-id`: a value of 0 or less breaks
  both rules, the presence first.

These are not rules:

- a bound stated in prose or in a description;
- any other point where the WSDL is stricter than the specification: the schema
  applies.

### Where the rules live

[normative/legacy-divergences.json](../normative/legacy-divergences.json) holds
the rules: their id, action and kind, the document and section they cite, and a
schema. It holds names, limits and section numbers of the specifications, none
of their text. `VersionSchemas.divergences` carries the rules of a version,
frozen with its schemas. `createValidator` throws a `TypeError` for a malformed
`divergences` list in a schema set, at `"warn"` and `"block"`. To add or change
one, see [normative provenance](normative-provenance.md#derived-json-schemas).

## Extensions

Registries are plain data passed to `createValidator({ version, schemas, extensions })`.
The validator copies and freezes them at creation and compiles every
registry schema then, with the same engine and rules as the vendored schemas:
each schema declares `$schema` (draft-04 or draft-06) and uses only the
supported keywords, else `createValidator` throws a `TypeError`. The limits of
[`multipleOf`](#multipleof) depend on the divisor it declares. There is no
module-level registry: two validators of one version with different registries
give different results, and changing the input objects afterwards changes
nothing. A registry is what this side knows, never what the peer supports: no
session learns or negotiates that ([vendor extensions](rpc.md#vendor-extensions)).

| Registry       | Descriptor                                                                         | Applies to                                                              |
| -------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `actions`      | `defineAction({ action, request, response, routes })`                              | an action outside the version's catalog, as CALL request and response   |
| `dataTransfer` | `defineDataTransfer({ vendorId, messageId?, request?, response?, dataEncoding? })` | the `data` of a DataTransfer with this exact `vendorId` and `messageId` |
| `customData`   | `defineCustomData({ vendorId, schema })`                                           | every object under a `customData` property with this `vendorId`         |

- Extensions never override the standard: an action name of the version's
  catalog or a key registered twice is a `TypeError`. So is a registry that the
  version has no use for, even an empty list: `customData` on a 1.2, 1.5 or 1.6
  validator, `dataTransfer` on a 1.2 validator. For one known version, the types
  refuse a catalog name in `createValidator`, and both registries in
  `createValidator` and `authorizeAction`. They let `dataTransfer` through with a
  generic version (`V extends "1.2"` included), a union of versions or `any`, and
  in registries typed `ValidationExtensions` without a version or for several: on
  1.2, only the `TypeError` refuses it then.
- A registered action answers `safeParse` and `parse` with the payload types
  given to `defineAction<Name, Req, Res>`; it has no SEND schema.
  `authorizeAction(input, { extensions })` authorizes it along its `routes`,
  as CALL on JSON only.
- A session takes the actions registered in its offer,
  `defineOffer({ …, extensions: { actions } })`: `call`, `submit` and `onCall`
  accept them with these payload types, and every payload is checked with their
  schemas. The payload of a vendor action is a JSON object: a session hands no
  other value to a handler, even when the schema accepts one. The types need a literal name, registered once, and leave the
  direction to the `routes`: on the wrong side, a call is an
  `unsupported-action` failure and a registration a `TypeError`. Each side has
  its own registry: a peer that has not registered the action answers
  `NotImplemented`. A session typed without the fourth parameter of `Session`
  does not see them.
- DataTransfer and CustomData schemas run only once the normative schema
  passes, after the divergence rules. Their diagnostics carry the same categories and codes, at pointers
  prefixed with `/data` or with the `customData` object's pointer.
- A DataTransfer request carries its keys. A response does not: pass them as
  the fourth argument, `safeParse("DataTransfer", "response", payload, { dataTransfer: { vendorId, messageId } })`;
  without it only the normative schema applies. An absent `messageId` matches
  a registration without one only.
- An absent `data` is not checked, unless the registration sets
  `required: true`: then a message of a kind with a registered schema must
  carry `data`, and its absence yields a `required` diagnostic at the root
  pointer (category `occurrence`: 1.5 and 1.6 `OccurenceConstraintViolation`, 2.x
  `OccurrenceConstraintViolation`). A kind without a registered schema is not
  affected. `required: { request: true }` or `{ response: true }` asks for
  `data` in one direction only; `true` stands for both.
- A response must carry required `data` only when its `status` is `Accepted`
  or `Rejected`. OCPP 1.6 core §4.3 says that with `UnknownVendor` « the data
  element SHALL not be present », and leaves `data` to the vendor agreement
  with `Accepted` or `Rejected`, so an `UnknownVendorId` or `UnknownMessageId`
  response without `data` passes. OCPP 2.0.1 and 2.1 P01.FR.07 (CSMS to
  station) and P02.FR.08 (station to CSMS) say that `Accepted`, `Rejected` and
  the data element SHALL be part of the vendor agreement, and are silent on
  `data` with the other statuses: applying the same rule there is
  implementation policy. So is applying this `required` rule to 1.5.
  A `data` such a response does carry is still checked against the response
  schema, except in OCPP 1.6, where an `UnknownVendorId` response carrying
  `data` fails, with or without a registration and even when `data` is `""`:
  a `not` diagnostic at `/data` (category `occurrence`,
  `OccurenceConstraintViolation`), and the registration's schema and
  `dataEncoding` do not run. 1.5, 2.0.1 and 2.1 (P01.FR.05 and P02.FR.06 only
  say the recipient SHALL return `UnknownVendor`) and `UnknownMessageId` keep
  checking that `data` against the schema.
- In 1.5 and 1.6 `data` is a string and is validated as received: it is never
  `JSON.parse`d, unless a 1.6 registration opts in as described in
  [JSON in the `data` of OCPP 1.6](#json-in-the-data-of-ocpp-16).
- No registry schema applies to an unregistered `vendorId`.
- The CustomData walk visits the whole payload, free-form areas included (2.x
  `data`, the inside of a `customData` object), and stops at `maxDepth` like
  the engine: a deeper object yields a `maxDepth` diagnostic (GenericError).
  The walk stops, running no further CustomData schema, once the shared
  `maxIssues` budget is spent.

### The types of an extension are a declaration

The payload types given to `defineAction<Name, Req, Res>` are yours, and nothing compares
them with the JSON schemas of the same registration. The schema decides what is accepted;
the type is what the compiler then believes. If the schema says `string` where the type
says `number`, the program compiles and a handler receives a string.

Keep the two together, and test each registration with a payload its type accepts and one
it does not. A schema library that derives both from one definition works too, if it gives
a draft-04 or draft-06 schema with the supported keywords.

### JSON in the `data` of OCPP 1.6

In OCPP 1.6, the `data` of a request is a text « without specified length or
format » (OCPP 1.6 edition 2, §6.15). Unless the answer is `UnknownVendor` or
`UnknownMessageId`, the use of the data element is « part of the vendor-specific
agreement between the parties involved » (§4.3). Neither section names JSON. When
the parties agreed on it, a registration says so with `dataEncoding: "json"`:

```ts
import { createValidator, defineDataTransfer } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const keys = { vendorId: "com.example", messageId: "Level" };
const level = defineDataTransfer({
  ...keys,
  dataEncoding: "json",
  request: {
    $schema: "http://json-schema.org/draft-06/schema#",
    type: "object",
    properties: { level: { type: "integer", maximum: 5 } },
    required: ["level"],
  },
});
const validator = createValidator({
  version: "1.6",
  schemas,
  extensions: { dataTransfer: [level] },
});

const received = { ...keys, data: '{"level": 2}' };
const accepted = validator.safeParse("DataTransfer", "request", received);
if (accepted.ok) {
  // {"level": 2} is decoded as {"level":2}
  console.log(accepted.value.data, "is decoded as", JSON.stringify(accepted.decodedData));
}

const refused = validator.safeParse("DataTransfer", "request", { ...keys, data: "level=2" });
if (!refused.ok) {
  for (const { code, instancePath, keyword } of refused.error.diagnostics) {
    // PropertyConstraintViolation /data dataEncoding
    console.log(code, instancePath, keyword);
  }
}
```

- It is an opt-in of one `vendorId` and `messageId`, for the kinds that have a
  schema: `request`, `response` or both. A kind without a schema is neither
  decoded nor checked. Without the option, nothing changes.
- It exists on OCPP 1.6 only. In 2.0.1 and 2.1 `data` is already structured, and
  in 1.5 the option is not offered. The types refuse it on these versions and
  `createValidator` throws a `TypeError`, for plain JavaScript too. With a generic
  version, a union of versions that holds 1.6, `any`, or registries typed for no
  known version, only the `TypeError` refuses it.
- The schema applies to the decoded value, and its diagnostics are located under
  `/data` as if the value were in the payload: `/data/level`. Categories and
  codes are the usual ones.
- A text that is not JSON, the empty string included, yields one diagnostic at
  `/data` with the keyword `dataEncoding`, the category `value` and the code
  `PropertyConstraintViolation`. No clause of the standard settles this code: it
  is implementation policy. The frame itself is valid JSON, and `data` is a string
  as the normative schema requires, so it is neither a formation nor a type error.
- `validate` and `safeParse` return the decoded value in `decodedData`, only when
  the whole payload is valid. It is absent when nothing was decoded. `parse`
  returns the payload alone. The payload is never changed: `value` is the object
  passed in, and its `data` keeps the received text.
- Any JSON value is accepted, as far as its schema allows: the text `null` gives
  `null`. The decoding is the `JSON.parse` of the [codec](ocpp-j-codec.md): the
  last of duplicate keys wins, `__proto__` is an ordinary own key, and a number
  becomes a double, so a long integer loses digits and `1e400` becomes `Infinity`,
  which the `number` and `integer` types refuse. The received text keeps what the
  decoded value loses.
- `maxDepth` bounds the whole decoded value, the value being level 0, including
  the areas its schema does not describe: there, the first object or array that is
  too deep yields a `maxDepth` diagnostic (GenericError). It does not bound the
  length of the text, which is the concern of the transport. `maxIssues` is
  shared as for any registry.
- An absent `data` is not decoded, and `required` applies to it as usual, by
  direction and response `status`.
- A response is decoded whatever its `status`: a peer that sends a plain text in
  the `data` of a `Rejected` response gets a `dataEncoding` diagnostic. The
  exception is `UnknownVendorId`, whose `data` is refused without being decoded
  (see [Extensions](#extensions)).
