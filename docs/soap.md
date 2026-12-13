# SOAP codec

`@open-ocpp-stack/ocpp-ts-soap` reads and writes OCPP-S messages: SOAP 1.2 envelopes
with WS-Addressing headers, for the OCPP 1.6 SOAP services. It is a separate,
opt-in package ([ADR 0017](decisions/0017-optional-soap-package-and-xml-policy.md)):
the JSON packages never import it, and it depends on `fast-xml-parser`. Its HTTP
transport is under way (#31): the [channel of a session](#the-channel-of-a-session) is
written, internal until the endpoints that use it. It has no 1.2 or 1.5 dialect yet (#55).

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
and a decimal without an exponent, exactly: the digits of the number's shortest
round-trip form, so that it reads back as the same number however small or large.
It refuses a member the type does not have, a missing required member, a hole of a
sparse list, a value of another type, an `xsd:int` out of range, an
`xsd:dateTime` outside its lexical space or whose date does not exist and a
string XML cannot carry, with the JSON Pointer of the member. An `xsd:dateTime`
is XSD 1.0's: year 0000 is refused, a day past its month's too, and 29 February
only in a leap year of the proleptic Gregorian calendar, where 1.0, having no
year zero, counts -0001 as a leap year.

Whatever the encoder writes, `decodeSoap` reads back in the receiving role, within
the default limits, with the same payload and headers, except what XML cannot
tell apart: `-0` reads as `0`, and an empty optional list as an absent member.
`packages/soap/test/codec-properties.test.ts` checks it on every operation of both
services.

The decoder checks the sequence, the occurrences and the lexical space of the
numbers, the booleans (`true`, `false`, `1`, `0` and nothing else) and the
`xsd:dateTime`s, by the same rule as the encoder, and collapses the whitespace of every type but `string`. It does
not check the facets of the simple types: hand the payload to the 1.6 validator.

That validator is OCPP-J's, and it is not a complete normative validation of
OCPP-S. The one difference known between the WSDL and the JSON schema is
`MeterValues.req` `meterValue`, optional in the WSDL and required in JSON: a
`MeterValues` request without it is a valid OCPP-S message that the JSON
validator refuses. An OCPP-S validation of its own is
[#325](https://github.com/open-ocpp-stack/ocpp-ts/issues/325); the OCPP-J
validator is not relaxed for it.

## Addressing and correlation

A request carries `chargeBoxIdentity`, `Action`, `MessageID`, `ReplyTo` (anonymous
unless given), `To` and, when given, `From` and `FaultTo`: a station's `From` is the
address of its own service, where the CSMS calls it back. A response carries
`Action` and `RelatesTo`, and `MessageID` and `To` when given. `isReplyTo(request,
message)` tells whether a response or a Fault relates to a request; it does not
check the action, which the transport of #31 will. Every header but `From`,
`ReplyTo` and `FaultTo` is written with `mustUnderstand="true"`.

The encoder refuses an addressing value the decoder would not read back as given,
as `invalid-addressing` with the header's name: not a string, not XML text, empty,
or not already collapsed as an `xsd:anyURI` (leading, trailing or repeated white
space, a tab or a line end). `chargeBoxIdentity` is an `xsd:string`: any XML text.

### The SOAP 1.2 and WS-Addressing subset

The decoder implements the part of SOAP 1.2 and WS-Addressing 1.0 that OCPP-S
uses, and refuses what it would otherwise have to get wrong:

| Feature                                    | Behaviour                                                                                                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header blocks (SOAP 1.2 Part 1 §5.2)       | namespace qualified, or `invalid-header`                                                                                                                                         |
| `role` (§2.2, §5.2.2)                      | an endpoint plays the ultimate receiver and `next`; a block with no `role` or one of those is processed, any other (`none` included) is not, even WS-Addressing's                |
| `mustUnderstand`, `relay` (§5.2.3, §5.2.4) | an `xsd:boolean` (white space collapsed), or `invalid-header`; an unknown block for this node marked `mustUnderstand` is `header-not-understood`                                 |
| `encodingStyle` (§5.1.1)                   | document-literal only: on the body entry or a header read, `unsupported-encoding` (`DataEncodingUnknown`); on `Envelope`, `Header` or `Body`, `not-an-envelope`                  |
| `Envelope`, `Header`, `Body` attributes    | namespace qualified only, or `not-an-envelope`                                                                                                                                   |
| `From`, `ReplyTo`, `FaultTo`               | read, each an endpoint reference: `Address`, then at most one `ReferenceParameters` and one `Metadata`, then extensions                                                          |
| Reference parameters (SOAP Binding §2.3)   | a reply would have to echo them as headers, which the codec does not write: a non-empty `ReferenceParameters` is `unsupported-header`                                            |
| Fault action (SOAP Binding §6, Core §6)    | `http://www.w3.org/2005/08/addressing/soap/fault` or `http://www.w3.org/2005/08/addressing/fault`, or `action-mismatch`: the WSDLs declare no fault                              |
| Fault structure (Part 1 §5.4)              | `Code`, `Reason`, then at most one `Node`, `Role`, `Detail` in this order; `Value` then at most one `Subcode`; one or more `Text` with `xml:lang`; anything else `invalid-fault` |

## Faults

`encodeSoapFault({ code, subcodes, reason, lang, addressing })` writes a SOAP 1.2
Fault (`Sender`, `Receiver`, `MustUnderstand`, `VersionMismatch`,
`DataEncodingUnknown`), with nested subcodes and, when it answers a request,
`RelatesTo` and the WS-Addressing fault action. A sparse list of subcodes is
refused as `invalid-text`, as a hole of a payload list is. Never put a value of the peer's
message in `reason`. A decoded Fault gives its code, subcodes, reason texts and
whether it had a `Detail`, which is not read.

## The channel of a session

`createSoapChannel` (internal, `src/channel.ts`) is the `Channel` of one logical
session ([transport SPI](transport-spi.md), [ADR 0019](decisions/0019-soap-transport-and-callbacks.md)):
the engine's messages as envelopes, each CALL on an HTTP exchange of its own, each reply
on the exchange of its request. It takes the dialect, its role, the station identity,
an injected `fetch` and a `destination()` (the address and the headers for that address
alone), and the transport hands it the requests it decoded and authorized.

| Step               | Rule                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encoding a CALL    | no HTTP resource: the envelope, `MessageID` an absolute IRI (`urn:uuid:` for a lowercase UUID, `urn:ocpp-ts:id:` otherwise), `To` the destination, `From` the side's own service; the payload the engine checks is the one decoded back from the envelope; the encoding carries its own opaque `meta`                                               |
| No destination     | `transport`, with a `NotTransmittedError`: nothing is sent                                                                                                                                                                                                                                                                                          |
| Writing it         | only a text with the `meta` of the channel's own encoding; the destination is read again: changed since the encoding, `transport`; otherwise `fetch` gets a POST, `redirect: "manual"`, and the write resolves at once, without waiting for the response                                                                                            |
| An HTTP answer     | a redirect, a media type other than UTF-8 `application/soap+xml`, a `Content-Length` past `limits.maxBytes`, a body past it, failing or not UTF-8: the request left, so the CALL is lost as `outcome-unknown` (a `SoapHttpError`); the body is cancelled, the reader released                                                                       |
| Its envelope       | read as a stream within `limits.maxBytes`, under the exchange's signal, by the SDK's `readBoundedBody`; a `Content-Type` action other than the `Action`, a `RelatesTo` other than the `MessageID`, a response of another action, a response off HTTP 200, a `Sender` Fault off 400 or another Fault off 500 are refused replies: `invalid-response` |
| A correlated Fault | `remote`, its `code` the Fault code, `description` its first reason, `details.subcodes`                                                                                                                                                                                                                                                             |
| A failed exchange  | `lost`: `outcome-unknown` by default; `transport` (a `NotTransmittedError`) only when the option `notTransmitted(cause)` says the client never sent it, such as `isConnectFailure` (an allowlist of connection codes along a bounded, cycle-safe cause chain); never retried, and the session stays                                                 |
| Giving up          | a CALL canceled, past its deadline or ended with the session has its exchange released at once: lost for the engine, aborted, and a late response has its body cancelled and no effect; never the peer's operation                                                                                                                                  |
| A request          | an opaque exchange id of the channel's own is what the engine knows it by, never its `MessageID`; one exchange per `MessageID` in progress, a second refused `Sender`, `wsa:InvalidAddressingHeader`/`wsa:DuplicateMessageID`                                                                                                                       |
| Its addresses      | a non-anonymous `ReplyTo` or `FaultTo` is refused `Sender`, `wsa:InvalidAddressingHeader`/`wsa:OnlyAnonymousAddressSupported`: no asynchronous reply                                                                                                                                                                                                |
| Its reply          | a response on HTTP 200; a CALLERROR as a Fault naming only its code: `Sender` on 400 for `FormationViolation`, `ProtocolError`, `TypeConstraintViolation`, `PropertyConstraintViolation` and `OccurenceConstraintViolation`, `Receiver` on 500 for any other                                                                                        |
| Its Fault action   | `http://www.w3.org/2005/08/addressing/fault` (`WSA_ADDRESSING_FAULT_ACTION`) for a WS-Addressing fault, `.../addressing/soap/fault` (`WSA_FAULT_ACTION`) for any other                                                                                                                                                                              |
| Its lifetime       | at most `requestMs` (60 s): an engine that never replies has the exchange answered `Receiver`                                                                                                                                                                                                                                                       |
| An aborted request | forgotten: answered `Receiver`, its reply never written; the abort listener goes once it is answered                                                                                                                                                                                                                                                |
| The end            | every CALL's exchange aborted, every waiting request answered `Receiver`, then the engine told                                                                                                                                                                                                                                                      |

Implementation policy, not OCPP-S ([ADR 0019 amendment](decisions/0019-soap-transport-and-callbacks.md#amendment-the-channel-2026-12-13)):
which codes blame the sender, the opaque exchange ids, the admission of one exchange per
`MessageID`, `requestMs`, an HTTP answer that is not SOAP as `outcome-unknown`, and the
statuses a response and a Fault must come with (SOAP 1.2 Part 2 §7.5.2.2 for the server side). The payloads are
checked by the OCPP-J validator of the offer, so the known divergence of the 1.6 WSDLs
from the JSON schemas stays explicit (#325).

## Refusals

Every failure of `decodeSoap` names a `reason`, the `faultCode` its sender is owed,
and where (`path`: a header block or a JSON Pointer), never a value of the message.

| `reason`                                                       | When                                                                                | `faultCode`           |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------- |
| `too-large`, `too-deep`                                        | over `limits.maxBytes` (262,144) or `limits.maxDepth` (32)                          | `Sender`              |
| `too-many-elements`, `too-many-attributes`                     | over `limits.maxElements` (16,384) or `limits.maxAttributes` (32) of an element     | `Sender`              |
| `doctype`, `entity`, `processing-instruction`, `malformed-xml` | the [XML policy](decisions/0017-optional-soap-package-and-xml-policy.md#xml-policy) | `Sender`              |
| `version-mismatch`                                             | a SOAP 1.1 envelope, or one of another namespace                                    | `VersionMismatch`     |
| `not-an-envelope`                                              | not one `Envelope`, optional `Header`, one `Body` entry                             | `Sender`              |
| `header-not-understood`                                        | an unknown block marked `mustUnderstand`                                            | `MustUnderstand`      |
| `invalid-header`                                               | a header owed is missing, empty, repeated or malformed                              | `Sender`              |
| `unsupported-header`                                           | an endpoint reference with reference parameters                                     | `Sender`              |
| `unsupported-encoding`                                         | an `encodingStyle` on the body entry or a header read                               | `DataEncodingUnknown` |
| `unknown-operation`                                            | a body element no operation of the role reads                                       | `Sender`              |
| `action-mismatch`                                              | `Action` is not the body element's                                                  | `Sender`              |
| `invalid-body`                                                 | the body breaks its XSD sequence or a lexical space                                 | `Sender`              |
| `invalid-fault`                                                | a Fault outside the structure of SOAP 1.2 Part 1 §5.4                               | `Sender`              |

A limit that is not a positive integer, a text that is not a string, or a role
that is neither `csms` nor `station`, is a `TypeError`. Any other input, the
parser's own failures included, is a refusal: `packages/soap/test/codec-properties.test.ts`
checks that no text makes the decoder throw.
