---
status: "accepted"
date: 2026-12-19
decision-makers: Julien Herr
---

# Binding-aware payload contracts

## Context and Problem Statement

[#348](https://github.com/open-ocpp-stack/ocpp-ts/issues/348): a SOAP session
(`createSoapCsms`, `createSoapStation`, `openLogicalSession`) validates its payloads
with the OCPP-J validator of its offer, built from the 1.6 JSON schemas, and types its
handlers with the OCPP-J payload types. [#346](https://github.com/open-ocpp-stack/ocpp-ts/pull/346)
and [#355](https://github.com/open-ocpp-stack/ocpp-ts/pull/355) measured where the two
contracts differ ([the inventory](../soap.md#the-16-wsdls-and-json-schemas)). So a SOAP
session refuses a valid OCPP-S `MeterValues.req` without `meterValue`, and accepts what
only OCPP-J allows: an empty required list, an integer outside `xsd:int`, the unit
`Celcius`, an RFC 3339 `date-time` that is not an `xsd:dateTime`. And an outbound
payload that the SOAP encoder refuses settles today as a `transport` failure, not as an
invalid payload.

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
- Every OCPP-J API, type and behaviour is unchanged; no conformance claim widens.
- A conformance tool never gives a silent false positive: a binding without its own
  contract fails loudly, and nothing falls back to another binding's contract.

## Considered Options

D1, how a session gets the validator of its binding:

1. **A binding check through the transport SPI.** `/rpc/transport` exports
   `defineBindingOffer`, which takes a payload check instead of JSON schemas; the SOAP
   package exports `defineSoapOffer`, which passes `validateSoapPayload` over its 1.6
   dialect. `defineOffer` becomes JSON-only.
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

D3, what a refusal of the binding check is:

1. **A `ValidationFailure` of the version, its diagnostics in the existing categories**,
   so the CALLERROR codes, events and captures stay those of OCPP-J.
2. A failure type of its own per binding.

D4, the compatibility profiles of [ADR 0014](0014-opt-in-compatibility-profiles.md) on
a binding check:

1. **JSON-only for now**: a binding offer refuses any compatibility, the engine stays
   shared, and SOAP rules wait for a demonstrated interoperability need.
2. The existing profiles on SOAP sessions too.

## Decision Outcome

Option 1 of each. The owner approved D1, D2 and the reading of the model boundary on
2026-12-14, accepted D1 to D4 and the boundary amendments in the final review of the
record (#356), and accepted the record on 2026-12-19.

### D1: a binding check through the transport SPI

**Offers.** `defineOffer` is JSON-only, at compile time (`binding` is `"json"` or
omitted in its options) and at run time (`binding: "soap"` throws a `TypeError` that
names `defineSoapOffer`). There is no silent fallback and no deprecated compatibility
layer: the change is breaking, pre-1.0, with a `minor` changeset, a CHANGELOG
"Breaking" entry and a migration example in `docs/soap.md`:

```ts
// Before
const offer = defineOffer({ version: "1.6", binding: "soap", schemas });
// After
import { defineSoapOffer } from "@open-ocpp-stack/ocpp-ts-soap/transport";
const offer = defineSoapOffer({ extensions });
```

`defineSoapOffer` is the only way to build the offer of `createSoapCsms` and
`createSoapStation`; it takes `extensions`, and neither `schemas` nor
`compatibility` (D4), nor `capture`: what a capture gets comes from a compatibility
rule or a 2.1 CALLRESULTERROR, neither of which a 1.6 binding offer has (found in
the implementation, 2026-12-19). Applications still never import `/rpc/transport`. A SOAP
endpoint refuses, with a `TypeError`, an offer that `defineBindingOffer` did not create.

**The SPI.** `/rpc/transport` exports `defineBindingOffer({ version: "1.6", binding:
"soap", check, actions, extensions? })`. It names no SOAP type; `check` is a function of
JSON values:

```ts
interface PayloadTarget {
  readonly action: string;
  readonly kind: "request" | "response";
  /** The role that sent the CALL: for a response, the original requester. */
  readonly requester: Role;
}
interface BindingDiagnostic {
  /** RFC 6901 JSON Pointer into the payload; never a value. */
  readonly instancePath: string;
  /** The binding's own name of the broken constraint, as `minOccurs`. */
  readonly keyword: string;
  readonly category: Exclude<DiagnosticCategory, "limit">;
}
type BindingCheck = (target: PayloadTarget, payload: Payload) => BindingDiagnostic | undefined;
```

- The engine fills the target: an inbound CALL is requested by the peer, an outbound one
  by the session's role, and the response to a CALL keeps the requester of that CALL,
  in both directions.
- `check` gets a payload the engine owns, deeply frozen, never the caller's object.
- `undefined` means valid. A diagnostic means refused, never "unknown, try JSON": no
  path of the engine validates a binding payload with the JSON schemas.
- `check` must not throw. What it throws, or a return that is neither `undefined` nor a
  well-formed diagnostic, is a failure of the check and takes the engine's existing
  path for a validator that throws: an inbound CALL is answered `InternalError` with a
  `receive-error` event and its handler never runs; an inbound response settles the
  CALL as `invalid-response` ("could not be checked", `InternalError`); an outbound
  answer is not sent and the CALL is answered `InternalError`; an outbound CALL throws
  to the caller of `call`, at once, as today.
- `createValidator` gets an internal port, never public: the structural check that the
  JSON Schema engine performs today. An offer of `defineOffer` keeps the schema engine,
  unchanged; an offer of `defineBindingOffer` uses its check. What follows is the same
  for both: the extension registries (DataTransfer `vendorId`/`messageId` schemas and
  `dataEncoding`, with `decodedData`), `maxIssues`. The engine calls
  `validate` only; no binding validator has a typed `parse` of its own.
- Authorization runs first and is not the check's: an action the catalog refuses for
  the binding (`refusalOf`, `NotSupported` / `NotImplemented`) never reaches `check`.
  `defineSoapOffer` asserts at creation that its dialect has a message for every action
  the 1.6 SOAP catalog authorizes, both kinds, so the check's `unknown-action` is
  unreachable from an authorized action; it stays the validator's `NotImplemented`.

The SOAP codec keeps its own checks: the decoder refuses what the dialect cannot carry,
and the encoder refuses what it could not read back. The session check is the contract;
the codec checks are its first line on input and its last on output, as below.

### The four message paths

The engine keeps its order: **encode first, then check what the peer reads.** The
`Channel` reads each value of the caller's object once, and the check runs on the
payload decoded from the encoded text, so a getter, a proxy or a later mutation cannot
make the checked payload differ from the one sent. The SOAP channel already returns,
as `EncodedMessage.payload`, the decoding of the XML it wrote.

| Path                                    | A codec refusal                                                                                           | A check refusal                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Inbound CALL (peer's request)           | answered by the SOAP transport before any session, with the Fault ADR 0019 gives (`Sender` 400), as today | CALLERROR of the category's code, written as a `Sender` Fault (ADR 0019) |
| Inbound CALLRESULT (answer to our CALL) | the channel's `refused` message: the CALL settles `invalid-response`, as today                            | the CALL settles `invalid-response` with the failure, as on OCPP-J       |
| Outbound CALL (`call`)                  | **`invalid-payload` with a `ValidationFailure`, no longer `transport`** (below)                           | `invalid-payload` with the failure, nothing written, as on OCPP-J        |
| Outbound CALLRESULT (handler's answer)  | not sent; the CALL is answered `InternalError`, a `Receiver` Fault, as an answer the check refuses        | not sent; `InternalError`, a `Receiver` Fault, as on OCPP-J              |

The outbound CALL row is the one change of the engine's semantics: a channel may refuse
a payload in `encode`, and the SPI tells that refusal from a transport failure. The
channel returns, as the error of `encode`, a `PayloadRefusedError` that `/rpc/transport`
exports (as it exports `NotTransmittedError`), carrying one `BindingDiagnostic`; the
engine settles the CALL `invalid-payload` with the `ValidationFailure` built from it,
and keeps `transport` for every other error. The SOAP encoder reports the constraint it
refused (`element`, `minOccurs`, `maxOccurs`, `type`, `fractionDigits`) with the path
it already gives. The JSON channel never returns one, so OCPP-J is unchanged.

### D2: a binding parameter on the payload types

- `RequestOf<V, A, B extends BindingFor<V> = "json">` and `ResponseOf` take a binding,
  `"json"` by default, so every existing spelling means what it meant. A binding a
  version does not have (`RequestOf<"2.0.1", A, "soap">`) does not compile.
- The binding reaches every API built on them: `CallRequest`, `CallResponse` and
  `CallHandler` of `actions.ts`, the request of `call` and its `Operation` result,
  `onCall`, `onCalls`, the `handlers` of an endpoint and the answers handlers return,
  through `SessionWith<V, B, R, Vendor>`, which already carries `B`. A SOAP session has
  no SEND and no vendor actions (`VendorOf` is JSON-only); its DataTransfer registries
  keep their types. Middleware is untyped (`Payload`) and is unchanged.
- The variations are generated into the SDK as **types only** (`model/generated/v16-soap.ts`)
  from `packages/soap/src/generated/v16.ts`, the committed dialect, by a generator that
  reads no WSDL; `check` regenerates and compares it. A message whose OCPP-S shape is
  the OCPP-J one is an alias of its OCPP-J type; only the differing ones get a type of
  their own, built from the common types (`Omit` and override, nested types included,
  as `MeterValue` inside `StopTransaction.req`), never a second model.
- What a type can say, it says: `meterValue` optional in `MeterValues.req`, a required
  unbounded list as a readonly non-empty tuple `readonly [T, ...T[]]`, the unit without
  `Celcius`. What it cannot say (32-bit integers, `xsd:dateTime`, `anyURI`, `maxLength`,
  `fractionDigits`) stays with the check, as the OCPP-J types leave `format` and
  `maxLength` to their validator. The OCPP-J types do not move: since #431, their lists of
  `minItems` 1 are such tuples too.
- SOAP data contracts are acceptable in the model; SOAP or XML implementation code and
  dependencies are not. AGENTS.md, ADR 0017 and `docs/package-boundaries.md` say so
  ([amendment](0017-optional-soap-package-and-xml-policy.md#amendment-generated-soap-payload-types-2026-12-14)),
  and the boundary checks keep refusing any import of the SOAP package or of an XML
  library from the model and RPC.

Option 2 needs the session types, which live in the SDK, to be generic over a payload
map that only the SOAP package knows, and every handler type to thread it. Option 3
types a valid OCPP-S `MeterValues.req` as invalid.

### D3: a refusal is a `ValidationFailure`

The SDK maps the categories to the version's codes, and the failure is a
`ValidationFailure<"1.6">` with `keyword` set to the XSD constraint. This is the
internal vocabulary; on the wire, ADR 0019 decides the Fault, and maps every code below
but `NotImplemented` to `Sender`:

| XSD constraint                               | Category         | OCPP 1.6 code                  |
| -------------------------------------------- | ---------------- | ------------------------------ |
| `element` (a member the sequence lacks)      | `structure`      | `FormationViolation`           |
| `minOccurs`, `maxOccurs`                     | `occurrence`     | `OccurenceConstraintViolation` |
| `type`                                       | `type`           | `TypeConstraintViolation`      |
| `maxLength`, `enumeration`, `fractionDigits` | `value`          | `PropertyConstraintViolation`  |
| no message for the action and kind           | `unknown-action` | `NotImplemented`               |

Structural validation is distinct from action authorization (D1). No diagnostic carries
a value of the payload; `instancePath` is built from the keys of the payload, as every
producer of a diagnostic does today, and an event leaves the paths out as it does on
OCPP-J. `PayloadRefusedError` carries no value either.

### D4: compatibility profiles stay JSON-only

The profiles are selected by version, not by binding, and their rules read the
diagnostics of the JSON Schema engine and its private property lookup. So:

- `defineBindingOffer` and `defineSoapOffer` take no `compatibility`; a compatibility
  given for a binding offer is a `TypeError`. The compatibility engine stays shared and
  unchanged for OCPP-J.
- SOAP-specific rules are deferred until an interoperability need is demonstrated (the
  CXF Faults of [#341](https://github.com/open-ocpp-stack/ocpp-ts/issues/341) are a
  transport matter, not a payload rule).
- When a binding gets rules, any payload they normalize must pass that binding's check
  (the `accepts` the engine passes is the offer's validator, so it would be the binding
  check), never the JSON schemas.

### Consequences

- Good: a SOAP session accepts every payload its WSDL allows and only those, in both
  directions, and types its handlers accordingly. The 1.2 and 1.5 SOAP dialects (#55)
  need no redesign of the RPC engine or of the SPI: a dialect, its check through
  `defineBindingOffer`, its generated types and the binding of their versions.
- Good: no XML, WSDL or SOAP code in the SDK; the JSON install path is unchanged and
  `package:verify` still checks it.
- Bad: `defineOffer({ binding: "soap" })` is refused (breaking on the alpha);
  `RequestOf` gains a defaulted parameter.
- Bad: a generated SDK file depends on a committed file of another package; `check`
  keeps them in step.

### Confirmation

Session tests in both roles, red on `main` and green after, each in an inbound request,
an inbound response and an outbound CALL or answer:

- `MeterValues.req` without `meterValue` accepted; an empty `sampledValue` and
  `chargingSchedulePeriod` refused; an integer past 2^31 − 1 refused; `Celcius` refused;
  an RFC 3339 `date-time` that is not an `xsd:dateTime` refused;
- the #355 differences: a relative `location` (`anyURI`) accepted where `format: uri`
  refuses it, and a decimal past `fractionDigits` refused, outbound as
  `invalid-payload` and never `transport`;
- DataTransfer with a registry: `vendorId` / `messageId` schemas and `dataEncoding`
  apply on a SOAP session as on OCPP-J;
- compatibility isolation: `defineSoapOffer` has no `compatibility`, a binding offer
  given one throws, and OCPP-J profiles are untouched;
- a check that throws, or returns a malformed diagnostic, on each of the four paths,
  with the outcomes of D1;
- no fallback: a payload the JSON schemas accept and the check refuses is refused, one
  the JSON schemas refuse and the check accepts is accepted, on every path.

Type tests: a SOAP handler receives `RequestOf<"1.6", "MeterValues", "soap">`; binding
inference through `call`, `onCall`, `onCalls` and endpoint handlers; an answer with an
empty required list does not compile; a nested variation (`StopTransaction.req`
`transactionData`); a generic consumer over `B`; `RequestOf<"2.0.1", A, "soap">` does not
compile; `defineOffer({ binding: "soap" })` does not compile; vendor actions absent on a
SOAP session; every OCPP-J payload type identical before and after.

Also: `package:verify` and the boundary checks (no XML in the JSON install path); ROADMAP
and the qualification matrix name the contract without widening any claim.

## More Information

[#325](https://github.com/open-ocpp-stack/ocpp-ts/issues/325),
[#346](https://github.com/open-ocpp-stack/ocpp-ts/pull/346), the codec-level split;
[#349](https://github.com/open-ocpp-stack/ocpp-ts/issues/349) and
[#355](https://github.com/open-ocpp-stack/ocpp-ts/pull/355), the exact `anyURI` and
`fractionDigits`; [#31](https://github.com/open-ocpp-stack/ocpp-ts/issues/31) and
[#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55), which this blocks.
