---
status: "proposed"
date: 2026-12-29
decision-makers: Julien Herr
---

# An optional package for Open OCPP Trace

## Context and Problem Statement

[#37](https://github.com/open-ocpp-stack/ocpp-ts/issues/37) asks for an optional adapter that turns
the messages the SDK observes ([ADR 0024](0024-observed-messages.md)) into
[Open OCPP Trace](https://github.com/open-ocpp-trace/specification) records. The SDK must not depend
on the Trace SDK, and an application that writes no trace must install nothing more.

Where does the adapter live, and what does it take from the Trace SDK?

## Decision Drivers

- The events of the SDK still change with each alpha, and the format does not: a change of an event
  must fail the tests of the adapter in the same pull request.
- The Trace SDK is on GitHub Packages only, which asks for a token even for a public package. Neither
  the users of the adapter nor the contributors to this repository should need one.
- The specification decides whether a record is right.

## Considered Options

1. **A package here, without the Trace SDK**: it declares the type of a record, and its tests use the
   schema and the reference traces of the specification, vendored at a pinned commit.
2. **A package here that depends on `@open-ocpp-trace/core`**, at run time or when it is built.
3. **A package of the Trace SDK**, with this SDK as a peer.

## Decision Outcome

Chosen option: 1. `@open-ocpp-stack/ocpp-ts-trace`, in `packages/trace`, has no dependency, and the
SDK as a peer, for its types only. It is released with the SDK, in the same version.

- Two pure functions, one per source: `traceMessage` for `message-observed`, OCPP-J and SOAP, and
  `traceObservation` for the wire inspector.
- By default a record holds no text, payload, connector, error description or details, even if the
  event does. `content: "raw"` keeps them, unredacted.
- What the format cannot represent gives a reason and no record: a transport event, a SEND, a
  CALLRESULTERROR, a text that is no message, and, with its text, a frame that the record would not
  match in full.
- A string that the SDK cut is left out of the record. The SDK names those strings in `cut`, so that the
  package copies none of its bounds and does not guess from the mark `…`.
- Subscribing, buffering, redaction and storage belong to the application.

### Consequences

- Good, because the adapter needs no token, to install it or to work on it.
- Good, because its records are checked against the schema itself, and not against a reading of it.
- Bad, because the type of a record is declared twice, here and in the Trace SDK. The two are
  assignable to each other today, and only the schema is checked by CI.
- Bad, because a new version of the format is taken by hand: the corpus, the type and the mapping.
- Neutral, because the corpus has OCPP 1.6 over JSON only. SOAP records are checked against the schema
  and the correlation rule.

### Confirmation

`packages/trace/test` replays the reference traces and runs the two example applications.
`scripts/verify-trace-package.mjs`, in `package:verify`, runs them from the packed packages under
Node.js and Bun, and checks that the SDK and the SOAP package never name this one.

## Pros and Cons of the Options

- **2** reuses the type and the validator of the Trace SDK, but `bun install` would then ask every
  contributor for a token. It can replace option 1 once the Trace SDK is on npm.
- **3** keeps the adapter beside the format, but a change of an event breaks it only when the Trace SDK
  takes the next version of this one, and its users need a token.
