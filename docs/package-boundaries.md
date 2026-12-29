# Package boundaries

The prerelease is one ESM package, `@open-ocpp-stack/ocpp-ts`. Runtime imports are
side-effect free and portable across Node.js 22.13+, 24.x, 26.x and Bun 1.5.0. Its public exports are:

| Import suffix           | Responsibility                                               |
| ----------------------- | ------------------------------------------------------------ |
| none                    | Functional SDK facade                                        |
| `/model`                | Version, binding, role, message contracts and action catalog |
| `/model/v12`            | OCPP 1.2 payload types and CALL maps, types only             |
| `/model/v15`            | OCPP 1.5 payload types and CALL maps, types only             |
| `/model/v16`            | OCPP 1.6 payload types and CALL maps, types only             |
| `/model/v201`           | OCPP 2.0.1 payload types and CALL maps, types only           |
| `/model/v21`            | OCPP 2.1 payload types and CALL maps, types only             |
| `/wire`                 | Version-aware OCPP-J frame codec and passive inspector       |
| `/rpc`                  | Offers, endpoints, session operations, events and port types |
| `/rpc/testing`          | Invalid and raw messages on a session, for simulators        |
| `/rpc/transport`        | Transport SPI for the SOAP package: logical sessions         |
| `/compatibility`        | Opt-in profiles of named rules for the deviations of a peer  |
| `/lab`                  | Raw OCPP-J over WebSocket and raw HTTP for negative tests    |
| `/testing`              | Virtual time, seeded ids and fault injection, for tests      |
| `/transports/memory`    | In-process sessions, and a link with injected faults         |
| `/transports/websocket` | Station and CSMS over WebSocket, adapters for `ws` and Bun   |
| `/validation`           | Payload validator, action authorization, per-version codes   |
| `/validation/v12`       | OCPP 1.2 derived JSON schemas, keyed by action, frozen       |
| `/validation/v15`       | OCPP 1.5 derived JSON schemas, keyed by action, frozen       |
| `/validation/v16`       | OCPP 1.6 vendored JSON schemas, keyed by action, frozen      |
| `/validation/v201`      | OCPP 2.0.1 vendored JSON schemas, keyed by action, frozen    |
| `/validation/v21`       | OCPP 2.1 vendored JSON schemas, keyed by action, frozen      |
| `/schemas/…`            | The schema files as published: see [below](#schema-files)    |
| `/provenance/NOTICE.md` | The notice of the OCPP sources, as text                      |

The [OCPP-J codec](ocpp-j-codec.md) owns frame decoding and encoding per OCPP
version, and reports the response a refused frame is owed as data.
Payload validation against the message schemas belongs to
[`/validation`](validation.md). `/rpc` creates the validator of each offer from
the schema set it is given, and imports none. Network
transports own negotiation and I/O. Transport implementations depend on the
RPC contract. The SOAP codec is a second package,
`@open-ocpp-stack/ocpp-ts-soap` ([SOAP codec](soap.md),
[ADR 0017](decisions/0017-optional-soap-package-and-xml-policy.md)), installed on
purpose: it depends on `fast-xml-parser`, takes the SDK as a peer, and nothing in
the SDK imports it. Its codec (the root and `/v16`) imports the SDK for types only; its
transport, `/transport` (`createSoapCsms`, `createSoapStation`), loads `/rpc/transport`
at run time and nothing else of the SDK (ADR 0017, amendment). Its transport opens sessions through the
[transport SPI](transport-spi.md), `/rpc/transport`, which names no SOAP type. Toolkit will provide application-facing helpers.
The mapping to Open OCPP Trace is a third package,
`@open-ocpp-stack/ocpp-ts-trace` ([README](../packages/trace/README.md),
[ADR 0025](decisions/0025-optional-trace-package.md)): it has no dependency, takes the SDK as a
peer for its types only, and neither the SDK nor the SOAP package names it.
[`/lab`](lab.md) exposes opt-in raw test operations, over WebSocket and HTTP: it reaches the WebSocket
adapter contract, the ports and the bounded HTTP body reader, never an endpoint, a session, a schema set or a
nominal transport, and no other module reaches it. The viewer, simulator and TCK are
downstream consumers. SDK runtime cannot depend on simulator code, toolkit
cannot depend on the viewer, and model and RPC cannot depend on SOAP: they hold no SOAP
or XML implementation code and import neither the SOAP package nor an XML library. The
model may hold generated SOAP payload types, data contracts only
([ADR 0020](decisions/0020-binding-aware-payload-contracts.md)). The
artifact has zero runtime dependencies, including optional, peer and bundled
dependencies.

`scripts/check-boundaries.mjs` refuses every module with a SOAP or XML name that the
JSON entry points, the model, RPC or validation reach, except
`model/generated/v16-soap.ts`, the generated OCPP-S 1.6 payload types, types only, whose
own imports it still checks.

The package ships the vendored JSON schemas verbatim under `schemas/`, with
their manifest and notice. It ships the OCPP 1.2 and 1.5 schemas under
`derived-schemas/`, with their own manifest and
[notice](../packages/sdk/derived-schemas/NOTICE.md). This project derives them:
they are not Open Charge Alliance (OCA) schemas
([ADR 0008](decisions/0008-derived-json-binding-for-ocpp-12-and-15.md)), and
[OCPP 1.2 and 1.5 over JSON](legacy-ocpp-json.md) says what the project does not
claim for them. The payload types of `/model/v12` and `/model/v15` are generated
from these schemas.

Each `/validation` version entry point imports its own version's directory
only, as JSON modules, so importing one version never loads another. The
boundary check of the package verifier enforces it: every version has one
schema directory, and a version without that rule fails. `/validation` loads no
schema: its validator receives one version's set. The internal JSON Schema
engine ships in `dist/json-schema/` without an export.

## Schema files

The package exports `/schemas/v16/*.json`, `/schemas/v201/*.json`, `/schemas/v21/*.json`,
`/schemas/manifest.json` and `/schemas/NOTICE.md`, and no other path of that directory. The
schemas are the files that the Open Charge Alliance published for OCPP 1.6, 2.0.1 and 2.1, byte
for byte ([provenance](normative-provenance.md#vendored-json-schemas)). They are for an
application that serves or archives the published text, which the objects of
`/validation/<version>` do not keep. To validate a payload, use those objects.

```ts
// As text, with a bundler or a runtime that has text imports, such as Bun.
import text from "@open-ocpp-stack/ocpp-ts/schemas/v16/Authorize.json" with { type: "text" };
import notice from "@open-ocpp-stack/ocpp-ts/schemas/NOTICE.md" with { type: "text" };
// As JSON, on every runtime.
import manifest from "@open-ocpp-stack/ocpp-ts/schemas/manifest.json" with { type: "json" };
```

On Node.js, read the text of the file that `import.meta.resolve` names. The manifest lists every
schema with its `version`, its `sha256` and its `path` in this repository: without its
`packages/sdk/` prefix, that is the path to import. A file keeps the name that the OCA gave it,
which differs between versions (`Authorize.json` in 1.6, `AuthorizeRequest.json` in 2.x).

To redistribute them, leave them unmodified and carry `schemas/NOTICE.md` with them: it gives the
attribution and the terms of each edition, CC BY-ND 4.0 for the specifications. It also says which
files state no license of their own, such as those of 1.6. This section is no legal advice either.

The schemas that this project derives for 1.2 and 1.5 are not OCA files, and have no such path.

## Bundled applications

An application that depends on the package and installs it has its license, its notices
and the schema files as published. One that ships a bundle, or a container image that holds
only its own output, has none of them unless it copies them: the schemas become object
literals in its code. What it redistributes then, by what it imports:

| Import                               | To carry, from the package                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| Any entry point                      | `LICENSE` (Apache-2.0, section 4) and `provenance/NOTICE.md`                            |
| `/validation/v16`, `/v201` or `/v21` | the same, and `schemas/NOTICE.md`, the attribution of the Open Charge Alliance schemas  |
| `/validation/v12` or `/v15`          | the same, and `derived-schemas/NOTICE.md`, whose redistribution limits apply to the app |

Two ways to carry them:

- **Copy the files** beside the bundle, for example in a Dockerfile:

  ```dockerfile
  COPY node_modules/@open-ocpp-stack/ocpp-ts/LICENSE licenses/ocpp-ts/
  COPY node_modules/@open-ocpp-stack/ocpp-ts/provenance/NOTICE.md licenses/ocpp-ts/provenance/
  COPY node_modules/@open-ocpp-stack/ocpp-ts/schemas/NOTICE.md licenses/ocpp-ts/schemas/
  ```

- **Keep the package external**, so that the bundle imports it and `node_modules` ships with
  the application. This also keeps the schema files byte for byte.

As a safety net, each schema set carries a `/*! … */` comment that names the publisher of
its schemas and points at these files. This is no guarantee: whether a comment stays
depends on the bundler, its version, options and plugins, so check your own output.
`package:verify` checks two configurations on every run, below. In a trial on 2026-12-25,
with default options, Rolldown 1.6.0, esbuild 0.28.2 and Bun 1.4.5 kept it, minified or not,
as did Rollup 5.2.1 followed by terser 5.51.4; webpack 5.114.4 moved it to a `.LICENSE.txt`
file beside the bundle, which must ship too. The comment replaces neither the license nor the
notices. `package:verify` bundles an application with
Rolldown and Bun, minified, runs the output away from the package, and checks the comments
and that the schemas are equal by value to the published ones.

Whether an object literal equal by value to a published schema is still that schema unmodified,
in the sense of CC BY-ND 4.0, is a question for the Open Charge Alliance. The project has no
answer to it yet ([#420](https://github.com/open-ocpp-stack/ocpp-ts/issues/420)): until then,
an application that wants no doubt keeps the package external. This section is no legal
advice.

[Validation](validation.md) describes the checks, their order and the error
codes per version.

`/rpc` exports the types of its ports: `Clock`, `Scheduler`, `IdGenerator`, and
`Transport` with its `TransportListener`, and `NotTransmittedError`, with which a
transport proves that a write it refuses did not leave. Their defaults on the runtime
(`performance.now()`, `new Date()`, `setTimeout` and `crypto.randomUUID()`) are
internal. `/testing` controls the same ports, for tests only: `createVirtualTime` and
`createSeededIds`, and wraps the WebSocket adapters with a [fault plan](faults.md)
(`createFaultyClient`, `createFaultyServer`). What `testing/` imports is an
allowlist, the ports and the adapter contract, and no other module reaches it.
Faults below the frames, RFC 6455 framing and TLS records, are not in the
package at all: their [adapter](faults.md#below-the-frames) lives in
`packages/sdk/test/lower-layer/`, and the boundary check holds it to `node:*`
and its own directory, and every SDK module away from it. It patches no global, and the comments on their types state
what `advance` waits for and what it does not. A session takes its message ids
from the generator of its endpoint, after the id of its connection, which comes from the
same generator, and writes to and listens on a `Transport`.
It dates its [events](rpc.md#events) by the clock of its endpoint. A session
schedules the [deadlines](rpc.md#deadlines) of its calls and writes and those of its
[handlers](rpc.md#limits) on the scheduler of its endpoint.

So that a project which emits declarations can export an inferred offer, endpoint,
session or event, `/rpc` also exports the types they are made of: `OfferBrand`,
`EndpointBrand`, `SessionBrand`, `Offers` and `EventBase`, and
`/transports/memory` exports `MemorySessions`, the sessions of `connectMemory`.
The three brand types are types only, with no value: only `defineOffer`,
`createStation`, `createCsms` and a negotiation give an object of their type.
A response type of an action is named by its `/model/vXX` entry point: a project
that exports an inferred `call` result imports it.

`/transports/memory` also gives `createMemoryLink`: two `Transport` ends in
memory, whose frames a script may lose, delay or duplicate, and which end once.
The link imports no scheduler: it takes one for its delays, virtual or not. The
comments on the function state its order and end. `connectMemory` opens its
sessions over such a link, the one of its `link` option or one without faults.
`acceptMemory` opens the session of a CSMS alone on its end, and leaves the other to a
client of the caller ([RPC](rpc.md#a-client-that-is-no-endpoint)).

`/transports/websocket` gives `connectWebSocket` (station) and
`listenWebSocket` (CSMS), `close`, `retryBackOff` for the reconnection of a
station, the types of their states and failures, and the adapters of the runtimes:
`wsServerAdapter` and `wsClient` for the `ws` package, `bunServerAdapter` for
`Bun.serve`, and `globalClient` for the WHATWG `WebSocket` of browsers, Node.js
and Bun. It also gives the types of the security profiles 0 to 3: a station's
`WebSocketSecurity` (with `Secret`, `WebSocketTls`, `WebSocketClientTls`) and
the `WebSocketConfigurationError` it may return, a listener's
`WebSocketListenerSecurity` and its `Authorize` (`AuthorizeRequest`,
`AuthorizeDecision`, `CertificateAuthorize`, `CertificateAuthorizeDecision`,
`WebSocketCredentials`, `PeerCertificate`), and what a
custom adapter declares, is given and hands back (`ClientCapabilities`,
`ClientOpenOptions`, `ClientTlsOptions`, `ClientOutcome`, `ClientSocket`,
`UpgradeRequest`, `AcceptedSocket`, `ConnectionInfo`, `Socket`,
`SocketListener`). The Basic codec, the planning of a
configuration and the checks of a listener stay internal.
The adapters take the host's objects and type them structurally, so the
entry point imports no package, no `node:*` module and no Bun module, and `ws`
stays a development dependency: the boundary check rejects any such import from
`src/transports/websocket/`. [WebSocket transport](websocket.md) describes the
handshake, the limits, the lifecycle and what each runtime can do.

`/compatibility` gives `defineCompatibilityProfile`, which checks a profile and
returns a frozen copy of it. A rule names one action and one direction
(`incoming-request` or `incoming-response`) of the CALL actions that all the
versions of the profile have. `remove-null-optional-property` and
`rename-property` change the property at their `path`: a JSON Pointer
([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901)) in which the token `*`
stands for every item of a list, as in `/values/*/values`. A path starts
and ends with a property name. A rule changes a property only where strict
validation found the payload wrong: see [when rules run](rpc.md#when-rules-run). Empty tokens, list indexes and `__proto__` are refused, and no path names
a property called `*`. The new name of a rename follows the same rule, and is not
escaped.
No path, and no new path of a rename, is on, above or into signed data: see
[integrity](rpc.md#integrity).
`accept-long-error-description` has no path and is for OCPP 2.0.1 and 2.1. The
module that runs the rules on a payload is internal. Sessions use it, with the
profiles of the `compatibility` of their [offer](rpc.md#compatibility), and nothing
that the package exports runs rules otherwise. The
rules run in the order of the profile, each on what the one before left, so
the order decides between two rules that meet on one property. A rename is
rejected, in all the items of its path, when one object it would change already
has the new name.

Architecture decisions are recorded as MADR in
[`docs/decisions/`](decisions/README.md).

M0 uses a zero-dependency rule for the prototype. In M1–M4, replace that
rule as needed with dependency checks per module or installable package.
Allow dependencies for validation and transports where required. Keep JSON
consumers free of SOAP, XML and WSDL dependencies by preserving the opt-in
installation boundary.
`scripts/verify-soap-package.mjs`, run at the end of `package:verify`, packs the
SOAP package, checks its file allowlist and the SDK entry points each module loads at
run time (an allowlist: only the channel, the endpoints and their HTTP module, and only `/rpc/transport`, for
`NotTransmittedError`, whose `instanceof` the engine relies on, and the bounded body
reader it shares with the Lab, `transports/http-body.ts`; every other import of the SDK
is a type), and
runs an exchange, the channel, and a station calling a CSMS through `/transport`, from a clean Node.js consumer with both tarballs.
It compiles a strict consumer of both packages with each supported TypeScript, with
NodeNext and with Bundler resolution, and reads the declarations that each emits.

`scripts/verify-trace-package.mjs`, which runs after it, packs the trace package, checks its file
allowlist and that none of its modules loads the SDK, and runs the two trace examples from clean
Node.js and Bun consumers of the three tarballs.

## Verification

The [runtime and interoperability matrix](interop/README.md#supported-runtime-and-interoperability-matrix)
shows which runtime, adapter and peer each check below covers.

Bun uses the isolated linker with hoisting disabled to expose undeclared
workspace dependencies. CI verifies the frozen installation. Knip checks
unused dependencies and code with the nineteen public SDK entry points declared.
The build uses TypeScript 7 to emit unbundled ESM and declarations, preserving
the module boundaries and explicit export map. Vite+ runs checks and tests.
The packed artifacts and external resolver tests verify this build. Revisit
a bundler if future deliverables require bundling.

The package verifier builds and packs one artifact. publint validates its
metadata and Are the Types Wrong? checks the ESM resolution profile. Each
external project compiles the public imports with NodeNext and Bundler
resolution, under TypeScript 7, 6 and 5.7, and runs
[the BootNotification example](../examples/boot-notification.ts).
It also compiles payload types imported from the type-only version entry points,
whose JavaScript modules are empty, and the types of `/wire`, whose frames take
a generated payload as it is. It expects compile errors too: `interval` in a 1.5
BootNotification response, DataTransfer in 1.2, a SEND payload, a SEND frame and
a CALLRESULTERROR frame in 2.0.1, `send` on a 1.6 and on a 2.0.1 session, and
the assignment of a property of a wire observation. Each project emits its declarations, with the three compilers. One file
exports, without writing their types, functions that spread or return a session
event or read its compatibility rules, a compatibility profile, an offer, with vendor
actions or not, endpoints, the sessions of `connectMemory`, functions around `call` and
`onCalls`, and the options of an offer and of an endpoint:
these must name only what the entry points export, and no declaration may elide a
type to `any`, which TypeScript does without an error.

The type tests of the SDK, `packages/sdk/test/*.types.ts`, which `check` compiles
against the sources, are compiled once more in the Node.js consumer, against the
installed artifact and with both compilers. They import the public entry points, and
the installed files for what is internal. Only the types of Node.js and `ws` come from
the workspace. A declaration can lose what its source has: the type
of a `private` member is dropped, so a type-only brand is a `protected` one.

### Supported TypeScript versions

A consumer needs TypeScript 5.7 or later, `strict`, a `target` of ES2022 or later, and
NodeNext or Bundler resolution. This is checked for ESM projects only, without
`skipLibCheck`, with these exact versions: 7.1.2, 6.0.3 and 5.7.3.

| TypeScript    | Result                                                                               |
| ------------- | ------------------------------------------------------------------------------------ |
| 7, 6, 5.7     | Checked by `package:verify`.                                                         |
| 5.8, 5.9      | Compiled once by hand, on 2026-12-25, without error.                                 |
| 5.4 to 5.6    | Not supported. Compiles with `skipLibCheck` only: `Uint8Array` is generic since 5.7. |
| 5.3 and older | Does not compile: the types use `NoInfer`, which came with 5.4.                      |

The declarations use types of the web platform, such as `AbortSignal` and `Response`: the
project has the `DOM` library or `@types/node`.

Each project loads the five schema sets of `/validation` into a validator, one
set per process. Their JSON imports must print no runtime warning. Every run
checks the action count of its version, a payload it accepts and one it refuses,
with its error code. The 1.2 and 1.5 runs accept `heartbeatInterval` and refuse
`interval` in a BootNotification response, and decode then encode an Authorize
CALL. The 2.1 run validates a SEND payload. The verifier also compares the
SHA-256 of every installed derived schema with its manifest.

Two more processes run `/wire` in each project:

- The codec decodes and encodes one frame of each kind, 2 to 6, on each version.
  It must give the same text back, and refuse CALLRESULTERROR (5) and SEND (6)
  before 2.1 as `unsupported-message-type`.
- The inspector observes a text that decoding then encoding would rewrite, and a
  text that is not JSON. Raw capture must keep both unchanged, observations must
  be frozen, and the default capture must hold no raw text.

One process per project runs `/testing`. It moves the virtual time by a day over
two tasks, and checks their order, that a long promise chain settles between
them, the wall-clock date and the first id of a seed. Another one runs a memory link
on virtual time: a frame kept until its subscription, a delay, a loss, a
duplicate, and an end that cancels a delay. A third one throws from the
listeners of a memory link: the runtime must report each error as uncaught, the
later frame must still arrive, and the other side must still be told the end.

One more process connects a station and a CSMS over a memory link on 1.6, 2.0.1
and 2.1, on the virtual time of `/testing` alone, and checks what each call gives:
calls in both directions at once, an abort while queued, a response deadline and the
late reply after it, a duplicated reply, the end of the link and a reconnection, and
on 2.1 a SEND and a CALLRESULTERROR, which the earlier editions refuse at runtime.

Each of these processes must end by itself within 60 seconds.

Once the dependency tree of a project is checked, it runs the
[WebSocket examples](../examples/websocket-csms.ts), compiled with the rest: a
CSMS listens on a loopback port and a station sends it a BootNotification on
1.6, which it accepts. Node runs both with `ws`, installed in the project then
from the copy the SDK develops against, then the exchange again with the
station on its global `WebSocket` (`globalClient`); Bun runs the CSMS on
`Bun.serve` and the station on its global `WebSocket`. The verifier checks
every line each process prints, its port left out, and that both exit with 0
within 60 seconds.
A wrong subprotocol is covered by the tests of the transport, not here.

The tarball must hold exactly the allowlisted files. The allowlist takes both
schema directories from their manifests. Whatever the manifests list, no packed
file may have the extension `.wsdl`, `.xsd`, `.xml`, `.pdf` or `.zip`. The npm
installs enable engine checks. The verifier reports the tarball size, files and
dependency trees. Set `OCPP_PACK_DIR` to an absolute directory to retain the
tarballs, the SOAP package's included.

```sh
mise install node@22.13.0 node@24.0.0 node@24.22.3 node@26.0.0
mise exec -- bun run package:verify 22.13.0 24.0.0 24.22.3 26.0.0
```

The default command checks the pinned build Node.js and Bun. The extra
versions check all declared Node.js floors and a Node 24 LTS update. Routine
PR CI runs these local checks. The Deep verification workflow audits the
OCA downloads and replays the reference Docker experiment for normative or
interop changes and on manual dispatch.

## M0 exit criteria

| Scope                            | Evidence                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------- |
| Standalone workspace (#9)        | Frozen lockfile, pinned runtimes, CI, and DCO                                |
| Functional contract (#10)        | Compiled positive and negative cases and API ADR                             |
| Normative provenance (#11)       | OCA source manifest, generated capability matrix and notices                 |
| Reference interoperability (#12) | External peer exchange and simulator fixture inventory                       |
| Packaging (#13)                  | Packed external example, export checks, content allowlist and boundary tests |

The alpha prototype makes no protocol conformance claim. The final conformance
matrix and npm release are tracked by #38 and #41.
