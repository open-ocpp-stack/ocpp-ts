# SOAP codec

`@open-ocpp-stack/ocpp-ts-soap` reads and writes OCPP-S messages: SOAP 1.2 envelopes
with WS-Addressing headers, for the OCPP 1.6 SOAP services. It is a separate,
opt-in package ([ADR 0017](decisions/0017-optional-soap-package-and-xml-policy.md)):
the JSON packages never import it, and it depends on `fast-xml-parser`. It has no
HTTP transport yet (#31) and no 1.2 or 1.5 dialect yet (#55).

| Import suffix | Gives                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| none          | `encodeSoapRequest`, `encodeSoapResponse`, `encodeSoapFault`, `decodeSoap`, `isReplyTo`, `soapContentType`, the namespaces and the types |
| `/v16`        | `dialect`: the 1.6 services, generated from the pinned WSDLs, frozen                                                                     |

## Services and roles

A version has two services: `dialect.services.csms`, which a CSMS exposes and a
station calls (CentralSystemService, `urn://Ocpp/Cs/2015/10/`), and
`dialect.services.station`, which a station exposes for the CSMS's calls
(ChargePointService, `urn://Ocpp/Cp/2015/10/`). DataTransfer is in both.

- `encodeSoapRequest(dialect, { sender, action, chargeBoxIdentity, payload, addressing })`
  writes a request of `sender` to its peer's service. `action` is typed by
  `CallAction<"1.6", sender, "soap">` and `payload` by `RequestOf`: the 1.6 actions
  that only have a JSON binding (the Security Whitepaper's) are refused.
- `encodeSoapResponse(dialect, { requester, action, payload, addressing })` writes
  the response to a request of `requester`, with `RelatesTo`.
- `decodeSoap(dialect, text, { role, limits })` reads a request for the service of
  `role`, a response of its peer's, or a Fault.

```ts
import { decodeSoap, encodeSoapResponse, isReplyTo } from "@open-ocpp-stack/ocpp-ts-soap";
import { dialect } from "@open-ocpp-stack/ocpp-ts-soap/v16";
import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const validator = createValidator({ version: "1.6", schemas });

function onPost(body: string) {
  const read = decodeSoap(dialect, body, { role: "csms" });
  if (!read.ok) return read.error.faultCode; // answer with encodeSoapFault
  if (read.value.kind !== "request") return "Sender";
  const valid = validator.validate(read.value.action, "request", read.value.payload);
  // ...
}
```

## Payloads

A payload is the JSON value OCPP-J 1.6 gives the same message: a member per
element, an array for an element of `maxOccurs="unbounded"`, numbers for `xsd:int`
and `xsd:decimal`, booleans for `xsd:boolean`, strings otherwise. The encoder
writes the members in the order of the WSDL, whatever their order in the payload,
and a decimal without an exponent. It refuses a member the type does not have, a
missing required member, a value of another type, an `xsd:int` out of range and a
string XML cannot carry, with the JSON Pointer of the member.

The decoder checks the sequence, the occurrences and the lexical space of the
numbers and booleans, and collapses the whitespace of every type but `string`. It
does not check the facets of the simple types: hand the payload to the 1.6
validator. The one difference between the WSDL and the JSON schema is
`MeterValues.req` `meterValue`, optional in the WSDL and required in JSON.

## Addressing and correlation

A request carries `chargeBoxIdentity`, `Action`, `MessageID`, `ReplyTo` (anonymous
unless given), `To` and, when given, `From`: a station's `From` is the address of
its own service, where the CSMS calls it back. A response carries `Action` and
`RelatesTo`, and `MessageID` and `To` when given. `isReplyTo(request, message)`
tells whether a response or a Fault relates to a request. Every header but
`From` and `ReplyTo` is written with `mustUnderstand="true"`.

## Faults

`encodeSoapFault({ code, subcodes, reason, lang, addressing })` writes a SOAP 1.2
Fault (`Sender`, `Receiver`, `MustUnderstand`, `VersionMismatch`,
`DataEncodingUnknown`), with nested subcodes and, when it answers a request,
`RelatesTo` and the WS-Addressing fault action. Never put a value of the peer's
message in `reason`. A decoded Fault gives its code, subcodes, reason texts and
whether it had a `Detail`, which is not read.

## Refusals

Every failure of `decodeSoap` names a `reason`, the `faultCode` its sender is owed,
and where (`path`: a header block or a JSON Pointer), never a value of the message.

| `reason`                                                       | When                                                                                | `faultCode`       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------- |
| `too-large`, `too-deep`                                        | over `limits.maxBytes` (262,144) or `limits.maxDepth` (32)                          | `Sender`          |
| `doctype`, `entity`, `processing-instruction`, `malformed-xml` | the [XML policy](decisions/0017-optional-soap-package-and-xml-policy.md#xml-policy) | `Sender`          |
| `version-mismatch`                                             | a SOAP 1.1 envelope, or one of another namespace                                    | `VersionMismatch` |
| `not-an-envelope`                                              | not one `Envelope`, optional `Header`, one `Body` entry                             | `Sender`          |
| `header-not-understood`                                        | an unknown block marked `mustUnderstand`                                            | `MustUnderstand`  |
| `invalid-header`                                               | a header owed is missing, empty, repeated or malformed                              | `Sender`          |
| `unknown-operation`                                            | a body element no operation of the role reads                                       | `Sender`          |
| `action-mismatch`                                              | `Action` is not the body element's                                                  | `Sender`          |
| `invalid-body`                                                 | the body breaks its XSD sequence or a lexical space                                 | `Sender`          |
| `invalid-fault`                                                | a Fault without one code of SOAP 1.2 or a reason                                    | `Sender`          |

A limit that is not a positive integer, or a role that is neither `csms` nor
`station`, is a `TypeError`.
