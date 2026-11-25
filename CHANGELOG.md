# Changelog

This file records notable changes to Open OCPP Stack TypeScript.

The format follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)
and versions follow [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Opt-in JSON decoding of the OCPP 1.6 DataTransfer `data`: `defineDataTransfer({ …, dataEncoding: "json" })` validates the decoded value against the request or response schema of its `vendorId` and `messageId`, and a success of `validate` or `safeParse` returns it as `decodedData`. The payload keeps the received text. A text that is not JSON fails at `/data` with the keyword `dataEncoding` and the code `PropertyConstraintViolation`, and `maxDepth` bounds the whole decoded value. Other versions refuse the option, in the types and with a `TypeError`. Registrations without it give the same results as before.
- `defineDataTransfer` takes `required: { request?: boolean, response?: boolean }` to ask for `data` in one direction only; `true` still stands for both. Any other value, an object that is not a plain object included, throws a `TypeError`.
- `/rpc` exports the types of the ports of sessions: `Clock` (monotonic time and wall clock), `Scheduler`, `IdGenerator`, `Transport` and `TransportListener`. Sessions use the ids and the transport; the clock and the scheduler of an endpoint have no effect yet.
- A `/testing` entry point for deterministic tests without sleeps or patched globals: `createVirtualTime`, a clock and a scheduler that move only with `advance` and settle promise chains between tasks, and `createSeededIds`, reproducible ids shaped like UUID v4.
- `/transports/memory` exports `createMemoryLink`, a pair of `Transport` ends in memory, with its types `MemoryLink`, `MemoryFrame` and `MemoryDelivery`. A script decides for each frame whether it is delivered, lost, delayed on a `Scheduler` or duplicated, and `disconnect` ends both sides with a cause. `connectMemory` opens sessions on it with its `link` option.
- The action types and `authorizeAction` take the binding, `json` by default: `ActionName<V, B>`, `CallAction<V, Sender, B>`, `SendAction<V, Sender, B>` and `authorizeAction({ binding })`. On OCPP 1.6 SOAP the 11 Security Whitepaper actions are excluded from the types and refused as `binding-not-supported` in both directions, SEND never travels over SOAP, and `soap` with 2.0.1 or 2.1 does not compile and throws a `TypeError`. Actions registered with `defineAction` are refused on SOAP.
- Negotiated sessions. `defineOffer({ version, binding: "json", schemas, extensions? })` defines a profile of OCPP 1.6, 2.0.1 or 2.1, with its own validator and a frozen copy of its extension registries; `createStation` and `createCsms` take offers in order of preference, and optionally a `clock`, a `scheduler` and an `ids` generator; `SessionOf` gives the sessions an endpoint can have. `/rpc` and the root entry point export them, with the types `Offer`, `Endpoint` and `NegotiationFailure`. `Session` has a fourth type parameter for the vendor actions of its offer, which a session may forget and never gains.
- Sessions send and handle every action of their version, binding and role: `call`, `submit` and `onCall` take the CALL actions of the model between a station and a CSMS, `send` and `onSend` the SEND actions of OCPP 2.1 over JSON, with the generated payload types of the version. Among them are the 11 Security Whitepaper actions of OCPP 1.6, over JSON only. Actions exchanged with a Local Controller only, such as `PublishFirmware`, are left out. The same rules hold at run time for plain JavaScript callers and incoming messages, with the extension registries of the offer.
- Sessions send and handle the vendor actions that `defineAction` registers in their offer, over JSON: `call`, `submit` and `onCall` take them with their own payload types, checked with their schemas at the four boundaries. Their `routes` decide of the direction at run time, and each side of a connection uses its own registry.

### Changed

- **Breaking:** `connectMemory` takes a station and a CSMS instead of two profiles, and an optional station `identity`. It returns a `Result`: the first offer of the station that the CSMS has too, or a `no-common-offer` failure with the versions of both, instead of a `TypeError`. Endpoints it did not get from `createStation` and `createCsms`, in that order, are a `TypeError`. An optional `link` is the connection, a link without faults by default. A link that has already ended is a `disconnected` failure with its `cause`. An object that `createMemoryLink` did not create, or a link that already has sessions, even if it has ended since, is a `TypeError`.
- **Breaking:** a session answers an incoming CALL that its version, binding or roles refuse with the code of `authorizeAction`: `NotSupported` for an action it knows, such as one in the wrong direction, instead of `NotImplemented`. An action that the version does not list, or that has no handler, is still answered `NotImplemented`. A CALL whose payload is `null`, an array or a scalar is refused for its action first, and a CALL or SEND refused for its action gives no `invalid-payload` event.
- **Breaking:** sessions check the payloads of requests, responses and SENDs with the validator of their offer, on the text that travels, and refuse the invalid ones. An invalid outgoing request is an `invalid-request` failure with the validation `failure`, and is not sent. An invalid incoming CALL is answered with the code of the validation failure, even without a handler, and an invalid incoming SEND is dropped: both give an `invalid-payload` event. An invalid response from the peer is an `invalid-response` failure, with the validation `failure`; an invalid response from a handler gives a `handler-error` event and is answered with `InternalError`. A DataTransfer response is checked with the `vendorId` and `messageId` of its request.
- **Breaking:** `CallFailure` and `SendFailure` gain the `invalid-request` kind: an exhaustive `switch` over the kinds needs a case for it.
- **Breaking:** the action given to `call`, `submit`, `send`, `onCall` and `onSend` must be one action: a union is refused, as it would mix the payloads of its members.
- **Breaking:** the first type argument of `onSend` is the action, and the second one is the outcome of the handler, which was its only type argument: `onSend<void>(…)` becomes `onSend<"NotifyPeriodicEventStream", void>(…)`. Calls without explicit type arguments do not change. `send`, which had no type parameter, takes the action as one.
- **Breaking:** message ids are random UUIDs instead of `"1"`, `"2"`…, and come from the endpoint, so that they are never reused over its connections. Code that predicts them must give the endpoint an `ids` generator, such as `createSeededIds` of `/testing`.
- **Breaking:** `AuthorizationReason` gains `binding-not-supported`, which maps to `NotSupported`: an exhaustive `switch` over the reasons needs a case for it. `authorizeAction` only returns it for `binding: "soap"`.
- **Breaking:** the generated payload types of `./model/v12`, `./model/v15`, `./model/v16`, `./model/v201` and `./model/v21` are type aliases instead of interfaces, so `encodeFrame` takes a generated payload as it is: `encodeFrame([3, id, response], { version })` no longer needs `{ ...response }`. Code that adds properties to these types by module augmentation no longer compiles: declare a type of your own, for example `interface MyRequest extends AuthorizeRequest { … }`, which still compiles. `encodeFrame` still refuses the interfaces you write, and `{ ...payload }` still makes them acceptable. Nothing changes at run time.
- `encodeFrame` has a lossless contract: it sends the JSON projection of a frame, reading each value once, and the text decodes to a frame equal to that projection. Symbol-keyed and non-enumerable properties and array metadata are left out, and `-0` is written `0`, as before. Payloads with a `null` prototype nest as deep as plain ones.
- `encodeFrame` refuses, as `invalid-payload` naming the JSON pointer, a `toJSON` method that is hidden (non-enumerable), inherited or set on an array, a `toJSON` getter on `Array.prototype` or `Object.prototype`, and a `JSON.rawJSON` value. In a session, `call` resolves with a `transport` failure and a handler response is answered with `InternalError`. Error details whose hidden `toJSON` returned something else than an object, and a frame whose `toJSON` returned something else than a valid frame, could be refused with another reason (such as `invalid-error` or `unknown-message-type`) and are now `invalid-payload`; a frame array with a `null` prototype, refused before, is now encoded.

### Fixed

- A DataTransfer registration with `required: true` no longer refuses an `UnknownVendorId` or `UnknownMessageId` response without `data`: OCPP 1.6 core §4.3 says the data element SHALL not be present with `UnknownVendor`, so `required` now applies to a response only when its `status` is `Accepted` or `Rejected`, in every version, with or without `dataEncoding`. In OCPP 1.6, an `UnknownVendorId` response that carries `data`, even `""`, now fails with or without a registration: a `not` diagnostic at `/data` with the code `OccurenceConstraintViolation`, before any registration schema or `dataEncoding` runs. Other versions and `UnknownMessageId` keep checking such `data` against the response schema, so the 1.5 DataTransfer response is no longer included in 1.6 in the matrix of `docs/legacy-ocpp-json.md`.
- The types refuse a `dataTransfer` extension registry on OCPP 1.2, which has no DataTransfer, in `createValidator` and in `authorizeAction`: `ValidationExtensions<"1.2">["dataTransfer"]` is `never`. Generic versions, unions of versions and registries typed for no known version still take it, and `createValidator` still throws a `TypeError` on 1.2.
- `encodeFrame` sends the values it checked. A hidden or inherited `toJSON` could replace a payload or the message id after the checks, a getter that changed between two reads could be sent as `null` or dropped, and `JSON.rawJSON` text went out unchecked.
- The OCPP 1.2 `RemoteStartTransaction` request reports a `connectorId` of 0 or less (1.2 §6.22) on its own, with the new rule `1.2-remote-start-transaction-request-connector-id`: a second warning at `specificationDivergences: "warn"`, a second diagnostic at `"block"`, whose `code` stays `FormationViolation`. A positive or absent `connectorId` gives the same result as before.

## [0.0.1-alpha.1] - 2026-11-24

### Added

- OCPP-J frame decoding and encoding for OCPP 1.6, 2.0.1 and 2.1, which keeps the received text, reports the response a refused frame is owed, and narrows decoded error codes with `isRpcErrorCode`.
- Passive wire inspection with `createWireInspector`, which observes OCPP-J frames without changing them, captures metadata only by default, bounds raw capture in UTF-8 bytes, and contains observer failures.
- A versioned action catalog and action typing helpers for OCPP-J 1.6, 2.0.1 and 2.1, with SEND eligibility kept separate from CALL.
- Payload types for OCPP 1.6, 2.0.1 and 2.1 generated from the vendored OCA JSON schemas, `RequestOf`/`ResponseOf` for CALL actions, `SendPayloadOf` for SEND actions, and type-only `./model/v16`, `./model/v201` and `./model/v21` entry points.
- Strict payload validation for OCPP 1.6, 2.0.1 and 2.1 against the vendored OCA JSON schemas, shipped by the `./validation/v16`, `./validation/v201` and `./validation/v21` entry points: `createValidator` with an internal JSON Schema subset engine (no `eval`, no dependency) and per-version OCPP error codes, `authorizeAction` for action, frame and direction, and per-validator extension registries for vendor actions, DataTransfer data (optionally `required`) and CustomData.
- The 11 OCPP 1.6 Security Whitepaper Edition 4 actions (certificates, signed firmware updates, security events and logs) in the OCPP 1.6 JSON catalog, typed and validated against the 22 vendored OCA schemas. A whitepaper action sent in the wrong direction is refused as `NotSupported`, and `defineAction` refuses their names on 1.6. `capabilities.json` lists the origin of every action, which tells them from the 28 core ones.
- OCPP 1.2 and 1.5 over JSON: payload types and type-only `./model/v12` and `./model/v15` entry points, strict validation with `./validation/v12` and `./validation/v15` against 84 JSON schemas derived from the pinned WSDLs, rows in the action catalog and in `authorizeAction`, and the frames and error codes of OCPP-J 1.6 in `/wire`. No session negotiates these versions. This project derives the binding: it is not an Open Charge Alliance (OCA) binding, and the project claims no conformance and no interoperability for it.
- The `specificationDivergences` option of `createValidator` on OCPP 1.2 and 1.5: 45 named rules cover points where the specifications and the WSDLs disagree. The default, `"warn"`, accepts the payload and lists the broken rules in `warnings` on the successful result; `"block"` refuses it, with the rule id on the diagnostic; `"ignore"` does not check the rules. Other versions have no such option, and the types and results of their validators do not change.
- Provenance data for OCPP 1.2 and 1.5: `sources.json` pins their specifications and WSDLs, and `capabilities.json` lists their JSON and SOAP bindings, with the origin `derived-ocpp-j-1.6` for the JSON ones.

### Changed

- **Breaking:** `Version` gains `"1.2"` and `"1.5"`, so a `Record<Version, …>` or an exhaustive `switch` needs two more entries. `Version` is no longer assignable to `ProtocolProfile["version"]`, which keeps the versions that sessions negotiate: use that type in session code.
- **Breaking:** the 1.2 and 1.5 releases of `sources.json` have no `edition`, `jsonSpecification` or `jsonSchema`, and their `errata` is empty: code that reads these keys on every release must check for them.
- Sessions decode incoming frames with `decodeFrame` for their negotiated version, and frames the version refuses (message types it does not define, invalid message ids or actions) are ignored. A CALL or SEND whose payload is not a JSON object (`null`, accepted on the wire, an array or a scalar) never reaches its handler: a new `invalid-payload` session event reports it, and the CALL is answered with the version's payload code (`FormationViolation` for 1.6, `ProtocolError` for 2.x). A CALLRESULT whose payload is not a JSON object (`null`, an array or a scalar) settles its pending call with a new `invalid-response` failure. A CALLERROR refused only because its 2.x description exceeds 255 characters still settles its pending call as a `remote` error.
- `encodeFrame` refuses, as `invalid-payload` naming the value's JSON pointer, frames carrying values JSON would drop or rewrite (`undefined`, non-finite numbers, functions, symbols, bigints, cycles, `Date`s and other non-plain objects, objects with `toJSON`) instead of sending a different message. Sessions throw a `TypeError` with that message when encoding one: `call` resolves with a `transport` failure and a handler response is answered with `InternalError`.
- The SDK is verified with Bun 1.4.5 instead of 1.4.4, and its published types with TypeScript 7 as well as TypeScript 6.

### Removed

- **Breaking:** `inspectWire` and its `Frame` and `WireInspection` types are removed from `/wire` and the root entry point; use `decodeFrame(raw, { version })`.

### Fixed

- The DataTransfer `data` and CustomData registries share the validator's `limits.maxIssues` budget: many invalid `customData` objects no longer yield more than `maxIssues` diagnostics, and the list ends with one `maxIssues` diagnostic when any was dropped.

## [0.0.1-alpha.0] - 2026-11-22

### Added

- Standalone TypeScript SDK alpha for Node.js 22.13+, 24 and 26, and Bun with ESM exports and no runtime dependencies.
- Typed negotiated sessions, request/response calls, deferred results, OCPP 2.1 SEND, and passive JSON frame inspection.
- An in-memory transport and an external example that exchanges OCPP 1.6J BootNotification.
- OCA provenance and capability data covering OCPP 1.6 JSON and SOAP, 2.0.1 JSON, and 2.1 JSON.

[Unreleased]: https://github.com/open-ocpp-stack/ocpp-ts/compare/v0.0.1-alpha.1...main
[0.0.1-alpha.1]: https://github.com/open-ocpp-stack/ocpp-ts/compare/v0.0.1-alpha.0...v0.0.1-alpha.1
[0.0.1-alpha.0]: https://github.com/open-ocpp-stack/ocpp-ts/compare/354f1889acb411a55d7dcc6b47b6c85a389dccfd...v0.0.1-alpha.0
