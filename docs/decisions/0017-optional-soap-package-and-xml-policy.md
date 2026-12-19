---
status: "accepted"
date: 2026-12-12
decision-makers: Julien Herr
---

# Optional SOAP package and XML policy

## Context and Problem Statement

M4 adds OCPP-S, the SOAP binding of OCPP 1.6 (and later 1.2 and 1.5, #55).
[Package boundaries](../package-boundaries.md) keep model and RPC free of SOAP and
the JSON installation free of SOAP, XML and WSDL dependencies, and the SDK artifact
has zero runtime dependencies. The simulator, the first consumer, already speaks
OCPP-S with `fast-xml-parser` 5 (shiv3/ocpp-cp-simulator#1058 extracts it). How is
the SOAP codec installed, which XML parser reads untrusted messages, and what XML
does it accept? This record covers the codec of #30; the HTTP transport, callback
trust, authentication and TLS are #31's.

## Decision Drivers

- A JSON-only consumer installs nothing for SOAP, and no JSON entry point imports it.
- Messages come from the network: no document type declaration, no entity
  expansion, bounded size and depth, checked before parsing.
- The operation surface of a version is the pinned WSDLs', reproducible from their
  verified digests; the WSDLs stay out of the repository and the package.
- A refusal is a `Result` naming the Fault code owed and where, never a value of the
  message ([ADR 0001](0001-functional-session-api.md)).
- The simulator can move onto the package with the parser it already ships.

## Considered Options

- A separate package, `@open-ocpp-stack/ocpp-ts-soap`, on `fast-xml-parser`.
- A separate package with an XML reader of our own.
- A `./soap` entry point of the SDK package, with an optional dependency.

## Decision Outcome

Chosen option: a separate package on `fast-xml-parser`, chosen by the owner on
2026-12-12. It is the only option whose JSON-only consumer is the SDK tarball alone,
which `verify-package.mjs` already proves; the SOAP package declares its own
dependency and the SDK as a peer, and `verify-soap-package.mjs` checks both from a
clean consumer. Which SDK modules the package may load at run time is the
amendment below.

### The codec

- SOAP 1.2 only, the binding the 1.6 WSDLs declare (`soap12:binding`). A SOAP 1.1
  envelope, or an `Envelope` of another namespace, is refused with the
  `VersionMismatch` code (SOAP 1.2 Part 1 §5.4.7).
- WS-Addressing 1.0 headers (`http://www.w3.org/2005/08/addressing`, which the WSDLs
  require with `wsaw:UsingAddressing`): `Action` on every message, `MessageID` on a
  request, `RelatesTo` on a response (WS-Addressing Core §3.2, §3.4), `To`, `From`
  and `ReplyTo` read when present. A Fault answering a request carries
  `WSA_FAULT_ACTION` (WS-Addressing SOAP Binding §6), or
  `WSA_ADDRESSING_FAULT_ACTION` when it reports a WS-Addressing fault (an
  `InvalidAddressingHeader` and its subcodes, WS-Addressing SOAP Binding §6.4). `Action` must be the one the
  WSDL gives the body element.
- `chargeBoxIdentity`, the header each WSDL binds to every input, is required on a
  request, in the namespace of the service called.
- Header blocks follow the SOAP 1.2 processing model for the subset OCPP-S
  needs (Part 1 §2.6): a block is namespace qualified; its `mustUnderstand` and
  `relay` are `xsd:boolean`s; an endpoint plays the ultimate receiver and `next`,
  and a block targeted at any other role is not processed. A block for this node
  not understood and marked `mustUnderstand` is refused with the `MustUnderstand`
  code (§5.2.3); one unmarked is ignored.
- What the subset does not support is refused, never half-read: an
  `encodingStyle` (document-literal only, `DataEncodingUnknown`), reference
  parameters in an endpoint reference, which a reply would have to echo
  (WS-Addressing SOAP Binding §2.3), a Fault whose action is neither SOAP's nor
  WS-Addressing's, and a Fault outside the structure of Part 1 §5.4. `FaultTo` is
  read and written. [SOAP codec](../soap.md#the-soap-12-and-ws-addressing-subset)
  gives the table.
- The encoder writes nothing the decoder refuses: every addressing value is
  checked as the decoder reads it, a decimal is written exactly, a sparse list is
  refused, and an `xsd:dateTime` must be in its lexical space on both sides.
- The body is read against the XSD sequences the generator keeps: order,
  occurrence, lists, and the lexical space of `xsd:int`, `xsd:decimal`,
  `xsd:boolean`. Facets (lengths, enumerations) are the JSON validator's: a decoded
  payload is `unknown` until `/validation/v16` accepts it.
- `scripts/generate-soap-dialects.mjs` writes the operation tables from the WSDLs
  whose digests `packages/sdk/provenance/sources.json` pins, and `check` verifies
  the digests a module names. No documentation text is copied.

### XML policy

The policy is implementation policy, not an OCPP requirement, except where cited.

| Input                                                                                          | Outcome                                          |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| more than `maxBytes` UTF-8 bytes (256 KiB)                                                     | `too-large`, before any parsing                  |
| element depth above `maxDepth` (32)                                                            | `too-deep`, by a linear scan first               |
| more than `maxElements` elements (16,384)                                                      | `too-many-elements`, by the same scan            |
| more than `maxAttributes` on one element (32), declarations included                           | `too-many-attributes`                            |
| a raw character XML 1.0 §2.2 excludes                                                          | `malformed-xml`                                  |
| a document type declaration                                                                    | `doctype` (SOAP 1.2 Part 1 §5)                   |
| a processing instruction but the XML one                                                       | `processing-instruction`                         |
| an entity reference not predefined                                                             | `entity`; none is ever expanded                  |
| a character reference to a non-character                                                       | `entity` (XML 1.0 §2.2)                          |
| not well formed, or an undeclared prefix                                                       | `malformed-xml`                                  |
| a reserved prefix or name misbound, an attribute twice by expanded name, a QName of two colons | `malformed-xml` (Namespaces in XML 1.0 §3, §6.3) |
| the validator or the parser throws                                                             | `malformed-xml`, never an exception              |

The parser runs with entity processing off; the codec decodes the five predefined
entities and character references itself, normalizes line ends (XML 1.0 §2.11) and
attribute values (§3.3.3), and resolves namespaces. An element that declares no
namespace shares its parent's scope, so that a message costs one binding per
declaration and never one copy per element. A `DOCTYPE` inside a comment or a CDATA
section is refused too: the scan is conservative on purpose.

What the codec adds to `fast-xml-parser` stops there: namespace resolution and the
checks it implies, which the parser does not do, and the policy above. It is not
meant to grow into a validating XML reader; a requirement beyond these is a reason
to reconsider the parser, recorded here, rather than one more check around it.

### Amendment: run-time imports of the SDK (2026-12-13)

Accepted by the owner on 2026-12-13, in the review of the SOAP channel (#334).
The record first said the package imports the SDK for types only. That holds for
the codec and no longer for the transport:

- The codec (`codec`, `dialect`, `xml`, `v16`, `generated/v16`, `index`) imports
  the SDK for types only. Decoding and encoding load nothing of the SDK.
- The transport (`channel`, then the server and endpoints of #31) loads the SDK at
  run time through one entry point, `@open-ocpp-stack/ocpp-ts/rpc/transport`, the
  transport SPI of [ADR 0019](0019-soap-transport-and-callbacks.md). It needs the
  SDK's own `NotTransmittedError`, whose `instanceof` the engine relies on, and the
  bounded body reader the Lab uses (`readBoundedBody`, `discardBody`); the SPI
  re-exports both, so the package never reaches `/rpc` or `/lab` for them.
- `verify-soap-package.mjs` keeps an allowlist per module: a module not in it
  loads nothing of the SDK, and the channel loads `/rpc/transport` only. The
  consumer check proves the re-exported class is the SDK's.

Applications still import neither: `createSoapStation` and `createSoapCsms` (#31,
lot 4) are what the package exposes, and `/rpc/transport` stays an integration
entry point.

### Amendment: generated SOAP payload types (2026-12-14)

Proposed with [ADR 0020](0020-binding-aware-payload-contracts.md), in force once it is
accepted; the owner approved the principle on 2026-12-14. "The SDK imports nothing of
the SOAP package, not even a type" still holds. What changes is what the SDK may hold
itself:

- SOAP **data contracts** may live in the SDK model: the payload types of the `soap`
  binding, generated as types only into `packages/sdk/src/model/generated/` from the
  committed dialect of the SOAP package, by a generator that reads no WSDL.
- SOAP or XML **implementation code and dependencies** may not: no parser, codec,
  envelope, WS-Addressing or HTTP logic, and no import of the SOAP package or of an
  XML library, from the model, the RPC layer or any JSON entry point. The boundary
  checks and `package:verify` keep enforcing it, and the JSON install path is unchanged.

### Consequences

- Good, because the JSON installation is unchanged and its proof is untouched.
- Good, because the simulator keeps its parser, and its envelopes are readable by
  the package's decoder.
- Bad, because the SOAP package has six transitive dependencies of the parser's,
  which the dependency scan of [ADR 0009](0009-project-semgrep-rules-and-offline-dependency-scan.md)
  now covers.
- Bad, because a second package has to be versioned with the SDK: its peer range is
  the exact SDK version, checked by `verify-soap-package.mjs`.

### Confirmation

`packages/soap/test/codec.test.ts` round-trips every operation of both 1.6 services
in both directions and pins each refusal of the table above;
`packages/soap/test/hardening.test.ts` pins the adversarial cases (namespaces,
attributes, characters, resources, the SOAP subset, the encoder's refusals);
`packages/soap/test/codec-properties.test.ts` checks that every message the encoder
writes is read back in the receiving role, that only the four lexical forms of
`xsd:boolean` are read, and that no text makes the decoder throw;
`packages/soap/test/dialect.test.ts` holds the generated tables to the 1.6 JSON
schemas (one difference: the WSDL lets `MeterValues.req` omit `meterValue`, which
the JSON schema requires; an OCPP-S validation of its own is #325).
Interoperability with an independent SOAP peer is #31's, and closes #30.

## Pros and Cons of the Options

### A separate package on `fast-xml-parser`

- Good, because it is maintained, has no native code, and the simulator uses it.
- Good, because `XMLValidator` checks well-formedness and the parser can keep order
  (`preserveOrder`), which the sequence checks need.
- Bad, because it is not a validating parser: the policy above is ours to keep.

### A separate package with an XML reader of our own

- Good, because no dependency at all.
- Bad, because a conforming XML 1.0 reader is a large surface to write and test, for
  a format the project only consumes.

### A `./soap` entry point of the SDK package

- Good, because one package to version.
- Bad, because an optional dependency is still installed by default by npm and Bun,
  so a JSON-only consumer would get the parser, which the boundary forbids.

## More Information

[SOAP codec](../soap.md) documents the API. #31 adds the HTTP client and server,
callback advertisement and their security; #55 adds the 1.2 and 1.5 dialects on the
same `SoapDialect` shape. The owner accepted the package, its name and `fast-xml-parser`
in the review of #323, with the XML and SOAP rules above. Chapter 8 of the OCPP 1.6
specification, its SOAP binding, is not cited yet: the pinned edition could not be
read where this was written, and its rules on these points are checked against it
with the interoperability evidence of #31 before #30 closes.
