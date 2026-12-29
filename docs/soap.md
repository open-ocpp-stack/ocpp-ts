# SOAP codec

`@open-ocpp-stack/ocpp-ts-soap` reads and writes OCPP-S messages: SOAP 1.2 envelopes
with WS-Addressing headers, for the OCPP 1.2, 1.5 and 1.6 SOAP services. It is a separate,
opt-in package ([ADR 0017](decisions/0017-optional-soap-package-and-xml-policy.md)):
the JSON packages never import it, and it depends on `fast-xml-parser`. Its HTTP
transport (#31) is `/transport`: a [station and a CSMS](#endpoints) on the SDK's
engine, over the [channel of a session](#the-channel-of-a-session). Its runs against
SteVe and Java-OCA-OCPP are in [SOAP interoperability](interop/soap.md). The codec
also has the [1.2 and 1.5 dialects](#the-12-and-15-dialects) (#55), and their
sessions: [one version per endpoint](#one-version-per-endpoint).

| Import suffix | Gives                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| none          | `encodeSoapRequest`, `encodeSoapResponse`, `encodeSoapFault`, `decodeSoap`, `isReplyTo`, `soapContentType`, the namespaces and the types |
| `/v12`        | `dialect`: the 1.2 services, generated from the pinned WSDLs, frozen                                                                     |
| `/v15`        | `dialect`: the 1.5 services, generated from the pinned WSDLs, frozen                                                                     |
| `/v16`        | `dialect`: the 1.6 services, generated from the pinned WSDLs, frozen                                                                     |
| `/transport`  | `createSoapCsms`, `createSoapStation`, `callbackAllowlist`, `normalizeCallback`, `isConnectFailure`, `SoapHttpError` and their types     |

## Services and roles

A version has two services: `dialect.services.csms`, which a CSMS exposes and a
station calls (CentralSystemService, `urn://Ocpp/Cs/2015/10/`), and
`dialect.services.station`, which a station exposes for the CSMS's calls
(ChargePointService, `urn://Ocpp/Cp/2015/10/`). DataTransfer is in both.

- `encodeSoapRequest(dialect, { sender, action, chargeBoxIdentity, payload, addressing })`
  writes a request of `sender` to its peer's service. `action` is typed by
  `CallAction<"1.6", sender, "soap">` and `payload` by `RequestOf<"1.6", action, "soap">`
  ([Payload types](#payload-types)): the 1.6 actions
  that only have a JSON binding (the Security Whitepaper's) are refused.
- `encodeSoapResponse(dialect, { requester, action, payload, addressing })` writes
  the response to a request of `requester`, with `RelatesTo`, its `payload` typed by
  `ResponseOf<"1.6", action, "soap">`.
- `decodeSoap(dialect, text, { role, limits })` reads a request for the service of
  `role`, a response of its peer's, or a Fault.

```ts
import { decodeSoap, validateSoapPayload } from "@open-ocpp-stack/ocpp-ts-soap";
import { dialect } from "@open-ocpp-stack/ocpp-ts-soap/v16";

function onPost(body: string) {
  const read = decodeSoap(dialect, body, { role: "csms" });
  if (!read.ok) return read.error.faultCode; // answer with encodeSoapFault
  if (read.value.kind !== "request") return "Sender";
  const { action, sender, payload } = read.value;
  const valid = validateSoapPayload(
    dialect,
    { requester: sender, action, kind: "request" },
    payload,
  );
  if (!valid.ok) return "Sender";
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
string XML cannot carry, an `xsd:anyURI` not collapsed or outside its lexical
space, and a decimal with more fraction digits than its `fractionDigits`, which
the decoder decides on the text, with the JSON Pointer of the member. An `xsd:dateTime`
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
`xsd:dateTime`s and `xsd:anyURI`s, by the same rule as the encoder, and collapses
the whitespace of every type but `string`. Of the facets it checks `fractionDigits`
only: on the collapsed text, once it is a decimal of the lexical space and before
`Number` reads it, since the number can round digits away
(`0.30000000000000000001` is the double `0.3`). It counts the digits of the value,
trailing zeros being none (`1.50` has one), in one pass over the text
([#349](https://github.com/open-ocpp-stack/ocpp-ts/issues/349)).
A decimal is otherwise a double: one with more significant digits than a double
holds reads rounded. For the other facets, hand the payload to
[`validateSoapPayload`](#ocpp-s-validation).

An `xsd:anyURI` is XSD 1.0's (XML Schema Part 2 §3.2.17): a string which, escaped
as XLink 1.0 §5.4 says (non-ASCII characters, controls, the space and the RFC 2396
§2.4.3 excluded characters but `#`, `%`, `[` and `]`), is a URI reference of RFC
2396 §4.3 as RFC 2732 amends it, an IPv6 host as RFC 2373 §2.2 writes it. A
relative reference is one, the empty string too, and `?y` alone, which Appendix C.1
of RFC 2396 resolves although its grammar has no path for it.
`node scripts/measure-anyuri.mjs` (by hand, with a JDK) asks the JDK's Xerces
about 13,881 references, hand-picked and generated with a fixed seed, and fails
unless it gets exactly one verdict, `0` or `1`, for each. Xerces differs on 23,
all in two families where this package follows RFC 2396: `//`, an empty server
(§3.2.2), is a reference, and an opaque part that starts with a bracket (`a:[b]`,
`http:]`) is not, `uric_no_slash` (§3) having none. The headers' addresses are collapsed, not checked
against this grammar.

## OCPP-S validation

`validateSoapPayload(dialect, { requester, action, kind }, payload)` checks a
payload as the WSDL defines its message
([#325](https://github.com/open-ocpp-stack/ocpp-ts/issues/325)): the operation is
`action` of the service of `requester`'s peer, its `request` or its `response`.
It is the validation of OCPP-S, not of OCPP-J: `/validation/v16` stays the OCPP-J
validator, unchanged, and where the two bindings differ, the WSDL decides here. It is
also what a SOAP session checks its payloads with, through the offer of
`defineSoapOffer` (see [Offers](#offers)).

| Checks                                                   | Refused as `constraint`                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------- |
| The sequence of a complex type (XML Schema Part 1 §3.8)  | `element`: a member the type does not have                          |
| `minOccurs` of an element (Part 1 §3.9)                  | `minOccurs`: a required member absent, a required list `[]`         |
| `maxOccurs="1"`                                          | `maxOccurs`: an array where one value is owed                       |
| The lexical and value space of its primitive (Part 2 §3) | `type`, a list given as a scalar and an object as a scalar included |
| `xs:maxLength` (Part 2 §4.3.3), in characters            | `maxLength`                                                         |
| `xs:enumeration` (Part 2 §4.3.5)                         | `enumeration`                                                       |
| `xs:fractionDigits` (Part 2 §4.3.12)                     | `fractionDigits`                                                    |

The primitives are those of the codec: an `xsd:int` is 32 bits, an
`xsd:dateTime` is XSD 1.0's, an `xsd:decimal` a finite number, an `xsd:boolean` a
boolean. A failure is `{ reason: "invalid-payload", constraint, path }`, with the
JSON Pointer of the first member refused in the order of the WSDL, or
`{ reason: "unknown-action" }`; it never names a value. A refused request is the
sender's: answer it with a `Sender` Fault. The facets are in the dialect, generated
from the pinned WSDLs beside each element's type (`maxLength`, `enumeration`,
`fractionDigits`, the only ones the 1.6 WSDLs use).

On a payload, `fractionDigits` is counted on the decimal the encoder would write
for the number, and an `xsd:anyURI` must be collapsed already, since only such a
one reads back as given. Whether a string is text XML can carry is the encoder's to
refuse (`invalid-text`). A payload `decodeSoap` read has had its `fractionDigits`
decided on the text already.

### The 1.6 WSDLs and JSON schemas

Every difference between the pinned 1.6 WSDLs and the 1.6 JSON schemas, facets
included; `packages/soap/test/dialect.test.ts` pins the list, and
`packages/soap/test/validation.test.ts` checks each row against both validators.
Element order, enumeration order and the case-insensitive `CiString` types are
the same, or say nothing of validity.

| Where                                                                                                                    | OCPP-S (WSDL)                                                            | OCPP-J (JSON schema)                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `MeterValues.req` `meterValue`                                                                                           | optional (`minOccurs="0"`)                                               | required                                                                                                          |
| `SampledValue` lists (`MeterValues.req`, `StopTransaction.req` `transactionData`), `chargingSchedulePeriod` (3 messages) | one item at least (`minOccurs="1"`)                                      | `[]` allowed (no `minItems`)                                                                                      |
| `SampledValue.unit` (`MeterValues.req`, `StopTransaction.req`)                                                           | `Celsius`                                                                | `Celsius` and `Celcius`                                                                                           |
| every integer (46 elements)                                                                                              | `xsd:int`, 32 bits                                                       | `integer`, unbounded                                                                                              |
| every timestamp                                                                                                          | `xsd:dateTime`: time zone optional, `T` and `Z` upper case, no second 60 | RFC 3339 `date-time`: offset required, `t`/`z` allowed, leap second                                               |
| `GetDiagnostics.req`, `UpdateFirmware.req` `location`                                                                    | `xsd:anyURI`: an RFC 2396 reference, relative ones included              | `format: "uri"`                                                                                                   |
| `ChargingSchedulePeriod.limit`, `ChargingSchedule.minChargingRate`                                                       | `fractionDigits="1"`                                                     | `multipleOf: 0.1`, with the engine's tolerance ([ADR 0004](decisions/0004-in-house-json-schema-subset-engine.md)) |

The JSON type of a payload follows the JSON schemas: a SOAP `MeterValues.req`
without `meterValue` is not a `RequestOf<"1.6", "MeterValues">`, and is a
`RequestOf<"1.6", "MeterValues", "soap">` (see [Payload types](#payload-types)). OCPP 1.2 and 1.5
have no SOAP dialect here yet; their JSON schemas are derived from their WSDLs
([OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md)), and the same inventory is to be
made when their dialects are generated (#55).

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

`encodeSoapFault({ code, subcodes, reason, lang, addressing, action, problemAction })` writes a SOAP 1.2
Fault (`Sender`, `Receiver`, `MustUnderstand`, `VersionMismatch`,
`DataEncodingUnknown`), with nested subcodes and, when it answers a request,
`RelatesTo` and the WS-Addressing fault action. A sparse list of subcodes is
refused as `invalid-text`, as a hole of a payload list is. The peer reads
`reason`, and may log it: give it a text that the application chose, never a secret, nor
what a message or an error says as it is. The diagnostics of the SDK never go in it. A decoded Fault gives its code, subcodes, reason texts and
whether it had a `Detail`, which is not read. `action` is `WSA_FAULT_ACTION` by
default, `WSA_ADDRESSING_FAULT_ACTION` for a WS-Addressing fault; `problemAction`
writes the `wsa:ProblemAction` detail of a `wsa:ActionNotSupported` fault
(WS-Addressing 1.0 SOAP Binding §6.4.1).

`decodeSoap(dialect, text, { role, reply: true })` gives a failure the `reply` its
Fault is addressed with: the refused message's `MessageID` and `Action`, when its
headers read. These are peer values, for addressing that Fault only, never for an
event, an error or a log; without the option, a failure names no value of the message.

### Faults of an Apache CXF peer

A peer built on Apache CXF, such as SteVe 3.15.0, addresses a Fault the WSDL does
not declare with CXF's default action, `<namespace>:<port type>:<operation>:Fault:<name>`
(the WS-Addressing 1.0 Metadata §4.4.4 pattern), where CXF takes the name from the class
of the exception thrown: SteVe throws `org.apache.cxf.binding.soap.SoapFault`, hence
`...:Fault:SoapFault`. It also answers a `Sender` Fault on HTTP
500 ([#341](https://github.com/open-ocpp-stack/ocpp-ts/issues/341)). Neither is OCPP-S
1.6, whose WSDLs declare no fault, so both are refused by default: the CALL fails
`invalid-response`. `cxfFaultAction(service, operation)` gives that action, from the
`portType` each service of a dialect now carries.

`soap: { cxfFaults: true }` on `createSoapStation` or `createSoapCsms` (and
`cxfFaults` on the channel) reads such a Fault, and only that one: the CXF action
with the name `SoapFault`, SteVe's, of the operation called, of the service called, correlated by `RelatesTo`, on its own
status or, for `Sender`, on 500. The CALL then fails `remote` with the Fault's code,
and `details.deviations` names what was tolerated: `cxf-fault-action`, and
`sender-on-500` when it applied. A standard Fault has no `deviations`. The CXF action of
another operation or service, a CXF Fault on 200, a `Receiver` on 400 and an
uncorrelated Fault stay refused, and so does the action of a CXF service that threw
another exception (`...:Fault:UnsupportedOperationException`, measured against a CXF 4.2.5
station generated from the 1.6 WSDLs). `decodeSoap` takes the same exception as
`faultActions`, a list of actions a Fault may carry besides the WS-Addressing ones. This
is a tolerance for evidence against such a peer, not a conformance claim: nothing the
SDK writes changes.

## Endpoints

`createSoapCsms` and `createSoapStation`, from `/transport`, are the application API
of OCPP-S ([ADR 0019](decisions/0019-soap-transport-and-callbacks.md)): applications
never import `/rpc/transport`. Each takes the options of `createCsms` /
`createStation` (`offers` of [`defineSoapOffer()`](#offers),
clock, scheduler, ids, limits, deadlines, middleware, handlers) and gives `endpoint`,
for `onEvent`, and a runtime-neutral `handle(request)`: a WHATWG `Request` is a
`SoapHttpRequest`, and the `{ status, headers, body }` it resolves with makes a
`Response`. `handle` never rejects. The host's HTTP or HTTPS server owns TLS, client
certificates and timeouts; the injected `fetch` owns those of the CALLs, and the
destination it connects to (DNS rebinding).

A request to the CSMS goes through five steps, answered at the first that refuses it.
An answer with no envelope is a bare HTTP status; a SOAP Fault answers only a message
that was read: `Sender` on 400, `Receiver` on 500.

| Step              | Rule                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Before            | stopped: 503; not `POST`: 405 with `Allow: POST`                                                                                                                                                                                                                                                                                                                                                                         |
| 1. Authentication | `authenticate(request)`, before any byte of the body is read: `undefined` is 401, with the `unauthorizedHeaders` the host gives (a `WWW-Authenticate` challenge: no scheme imposed), a throw 500. Then a media type other than `application/soap+xml` is 415                                                                                                                                                             |
| 2. Decoding       | a declared or read body past `soap.maxBytes` (262,144): 413; not UTF-8: `Sender`; a refusal of the codec: its Fault code, related to the request when its `MessageID` read; a non-anonymous `ReplyTo` or `FaultTo`: `Sender`, `wsa:OnlyAnonymousAddressSupported`                                                                                                                                                        |
| An unknown action | an `Action` no operation of the service has, whatever the body: `Sender`, `wsa:ActionNotSupported`, with the `wsa:ProblemAction` detail and the WS-Addressing fault action. A known `Action` on another operation's body is an `action-mismatch` `Sender`                                                                                                                                                                |
| 3. Identity       | `authorizeIdentity(principal, identity)`: only `true` authorizes; otherwise 403, no session, and the callback policy never runs                                                                                                                                                                                                                                                                                          |
| 4. Callback       | the `From` of the request: normalized (WHATWG), `https:` only (`http:` with `allowInsecureHttp`), no userinfo or fragment, then `acceptCallback(identity, url)`                                                                                                                                                                                                                                                          |
| 5. Session        | the identity's, created on its first request; past `soap.maxSessions` (1,024) a new identity is 503. `onSession(session, identity)`, sync or async, runs once: the session serves requests only once it succeeded, and a failure ends and removes it, its waiting requests answered `Receiver`. The wait ends with the session (`close`, expiry) and with the client (its `signal`), even when `onSession` never settles |

A client gone (the request's `signal` aborted) after step 3 or 4 changes nothing: no
session is created, and no callback set. A session ended while a request of its
identity was at step 4 is not recreated by that request: it gets 503.

| Callback rule     | Behaviour                                                                                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required policy   | `acceptCallback` has no default; `callbackAllowlist([...])` accepts exact origins, each optionally with an exact `path` or under a `pathPrefix`, segment by segment                                                              |
| Ambiguous paths   | with a `path` or a `pathPrefix`, a path that is not plain (percent-encoding such as `%2F` or `%5C`, `;` parameters, an empty segment) is refused: a reverse proxy or the station may decode it otherwise                         |
| Identity          | `callbackAllowlist` gives every identity the same addresses: it does not bind an address to a station. A policy keyed on `identity` does                                                                                         |
| A changed address | applied in the order its validation started: the newer verdict wins, whatever order the policies end in, and a validation older than the session never applies to it                                                             |
| A refused address | fails closed: the callback is disabled, never called, until an address is accepted again; `onCallbackRefused({ identity, reason })`, `reason` one of `malformed`, `scheme`, `policy`, `failed` (the policy threw), never the URL |
| No `From`         | the current state is kept                                                                                                                                                                                                        |
| No address        | the CSMS's CALLs fail as `transport` (`NotTransmittedError`), nothing sent                                                                                                                                                       |
| Credentials       | `callbackHeaders(identity, url)`, for that address alone; nothing received is reused                                                                                                                                             |
| Redirects         | never followed: a 3xx answer leaves the CALL `outcome-unknown`                                                                                                                                                                   |
| Private addresses | allowed when the policy accepts them; `() => true` is for test benches only                                                                                                                                                      |

What stays the host's: a deadline on receiving the body (`soap.requestMs` only bounds
a request once admitted, from its session on), a limit on concurrent requests and
connections, deadlines on `authenticate`, `authorizeIdentity` and `acceptCallback`,
and aborting the request's `signal` when the client goes. A body the transport did
not read (a refusal before step 2) is cancelled when its length is declared too
large; otherwise its release is the host server's.

A session lasts `soap.idleMs` without activity (15 minutes, also the least), or 3 ×
the `interval` of its last BootNotification answer if longer. Every request and
every CALL is activity, and a session never expires while an exchange is in
progress. It ends as `logical-connection-closed` with `reason: "expired"`, or
`"closed"` by `close(identity)`; `close()` ends them all, and later requests get 503.

A station has one session, open from `createSoapStation`: its CALLs go to `csmsUrl`
with `headers` and its `from` (the address of its ChargePointService) as `From`, and
`handle` serves the requests of the CSMS after its own `authenticate`, with steps 1
and 2 as above. In both factories `soap.requestMs` must be a positive finite number,
and timers run on the `scheduler`, the SDK's by default (delays past 2^31 − 1 ms
included). Both addresses are checked as callbacks are, at creation.

## The channel of a session

`createSoapChannel` (internal, `src/channel.ts`) is the `Channel` of one logical
session ([transport SPI](transport-spi.md), [ADR 0019](decisions/0019-soap-transport-and-callbacks.md)):
the engine's messages as envelopes, each CALL on an HTTP exchange of its own, each reply
on the exchange of its request. It takes the dialect, its role, the station identity,
an injected `fetch` and a `destination()` (the address and the headers for that address
alone), and the transport hands it the requests it decoded and authorized.

The SDK does not redact the errors of the HTTP client. Whatever `fetch` throws or
rejects with, at once or later, is in the outcome of the CALL as a `cause`, for the
application to diagnose. The check of the headers covers those that the standard `fetch`
refuses. An injected `fetch` with stricter rules of its own must not quote a header in
its errors, or the application must not log the `cause`.

| Step               | Rule                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encoding a CALL    | no HTTP resource: the envelope, `MessageID` an absolute IRI (`urn:uuid:` for a lowercase UUID, `urn:ocpp-ts:id:` otherwise), `To` the destination, `From` the side's own service; the payload the engine checks is the one decoded back from the envelope; the encoding carries its own opaque `meta`                                                                                                         |
| No destination     | `transport`, with a `NotTransmittedError`: nothing is sent                                                                                                                                                                                                                                                                                                                                                    |
| Writing it         | only a text with the `meta` of the channel's own encoding; the destination is read again: changed since the encoding, or with a header that the standard `fetch` would refuse, `transport`, with an error that never quotes the header; otherwise `fetch` gets a POST, `redirect: "manual"`, and the write resolves at once, without waiting for the response                                                 |
| An HTTP answer     | a redirect, a media type other than UTF-8 `application/soap+xml`, a `Content-Length` past `limits.maxBytes`, a body past it, failing or not UTF-8: the request left, so the CALL is lost as `outcome-unknown` (a `SoapHttpError`); the body is cancelled, the reader released                                                                                                                                 |
| Its envelope       | read as a stream within `limits.maxBytes`, under the exchange's signal, by the SDK's `readBoundedBody`; a `Content-Type` action other than the `Action`, a `RelatesTo` other than the `MessageID`, a response of another action, a response off HTTP 200, a `Sender` Fault off 400 or another Fault off 500 are refused replies: `invalid-response`                                                           |
| A correlated Fault | `remote`, its `code` the Fault code, `description` its first reason, `details.subcodes`                                                                                                                                                                                                                                                                                                                       |
| A failed exchange  | `lost`: `outcome-unknown` by default; `transport` (a `NotTransmittedError`) only when the option `notTransmitted(cause)` says the client never sent it, such as `isConnectFailure` (an allowlist of connection codes along a bounded, cycle-safe cause chain); never retried, and the session stays                                                                                                           |
| Giving up          | a CALL canceled, past its deadline or ended with the session has its exchange released at once: lost for the engine, aborted, and a late response has its body cancelled and no effect; never the peer's operation                                                                                                                                                                                            |
| A request          | an opaque exchange id of the channel's own is what the engine knows it by, never its `MessageID`; one exchange per `MessageID` in progress, a second refused `Sender`, `wsa:InvalidAddressingHeader`/`wsa:DuplicateMessageID`                                                                                                                                                                                 |
| Its addresses      | a non-anonymous `ReplyTo` or `FaultTo` is refused `Sender`, `wsa:InvalidAddressingHeader`/`wsa:OnlyAnonymousAddressSupported`: no asynchronous reply                                                                                                                                                                                                                                                          |
| Its reply          | a response on HTTP 200; a CALLERROR as a Fault whose reason is its code, then `: ` and its description when it has one that XML can carry, never its details: `Sender` on 400 for `FormationViolation`, `ProtocolError`, `TypeConstraintViolation`, `PropertyConstraintViolation` and `OccurenceConstraintViolation`, `Receiver` on 500 for any other                                                         |
| Its addressing     | `RelatesTo` the request's `MessageID`, a `MessageID` of its own (`urn:uuid:`, a random UUID) and `To` the anonymous address, on a response and on every Fault that relates to a request, the endpoint's included: OCPP-S 1.6 §3.5 and §3.9 mark `MessageID` and `To` "Required: Yes", and a reply goes to the anonymous `ReplyTo` (WS-Addressing 1.0 Core §3.4). Kept on 1.2 and 1.5 by implementation policy |
| Its Fault action   | `http://www.w3.org/2005/08/addressing/fault` (`WSA_ADDRESSING_FAULT_ACTION`) for a WS-Addressing fault, `.../addressing/soap/fault` (`WSA_FAULT_ACTION`) for any other                                                                                                                                                                                                                                        |
| Its lifetime       | at most `requestMs` (60 s): an engine that never replies has the exchange answered `Receiver`                                                                                                                                                                                                                                                                                                                 |
| An aborted request | forgotten: answered `Receiver`, its reply never written; the abort listener goes once it is answered                                                                                                                                                                                                                                                                                                          |
| The end            | every CALL's exchange aborted, every waiting request answered `Receiver`, then the engine told                                                                                                                                                                                                                                                                                                                |

Implementation policy, not OCPP-S ([ADR 0019 amendment](decisions/0019-soap-transport-and-callbacks.md#amendment-the-channel-2026-12-13)):
which codes blame the sender, the opaque exchange ids, the admission of one exchange per
`MessageID`, `requestMs`, an HTTP answer that is not SOAP as `outcome-unknown`, and the
statuses a response and a Fault must come with (SOAP 1.2 Part 2 §7.5.2.2 for the server side). The payloads are
checked by `validateSoapPayload`, through the offer (see [Offers](#offers)).

## Offers

`defineSoapOffer({ version?, extensions? })`, from `/transport`, builds the offer of
`createSoapCsms` and `createSoapStation`
([ADR 0020](decisions/0020-binding-aware-payload-contracts.md)): `version` is `"1.2"`,
`"1.5"` or `"1.6"`, 1.6 by default. A type argument does not change that
default: `defineSoapOffer<"1.2">({ version: "1.2" })` compiles, and
`defineSoapOffer<"1.2">()` does not, since it would be a 1.6 offer typed as a 1.2 one
(#391). `defineSoapOffer<"1.6">()` and `defineSoapOffer<"1.6">({})` still compile. A session of that offer
checks every payload with `validateSoapPayload` on the pinned dialect of its version, in the four
paths of the engine, and never with the OCPP-J JSON schemas: a `MeterValues` request
without `meterValue` is accepted, the unit `Celcius` and an empty required list are
refused. The DataTransfer registry of `extensions` applies after the WSDL, as on OCPP-J.
It takes no `schemas`, no `compatibility`, no `specificationDivergences` and no
`capture`: a compatibility profile is a rule of the JSON binding, and what a capture
gets comes from those rules or from a 2.1 CALLRESULTERROR. An option it does not know
throws a `TypeError`.

`defineOffer` is JSON-only: `binding: "soap"` no longer compiles and throws a `TypeError`
that names `defineSoapOffer`. To migrate:

```ts
// Before
import { defineOffer } from "@open-ocpp-stack/ocpp-ts/rpc";
const offer = defineOffer({ version: "1.6", binding: "soap", extensions });
// After
import { defineSoapOffer } from "@open-ocpp-stack/ocpp-ts-soap/transport";
const offer = defineSoapOffer({ extensions });
```

A refusal is a `ValidationFailure` of the existing categories, as on OCPP-J, and the
constraint names the WSDL's rule, never a value:

| Constraint                                   | Category     | CALLERROR code                 | Fault    |
| -------------------------------------------- | ------------ | ------------------------------ | -------- |
| `element`                                    | `structure`  | `FormationViolation`           | `Sender` |
| `minOccurs`, `maxOccurs`                     | `occurrence` | `OccurenceConstraintViolation` | `Sender` |
| `type`                                       | `type`       | `TypeConstraintViolation`      | `Sender` |
| `maxLength`, `enumeration`, `fractionDigits` | `value`      | `PropertyConstraintViolation`  | `Sender` |

An inbound CALL refused is answered with its code, as a `Sender` Fault; an inbound
response refused settles its CALL as `invalid-response`; an outbound CALL refused, by
the check or by the encoder, ends as `invalid-payload`; an outbound answer refused is
not sent, and the CALL is answered `InternalError`, a `Receiver` Fault. The handlers,
`call` and its result have the [payload types](#payload-types) of OCPP-S, so a session
hands its handlers no value its types exclude.

### One version per endpoint

A SOAP endpoint serves one OCPP version: `offers` holds exactly one offer, of
`defineSoapOffer`, and its version is the endpoint's. A CSMS of 1.2 and 1.6 stations
runs two endpoints, on two URLs: SOAP negotiates no version, and the URL names none,
the namespace of the body does. An endpoint answers a message of another version as
it answers any operation its WSDL lacks, a `Sender` Fault with the subcode
`wsa:ActionNotSupported`, and opens no session for it. `createSoapCsms` and
`createSoapStation` throw a `TypeError` for an offer `defineSoapOffer` did not create,
and for more than one offer.

```ts
import { createSoapCsms, defineSoapOffer } from "@open-ocpp-stack/ocpp-ts-soap/transport";
const csms12 = createSoapCsms({ offers: [defineSoapOffer({ version: "1.2" })], ...options });
const csms16 = createSoapCsms({ offers: [defineSoapOffer()], ...options });
```

The session is typed by its version: a 1.2 session's `call` takes the payloads of the
1.2 WSDL, so `RemoteStartTransaction` has no `connectorId`. Code generic in the version
keeps that type: an endpoint created from `defineSoapOffer({ version })`, with
`version` of a generic `V`, has the session `SoapSessionOf<V, R>` (the station's
`session`, the argument of the CSMS's `onSession`), the same type a literal
version gives, so it needs no assertion (#372). A generic session does not narrow
on its `version`; widen it to `SoapSessionOf<"1.2" | "1.5", R>` first, which does. A version
resolved to a union, such as `"1.2" | "1.5"`, gives the session of one of
those versions and never that of 1.6. A wrapper that returns the whole station
is typed `SoapStationOf<V>`, which `/transport` exports with `SoapVersionOf`.

```ts
import type { SoapSessionOf } from "@open-ocpp-stack/ocpp-ts-soap/transport";
function stationOf<V extends "1.2" | "1.5" | "1.6">(version: V): SoapSessionOf<V, "station"> {
  return createSoapStation({ offers: [defineSoapOffer({ version })], ...options }).session;
}
```

What differs by version
in the endpoints is the session's idle bound, three times the `heartbeatInterval` of a
1.2 or 1.5 `BootNotification` answer, its `interval` on 1.6. SteVe serves the three
versions on one URL, by namespace; this package does not
(#55, decided 2026-12-20).

## Payload types

`RequestOf<V, A, B>` and `ResponseOf<V, A, B>` take a binding, `"json"` by default
([ADR 0020](decisions/0020-binding-aware-payload-contracts.md), D2). On `"soap"`, they
are the messages of the 1.6 WSDLs, and every API of a SOAP session uses them: `call`,
its result, `onCall`, `onCalls`, and what a handler answers. A message whose OCPP-S shape
is its OCPP-J one is the OCPP-J type itself; the five that differ (`MeterValues.req`,
`StopTransaction.req`, `RemoteStartTransaction.req`, `SetChargingProfile.req`,
`GetCompositeSchedule.conf`) are built from it, and `@open-ocpp-stack/ocpp-ts/model/v16`
exports them in its `soap` namespace (`soap.MeterValuesRequest`):

- `meterValue` is optional in a `MeterValues.req`;
- a required unbounded list (a `sampledValue`, a `chargingSchedulePeriod`) is a readonly
  non-empty tuple, `readonly [T, ...T[]]`;
- a `unit` has no `Celcius`.

What a type cannot say (32-bit integers, `xsd:dateTime`, `xsd:anyURI`, `maxLength`,
`fractionDigits`) stays with the check, as the OCPP-J types leave `format` and
`maxLength` to their validator. `RequestOf<"2.0.1", A, "soap">`, and a 1.6 action of the
JSON binding only, do not compile. `scripts/generate-soap-model.mjs` generates
`packages/sdk/src/model/generated/v16-soap.ts` from the committed dialect and the 1.6 JSON
schemas, types only, and refuses a difference no type rule covers; `check` regenerates it
and compares. It generates `v12-soap.ts` and `v15-soap.ts` the same way, against the
schemas this project derives from the same WSDLs ([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)),
and `/model/v12` and `/model/v15` export their `soap` namespaces:

- 1.2: `RemoteStartTransaction.req` has no `connectorId`. The derived JSON schema adds it
  from §6.22 of the 1.2 specification; the WSDL, which decides on SOAP, has none. An
  optional member of OCPP-J only is the one difference the generator omits; a required one
  is refused.
- 1.5: a meter value's `value` list, in `MeterValues.req` and in the `transactionData` of a
  `StopTransaction.req`, is a non-empty tuple.

## The 1.2 and 1.5 dialects

`/v12` and `/v15` give the dialects of OCPP 1.2 and 1.5, generated by
`scripts/generate-soap-dialects.mjs` from the WSDLs of the OCA archives that
`packages/sdk/provenance/sources.json` pins, as `/v16` is (#55). The envelope,
WS-Addressing and the Fault are those of 1.6; the codec's functions take either
dialect, typed by `CallAction<"1.2" | "1.5", sender, "soap">` and their payload types.

| Version | CentralSystemService     | ChargePointService       | Operations (CSMS, station) |
| ------- | ------------------------ | ------------------------ | -------------------------- |
| 1.2     | `urn://Ocpp/Cs/2010/08/` | `urn://Ocpp/Cp/2010/08/` | 9, 9                       |
| 1.5     | `urn://Ocpp/Cs/2012/06/` | `urn://Ocpp/Cp/2012/06/` | 10, 15                     |

The 1.2 WSDLs declare no `maxLength`: every text is an `xs:string`. The lengths of the 1.2
specification, such as the 15 characters of an `idTag`, are therefore not checked on SOAP, where the
WSDL decides: a longer one is sent, and is valid. On JSON, `specificationDivergences` tells or refuses them
([specification divergences](validation.md#specification-divergences)).

Two constructs are new:

- **The 1.2 response actions.** The 1.2 WSDLs declare a `wsaw:Action` on every input
  (`/Authorize`) and on no output, and the 1.2 specification names none, so each stack
  derives a response's action itself, and the stacks disagree. Measured on 2026-12-20
  (captures in `packages/soap/test/golden/legacy/`):

  | stack                                            | `Authorize` response action                                     |
  | ------------------------------------------------ | --------------------------------------------------------------- |
  | SteVe 3.15.0, pinned image                       | `urn://Ocpp/Cs/2010/08/CentralSystemService/AuthorizeResponse`  |
  | Apache CXF 4.2.5, published without the WSDL     | `urn://Ocpp/Cs/2010/08/CentralSystemService/AuthorizeResponse`  |
  | Apache CXF 4.2.5, published with the pinned WSDL | `urn://Ocpp/Cs/2010/08/:CentralSystemService:AuthorizeResponse` |
  | Eclipse Metro 4.0.3 (`jaxws-rt`)                 | `urn://Ocpp/Cs/2010/08/:CentralSystemService:AuthorizeResponse` |

  The `:` form is the default action of the WS-Addressing WSDL binding the WSDLs declare
  (wsaw 2006/05): the namespace, the port type and the operation name followed by
  `Response`, joined by `:` since the namespace starts with `urn:`, the delimiter not
  doubled where the namespace ends with it. The `/` form is the JAX-WS default of a
  service published from generated classes without the WSDL, `/` whatever the scheme.
  SteVe also writes its Faults with `:`
  ([Faults of an Apache CXF peer](#faults-of-an-apache-cxf-peer)), its responses with `/`.

  The policy: the encoder writes the `:` form, the canonical action of the dialect. The
  decoder also reads the `/` form, the response's `alternateActions`, which the generator
  derives for this operation of this service only, and only on an output the WSDL
  declares no action for: an OCPP 1.2 response. Every other check is unchanged: a request,
  a Fault, a 1.5 or 1.6 message, and either form of another operation's action are
  refused as before. A decoded response keeps the action it carried in
  `addressing.action`. A whole 1.2 session through SteVe 3.15.0, in the station role and
  both CALL directions, is measured by the cells `S-steve-12` and `S-steve-12-callback`
  ([SOAP interoperability](interop/soap.md#ocpp-12-and-15),
  [#55](https://github.com/open-ocpp-stack/ocpp-ts/issues/55)). 1.5 and 1.6 declare
  `/AuthorizeResponse`.

- **Character content with attributes.** A 1.5 meter value's `value` is an `xs:string`
  extended with the attributes `context`, `format`, `measurand`, `location` and `unit`.
  The dialect names the anonymous type `MeterValue/value`, which no XSD name can be, its
  character content the field `value` (`text: true`) and each attribute a field
  (`attribute: true`), so the payload is the OCPP-J derivation's
  (`{ value: "12.5", unit: "kWh" }`). The encoder writes the text and the attributes,
  unqualified, in the order of the WSDL, a quote, a tab or a line break of an attribute as
  a character reference; the decoder refuses an attribute the WSDL has not, a qualified
  one, and a child element, naming the element and never the attribute.
  `validateSoapPayload` checks the attributes' enumerations.

What the dialects and the derived JSON schemas differ on is pinned in
`packages/soap/test/dialect.test.ts`: besides the 1.2 `connectorId`, `xsd:anyURI` against
`format: uri`, and in 1.5 the required `value` lists, which have no `minItems` in JSON.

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
