---
status: "proposed"
date: 2026-12-14
decision-makers: Julien Herr
---

# Binding-aware payload contracts

## Context and Problem Statement

[#348](https://github.com/open-ocpp-stack/ocpp-ts/issues/348): a SOAP session
(`createSoapCsms`, `createSoapStation`, `openLogicalSession`) validates its payloads
with the OCPP-J validator of its offer, built from the 1.6 JSON schemas, and types its
handlers with the OCPP-J payload types. [#346](https://github.com/open-ocpp-stack/ocpp-ts/pull/346)
measured where the two contracts differ ([the inventory](../soap.md#the-16-wsdls-and-json-schemas)).
So a SOAP session refuses a valid OCPP-S `MeterValues.req` without `meterValue`, and
accepts what only OCPP-J allows: an empty required list, an integer outside `xsd:int`,
the unit `Celcius`, an RFC 3339 `date-time` that is not an `xsd:dateTime`.

The owner's principle (2026-12-14): the binding decides the contract of validation,
typing and transport; the RPC engine stays shared and free of SOAP; the OCPP models are
not duplicated, the variations of a binding are generated where it differs. This record
decides how.

## Decision Drivers

- [ADR 0011](0011-rpc-engine-on-decoded-messages.md): one engine, whatever the binding.
- [ADR 0017](0017-optional-soap-package-and-xml-policy.md): the SDK has no XML
  dependency and imports nothing of `@open-ocpp-stack/ocpp-ts-soap`, not even a type.
- [ADR 0019](0019-soap-transport-and-callbacks.md) D1: the SOAP package reaches the
  engine through `/rpc/transport` only, and applications never import it.
- A valid frame is not a valid typed message (AGENTS.md): a handler gets only values its
  type admits, in both directions.
- Every OCPP-J API and type is unchanged; no conformance claim widens.
- A conformance tool never gives a silent false positive: a binding without its own
  contract fails loudly rather than falling back to another binding's.

## Considered Options

D1, how a session gets the validator of its binding:

1. **A binding validator through the transport SPI.** `/rpc/transport` exports
   `defineBindingOffer`, which takes a payload check instead of JSON schemas; the SOAP
   package exports `defineSoapOffer`, which passes `validateSoapPayload` over its 1.6
   dialect. `defineOffer` refuses `binding: "soap"`.
2. `defineOffer({ binding: "soap", schemas })` stays, and `createSoapCsms` /
   `createSoapStation` replace the validator of the offer when the endpoint is created.
3. Both validators in turn: the OCPP-J one, then the OCPP-S one.

D2, the payload types of a SOAP session:

1. **A binding parameter on the payload types**, `RequestOf<V, A, B = "json">` and
   `ResponseOf<V, A, B = "json">`, the 1.6 SOAP variations generated into the SDK as
   types only, from the committed dialect of the SOAP package.
2. Separate types in the SOAP package (`SoapRequestOf<A>`), the handlers typed through
   a type parameter of the session.
3. The OCPP-J types, the differences documented.

D3, what a refusal of the binding validator is:

1. **A `ValidationFailure` of the version, its diagnostics in the existing categories**,
   so the CALLERROR codes, events and captures stay those of OCPP-J.
2. A failure type of its own per binding.

## Decision Outcome

Option 1 of each.

### D1: a binding validator through the transport SPI

- `createValidator` gets an internal port, never public: the **structural check** that
  the JSON Schema engine performs today. An offer built by `defineOffer` keeps the
  schema engine; an offer built by `defineBindingOffer` uses the check it is given. What
  follows the structural check is the same for both: the extension registries
  (DataTransfer `vendorId`/`messageId` schemas and `dataEncoding`, with `decodedData`),
  `maxIssues`, the compatibility profiles of [ADR 0014](0014-opt-in-compatibility-profiles.md),
  the capture.
- `/rpc/transport` exports `defineBindingOffer({ version: "1.6", binding: "soap", check,
  extensions?, compatibility?, capture? })`. `check(target, payload)` returns `undefined`
  or the diagnostics of a refusal (D3); it must never throw, and what it throws is an
  `InternalError` of the session, never a valid payload. The SPI names no SOAP type: a
  check is a function of JSON values.
- The SOAP package exports `defineSoapOffer(options?)`, the only way to build the offer
  of `createSoapCsms` and `createSoapStation`; its check is `validateSoapPayload` over
  the 1.6 dialect. Applications still never import `/rpc/transport`.
- `defineOffer` refuses `binding: "soap"` with a `TypeError` that names
  `defineSoapOffer` (breaking, pre-1.0). A SOAP endpoint refuses an offer whose check is
  not a binding check, so no SOAP session can run on the OCPP-J contract by mistake.
- The SOAP codec keeps its own checks: the decoder refuses what the dialect cannot
  carry, and the encoder refuses what it could not read back. The session check is
  the contract; the codec checks are its last line, as today.
- The dialects of 1.2 and 1.5 (#55) plug in the same way: a dialect, its check, its
  generated types, with no change to the SDK.

Option 2 builds an offer whose schemas are never used and swaps a validator out of
sight, which an audit cannot follow. Option 3 refuses `MeterValues.req` without
`meterValue`, which OCPP-S allows: the JSON schemas are stricter than the WSDL there,
so no composition of the two is the WSDL.

### D2: a binding parameter on the payload types

- `RequestOf`, `ResponseOf` (and the handler, call and result types built on them) take
  a binding, `"json"` by default, so every existing spelling means what it meant.
  `SessionWith<V, B, R, Vendor>` already carries `B`; a SOAP session's handlers get
  `RequestOf<"1.6", A, "soap">`.
- The variations are generated into the SDK as **types only** (`model/generated/v16-soap.ts`),
  from `packages/soap/src/generated/v16.ts`, the committed dialect, by a generator that
  reads no WSDL. A message whose OCPP-S shape is the OCPP-J one is an alias of its
  OCPP-J type; only the differing ones get a type of their own, built from the common
  types (`Omit` and override), never a second model. The SDK still imports nothing of
  the SOAP package: the generated file is SDK source, and a guard checks it is current.
  "Model and RPC free of SOAP" (AGENTS.md) is read as free of SOAP dependencies and
  code: the model already names the `soap` binding of 1.6 (`ProtocolProfile`), and these
  types are data shapes with no XML in them.
- What a type can say, it says: `meterValue` optional in `MeterValues.req`, a required
  list as a non-empty tuple `readonly [T, ...T[]]`, the unit without `Celcius`. What it
  cannot say (32-bit integers, `xsd:dateTime`, `anyURI`, `maxLength`, `fractionDigits`)
  stays with the validator, as the OCPP-J types leave `format` and `maxLength` to theirs.
- The OCPP-J types do not move: a type test pins that every `RequestOf<V, A>` is the
  same type before and after.

Option 2 needs the session types, which live in the SDK, to be generic over a payload
map that only the SOAP package knows, and every handler type to thread it. Option 3
types a valid OCPP-S `MeterValues.req` as invalid.

### D3: a refusal is a `ValidationFailure`

The check returns diagnostics in the categories of `codes.ts`, the SDK maps them to the
version's codes, and the failure is a `ValidationFailure<"1.6">` with `keyword` set to
the XSD constraint:

| XSD constraint                               | Category         | OCPP 1.6 code                  |
| -------------------------------------------- | ---------------- | ------------------------------ |
| `element` (a member the sequence lacks)      | `structure`      | `FormationViolation`           |
| `minOccurs`, `maxOccurs`                     | `occurrence`     | `OccurenceConstraintViolation` |
| `type`                                       | `type`           | `TypeConstraintViolation`      |
| `maxLength`, `enumeration`, `fractionDigits` | `value`          | `PropertyConstraintViolation`  |
| no message for the action and kind           | `unknown-action` | `NotImplemented`               |

`instancePath` is the JSON Pointer the check names; no diagnostic carries a value. The
events, the captures, the `invalid-response` failures and the CALLERRORs of a SOAP session
are those of an OCPP-J session, which keeps one vocabulary for applications and for the
TCK. The OCPP-S `Sender` Fault that the SOAP transport answers for a refused request is
unchanged (ADR 0019).

### Consequences

- Good: a SOAP session accepts every payload its WSDL allows and only those, in both
  directions, and types its handlers accordingly; 1.2 and 1.5 SOAP need no new SDK
  contract.
- Good: no XML, WSDL or SOAP import in the SDK; the JSON install path is unchanged and
  `package:verify` still checks it.
- Bad: `defineOffer({ binding: "soap" })` is refused (breaking for applications on the
  alpha); `RequestOf` gains a parameter (compatible, defaulted).
- Bad: a generated SDK file depends on a committed file of another package; the guard
  that regenerates it keeps them in step.

### Confirmation

- Red/green session tests in both roles: `MeterValues.req` without `meterValue`
  accepted, an empty `sampledValue` and `chargingSchedulePeriod` refused, an integer
  past 2^31 − 1 refused, `Celcius` refused, an RFC 3339 `date-time` that is not an
  `xsd:dateTime` refused, each one in an inbound request, an inbound response and an
  outbound call or answer.
- Type tests: a SOAP handler receives `RequestOf<"1.6", "MeterValues", "soap">`, a
  handler returning an empty list does not compile, every OCPP-J payload type unchanged.
- `defineOffer({ binding: "soap" })` throws; a SOAP endpoint refuses an OCPP-J offer.
- `package:verify` and the SDK import guard: no XML in the JSON install path.
- ROADMAP and the qualification matrix name the contract without widening any claim.

## More Information

[#325](https://github.com/open-ocpp-stack/ocpp-ts/issues/325),
[#346](https://github.com/open-ocpp-stack/ocpp-ts/pull/346), the codec-level split;
[#349](https://github.com/open-ocpp-stack/ocpp-ts/issues/349), the exact `anyURI` and
`fractionDigits`; [#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31) and
[#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55), which this blocks.
