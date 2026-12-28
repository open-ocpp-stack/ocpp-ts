# Open OCPP Stack TypeScript

Prerelease for Node.js 22.13+ within 22.x, Node.js 24.x and 26.x, and Bun 1.5.0.
The package includes versioned payload types, strict payload validation, an
OCPP-J codec with passive inspection, a functional session API, and WebSocket and
in-memory transports. OCPP over SOAP is a package of its own,
`@open-ocpp-stack/ocpp-ts-soap`.

```sh
npm install @open-ocpp-stack/ocpp-ts@next
```

The API may change from one prerelease to the next: pin the exact version.

TypeScript 5.7 or later, with `strict` and NodeNext or Bundler resolution, reads its
declarations ([details](https://github.com/open-ocpp-stack/ocpp-ts/blob/main/docs/package-boundaries.md#supported-typescript-versions)).

```ts
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
} from "@open-ocpp-stack/ocpp-ts";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";

const offer = defineOffer({ version: "1.6", binding: "json", schemas });
const connection = connectMemory(
  createStation({ offers: [offer] }),
  createCsms({ offers: [offer] }),
);
if (!connection.ok) throw new Error("No common OCPP version");
const { station, csms } = connection.value;

onCall(csms, "BootNotification", () => ({
  status: "Accepted",
  currentTime: "2026-11-21T00:00:00Z",
  interval: 60,
}));

const result = await call(station, "BootNotification", {
  chargePointVendor: "Example Vendor",
  chargePointModel: "Example Station",
});
if (result.ok) console.log(result.value);
```

An endpoint offers one or several of OCPP 1.6, 2.0.1 and 2.1 over JSON, in order
of preference, each with its schema set and, if you need them, the registries of
`./validation`. The connection takes the first offer of the station that the CSMS
has too, and fails as a `no-common-offer` result without one. When the endpoints
share several versions, narrow `session.version` before calling or handling an
action. An endpoint can connect several times: each connection has its own pair of
sessions. Message ids are random UUIDs, unless you give the endpoint an `ids`
generator.

A session checks every payload with the schemas and the registries of its offer. An
invalid request is an `invalid-payload` failure and is not sent, an invalid response
of the peer is an `invalid-response` failure, and a handler gets valid requests only.
When a handler returns an invalid response, the peer gets an `InternalError` and the
session emits a `handler-error` event.

The [sessions and RPC guide](https://github.com/open-ocpp-stack/ocpp-ts/blob/main/docs/rpc.md)
of the repository describes scheduling, deadlines, cancellation, handlers, middleware,
compatibility profiles and the events of a session.

## OCPP 1.6 security messages

For OCPP 1.6 JSON, the package types the 11 Security Whitepaper actions, and
`./validation` with `./validation/v16` checks their payloads and directions.
A session sends and handles them in their direction, over JSON only, and checks
their payloads against the schemas of its offer. Message support is not functional
security support. PKI, certificate lifecycle, log upload and firmware signature checks
stay with your application. [capabilities.json](provenance/capabilities.json)
lists what the protocol allows; an action in it does not mean that a given
station implements it.

## OCPP 1.2 and 1.5 over JSON

OCPP 1.2 and 1.5 are specified over SOAP: the pinned Open Charge Alliance (OCA)
archives of these versions hold no JSON schema. This project derives a JSON
binding from their WSDLs, with the frames and error codes of OCPP-J 1.6:

- `./model/v12` and `./model/v15` have the payload types;
- `./validation` with `./validation/v12` or `./validation/v15` checks payloads
  against the derived schemas. Its `specificationDivergences` option covers
  points where the specifications and the WSDLs disagree;
- `./wire` decodes and encodes their frames.

Sessions negotiate these versions over the memory link and over WebSocket, as
the `ocpp1.2` and `ocpp1.5` subprotocols, at security profile 0 only. The
binding is not an OCA binding, and the project claims no conformance for it;
its one external replay, against SteVe, and the differences it found are in
`docs/interop/legacy-json.md` of the repository (#90). The page
`docs/legacy-ocpp-json.md` of the repository compares both versions with 1.6 and
lists the choices made.

## License

Original code is licensed under Apache-2.0. See the bundled
[provenance notice](provenance/NOTICE.md) for the attribution of the OCPP
sources.

`@open-ocpp-stack/ocpp-ts` exports the JSON schemas of OCPP 1.6, 2.0.1 and 2.1 as the Open Charge
Alliance published them, byte for byte: `/schemas/v16/*.json`, `/schemas/v201/*.json` and
`/schemas/v21/*.json`, with `/schemas/manifest.json` and `/schemas/NOTICE.md`. Redistribute them
unmodified, with that notice, which gives their attribution and terms. More in
[Schema files](https://github.com/open-ocpp-stack/ocpp-ts/blob/main/docs/package-boundaries.md#schema-files).

An application that bundles the package ships neither the license nor the notices
unless it copies them: `LICENSE`, `provenance/NOTICE.md` and, with the schemas of a
version, `schemas/NOTICE.md` (1.6, 2.0.1, 2.1) or `derived-schemas/NOTICE.md` (1.2, 1.5).
Copy these files from `node_modules/@open-ocpp-stack/ocpp-ts/` beside the bundle, or keep the
package external and ship `node_modules`, which also keeps the schema files as published.
The comment that each schema set leaves in a bundle does not replace them. More in
[Bundled applications](https://github.com/open-ocpp-stack/ocpp-ts/blob/main/docs/package-boundaries.md#bundled-applications).
