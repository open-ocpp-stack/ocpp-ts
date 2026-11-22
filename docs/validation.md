# Validation

`/validation` checks OCPP-J messages of one version, strictly. It returns the
OCPP error code a receiver would answer with; it sends nothing. Answering a
CALL, a CALLRESULT or a SEND is the RPC layer's job (#19, #21).

## Three layers

A receiver applies them in this order and stops at the first failure.

| Order | Layer           | API                                      | Checks                                                          |
| ----- | --------------- | ---------------------------------------- | --------------------------------------------------------------- |
| 1     | Parse validity  | version-aware codec (#16)                | JSON text, frame shape, message type, message id                |
| 2     | Authorization   | `authorizeAction(input)`                 | action known to the version, carried by this frame, this sender |
| 3     | Schema validity | `createValidator(options).validate(...)` | payload against the version's vendored JSON schema              |

Authorization reads the action catalog only: no payload, no schema. Schema
validity reads the payload only: it does not know who sent it.

## Contracts

| Call                                    | Returns                              | Throws                                                                                                         |
| --------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `authorizeAction(input, options?)`      | `Result<void, AuthorizationFailure>` | `TypeError`: non-string action, unknown version, frame or role, `send` before 2.1, a refused registered action |
| `validator.validate(a, k, p, context?)` | `Result<void, ValidationFailure>`    | `TypeError`: non-string action, unknown kind, `send` before 2.1, malformed `context`                           |
| `validator.safeParse(a, k, p)`          | `Result<payload, ValidationFailure>` | same as `validate`                                                                                             |
| `validator.parse(a, k, p)`              | the payload, unchanged and typed     | same, plus `ValidationError` (carries `.failure`) when invalid                                                 |
| `createValidator(options)`              | a frozen `Validator`                 | `TypeError`: schema set of another version, limit not a positive integer, a refused extension (see Extensions) |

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
  2.1 examples answer an invalid response with `FormatViolation`; see the
  note under Malformed messages.
- An engine keyword missing from the table falls back to `limit`.
- The tables are data in `packages/sdk/src/validation/codes.ts`, one row per
  version.

## Malformed messages

What the standard asks of a receiver whose message is parsed but invalid.

| Case                    | 1.6                                          | 2.0.1                                                                   | 2.1                                          |
| ----------------------- | -------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| Schema-invalid request  | CALLERROR, code by table (errata sheet §3.3) | « SHALL » CALLERROR (§4.1.7, FR.03) versus « allowed to drop » (§4.2.3) | as 2.0.1                                     |
| Schema-invalid response | not specified                                | not specified                                                           | CALLRESULTERROR (FR.06), code by table [^fv] |
| Schema-invalid SEND     | no SEND                                      | no SEND                                                                 | no answer: a SEND is never answered (§4.2.4) |

The validator returns the code in every case; whether to answer, drop or
ignore is decided by the RPC layer (#19, #21).

[^fv]:
    P4-21 §4.2.5 (diagram) and a P2-21 use case (local cost, tariff in
    `AuthorizeResponse`) answer an invalid response with a CALLRESULTERROR
    carrying `FormatViolation` (or `InternalError` in the use case). These
    are examples, not a mapping: the validator returns the code of the
    Error codes table, and the « not specified » mappings stand.

## Strictness

- No version conversion: a 2.0.1 validator knows no 2.1 action, and
  `authorizeAction` refuses an action of another version as `unknown-action`.
- No lenient admission: a payload is checked as received, with no type
  coercion and no property the schema forbids. Compatibility profiles are #24.

## Bounds and diagnostics

- Engine defaults: `maxDepth` 64, `maxIssues` 100, set per validator through
  `limits`. The thresholds are revisited by #39. The registry diagnostics
  (DataTransfer `data` first, then every CustomData object) share one
  `maxIssues` budget; when any is dropped, the list ends with one `maxIssues`
  diagnostic at the root, as for a normative overflow.
- A diagnostic carries the JSON Pointer, the keyword, the category and the
  code, never a value of the payload. `ValidationError`'s message names the
  version, action, kind, diagnostic count and the first code and pointer only.
- A pointer is not free of payload content. The engine's pointers name only
  schema property names and array indices, but the CustomData walk, and any
  free-form area a registry schema checks, reports at payload-chosen keys:
  those keys reach `instancePath`, hence the `ValidationError` message. The
  redaction policy is #39.

## Extensions

Registries are plain data passed to `createValidator({ version, schemas, extensions })`.
The validator copies and freezes them at creation and compiles every
registry schema then, with the same engine and rules as the vendored schemas:
each schema declares `$schema` (draft-04 or draft-06) and uses only the
supported keywords, else `createValidator` throws a `TypeError`. There is no
module-level registry: two validators of one version with different registries
give different results, and changing the input objects afterwards changes
nothing.

| Registry       | Descriptor                                                          | Applies to                                                              |
| -------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `actions`      | `defineAction({ action, request, response, routes })`               | an action outside the version's catalog, as CALL request and response   |
| `dataTransfer` | `defineDataTransfer({ vendorId, messageId?, request?, response? })` | the `data` of a DataTransfer with this exact `vendorId` and `messageId` |
| `customData`   | `defineCustomData({ vendorId, schema })`                            | every object under a `customData` property with this `vendorId`         |

- Extensions never override the standard: an action name of the version's
  catalog, a key registered twice, or `customData` on a 1.6 validator is a
  `TypeError`. The types refuse a catalog name and 1.6 CustomData too.
- A registered action answers `safeParse` and `parse` with the payload types
  given to `defineAction<Name, Req, Res>`; it has no SEND schema.
  `authorizeAction(input, { extensions })` authorizes it along its `routes`,
  as CALL only.
- DataTransfer and CustomData schemas run only once the normative schema
  passes. Their diagnostics carry the same categories and codes, at pointers
  prefixed with `/data` or with the `customData` object's pointer.
- A DataTransfer request carries its keys. A response does not: pass them as
  the fourth argument, `safeParse("DataTransfer", "response", payload, { dataTransfer: { vendorId, messageId } })`;
  without it only the normative schema applies. An absent `messageId` matches
  a registration without one only.
- An absent `data` is not checked, unless the registration sets
  `required: true`: then a message of a kind with a registered schema must
  carry `data`, and its absence yields a `required` diagnostic at the root
  pointer (category `occurrence`: 1.6 `OccurenceConstraintViolation`, 2.x
  `OccurrenceConstraintViolation`). A kind without a registered schema is not
  affected.
- In 1.6 `data` is a string and is validated as received: it is never
  `JSON.parse`d, which would be a conversion.
- An unregistered `vendorId` gets the normative schema only.
- The CustomData walk visits the whole payload, free-form areas included (2.x
  `data`, the inside of a `customData` object), and stops at `maxDepth` like
  the engine: a deeper object yields a `maxDepth` diagnostic (GenericError).
  The walk stops, running no further CustomData schema, once the shared
  `maxIssues` budget is spent.
