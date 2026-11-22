# Validation

`/validation` checks OCPP-J messages of one version, strictly. It returns the
OCPP error code a receiver would answer with; it sends nothing. Answering a
CALL, a CALLRESULT or a SEND is the RPC layer's job (#19, #21).

## Three layers

A receiver applies them in this order and stops at the first failure.

| Order | Layer           | API                                      | Checks                                                          |
| ----- | --------------- | ---------------------------------------- | --------------------------------------------------------------- |
| 1     | Parse validity  | version-aware codec (#16, other branch)  | JSON text, frame shape, message type, message id                |
| 2     | Authorization   | `authorizeAction(input)`                 | action known to the version, carried by this frame, this sender |
| 3     | Schema validity | `createValidator(options).validate(...)` | payload against the version's vendored JSON schema              |

Authorization reads the action catalog only: no payload, no schema. Schema
validity reads the payload only: it does not know who sent it.

## Contracts

| Call                           | Returns                              | Throws                                                                            |
| ------------------------------ | ------------------------------------ | --------------------------------------------------------------------------------- |
| `authorizeAction(input)`       | `Result<void, AuthorizationFailure>` | `TypeError`: non-string action, unknown version, frame or role, `send` before 2.1 |
| `validator.validate(a, k, p)`  | `Result<void, ValidationFailure>`    | `TypeError`: non-string action, unknown kind, `send` before 2.1                   |
| `validator.safeParse(a, k, p)` | `Result<payload, ValidationFailure>` | same as `validate`                                                                |
| `validator.parse(a, k, p)`     | the payload, unchanged and typed     | same, plus `ValidationError` (carries `.failure`) when invalid                    |
| `createValidator(options)`     | a frozen `Validator`                 | `TypeError`: schema set of another version, limit not a positive integer          |

- An unknown action is a failure, never a throw: any string is accepted as an
  action, `toString` and `__proto__` included.
- `validate` and `safeParse` never throw for JSON data, that is any value
  `JSON.parse` can return. A payload built in code with a throwing getter or a
  `Proxy` can still throw while it is read.
- `failure.code` is the code of the first diagnostic.

## Error codes

Sources: J16 = OCPP-J 1.6 §4.2.3 Table 7; P4-201 = OCPP 2.0.1 Part 4 §4.3
Table 8; P4-21 = OCPP 2.1 Part 4 §4.3 Table 9. The standard defines the codes
and a one-line meaning each; it never maps a schema keyword or an
authorization failure to a code. « Not specified » marks a mapping that is
this SDK's choice, read from the code's meaning.

| Category                | Engine keywords                                         | 1.6                            | 2.0.1 and 2.1                   | Mapping                                                |
| ----------------------- | ------------------------------------------------------- | ------------------------------ | ------------------------------- | ------------------------------------------------------ |
| `structure`             | `additionalProperties`                                  | `FormationViolation`           | `ProtocolError`                 | the tables' wording, « not conform the PDU structure » |
| `occurrence`            | `required`, `minItems`, `maxItems`                      | `OccurenceConstraintViolation` | `OccurrenceConstraintViolation` | not specified                                          |
| `type`                  | `type`, `format`                                        | `TypeConstraintViolation`      | `TypeConstraintViolation`       | not specified                                          |
| `value`                 | `enum`, `maxLength`, `minimum`, `maximum`, `multipleOf` | `PropertyConstraintViolation`  | `PropertyConstraintViolation`   | not specified                                          |
| `limit`                 | `maxDepth`, `maxIssues` (engine bounds)                 | `GenericError`                 | `GenericError`                  | not specified                                          |
| `unknown-action`        | no schema / not in the catalog                          | `NotImplemented`               | `NotImplemented`                | not specified (« not known by receiver »)              |
| `wrong-frame`           | known action, no route of that frame                    | `NotSupported`                 | `NotSupported`                  | not specified (« recognized but not supported »)       |
| `direction-not-allowed` | known route kind, not from this sender to this receiver | `NotSupported`                 | `NotSupported`                  | not specified (« recognized but not supported »)       |

- 1.6 keeps the misspellings `FormationViolation` and
  `OccurenceConstraintViolation` on the wire (1.6 errata sheet §5.1, §5.2).
- 2.x tables also list `FormatViolation`, `RpcFrameworkError`,
  `InternalError` and `SecurityError`, which belong to the codec or the
  application, and `MessageTypeNotSupported`, deprecated by the 2026-09 errata
  (2.0.1 errata §4.2, 2.1 errata §4.3). The validator never returns them.
- An engine keyword missing from the table falls back to `limit`.
- The tables are data in `packages/sdk/src/validation/codes.ts`, one row per
  version.

## Malformed messages

What the standard asks of a receiver whose message is parsed but invalid.

| Case                    | 1.6                                          | 2.0.1                                                                   | 2.1                                          |
| ----------------------- | -------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| Schema-invalid request  | CALLERROR, code by table (errata sheet §3.3) | « SHALL » CALLERROR (§4.1.7, FR.03) versus « allowed to drop » (§4.2.3) | as 2.0.1                                     |
| Schema-invalid response | not specified                                | not specified                                                           | CALLRESULTERROR (FR.06)                      |
| Schema-invalid SEND     | no SEND                                      | no SEND                                                                 | no answer: a SEND is never answered (§4.2.4) |

The validator returns the code in every case; whether to answer, drop or
ignore is decided by the RPC layer (#19, #21).

## Strictness

- No version conversion: a 2.0.1 validator knows no 2.1 action, and
  `authorizeAction` refuses an action of another version as `unknown-action`.
- No lenient admission: a payload is checked as received, with no type
  coercion and no property the schema forbids. Compatibility profiles are #24.

## Bounds and diagnostics

- Engine defaults: `maxDepth` 64, `maxIssues` 100, set per validator through
  `limits`. The thresholds are revisited by #39.
- A diagnostic carries the JSON Pointer, the keyword, the category and the
  code, never a value of the payload. `ValidationError`'s message names the
  version, action, kind, diagnostic count and the first code and pointer only.
  The redaction policy is #39.
