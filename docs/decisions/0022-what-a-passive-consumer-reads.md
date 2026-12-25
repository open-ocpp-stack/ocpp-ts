---
status: "proposed"
date: 2026-12-25
decision-makers: Julien Herr
---

# What a passive consumer reads of a frame

## Context and Problem Statement

A gateway relays the text of each frame and wants to know what is in it: to log, archive and
check it, never to answer it. Its integration of the SDK found two gaps.

- [#415](https://github.com/open-ocpp-stack/ocpp-ts/issues/415): the passive inspector gives no
  payload. A relay that validates payloads drops it and assembles the decoder, the validator and a
  correlation again, or decodes each frame twice.
- [#417](https://github.com/open-ocpp-stack/ocpp-ts/issues/417): `decodeFrame` gives a reason, a
  type and an id for a frame it refuses. A CALLERROR without details, or a CALL whose id has 37
  characters, is refused rightly, but a trace format represents both, so the gateway keeps a
  lenient parser of its own.

What does the SDK give a consumer that answers nothing?

## Decision Drivers

- One parsing of each text: a relay runs on every frame.
- The verdict of a receiver stays one thing. No option makes `decodeFrame` lenient.
- The default observation still holds no payload.
- The SDK does not guess how a gateway correlates.

## Considered Options

1. **Hand over the codec's result, and read its parts apart**: the inspector's observation carries
   the `DecodeResult`, a refusal carries the parsed value, and a separate function reads the parts
   of a value without judging it.
2. **A passive session**: an observer that also correlates the CALLs, authorizes and validates.
3. **A richer diagnostic**: `FrameDiagnostic` carries the action, payload and error fields.
4. **A lenient mode of `decodeFrame`.**

## Decision Outcome

Chosen option: 1.

- `createWireInspector({ capture: "decoded" })` gives the observation `decoded`, the result of the
  one `decodeFrame` its metadata come from. It is opt-in, and neither bounded nor redacted.
- The refusal of `decodeFrame` carries `value`, the parsed JSON, absent when the text is no JSON.
- `readFrameParts(value)` reads the message type, id, action, payload and error fields by position.
  It takes no version, gives no verdict, and leaves out what it does not find.
- `boundText(text, limit)` is public, since these strings are the peer's.
- The composition with `authorizeAction` and the validator is a documented sample, compiled and run
  by the tests, not an API.

A `null` payload is read as `{}` by an observer. The texts allow it for an empty payload (J16 Table 4,
P4 §4.1.5), so a relay that reports it as invalid is wrong. The validator still refuses it, because
its success types the payload as an object, and sessions still refuse it by their own policy.

Verdicts and due responses do not change.

### Consequences

- Good, because a relay checks envelope, direction and payload on one parsing.
- Good, because a log or a viewer describes a refused frame without a parser of its own.
- Bad, because the parts do not say that a type was written as text or that elements were left
  out: a trace archive, whose record must match the text, still checks the value itself. A signal
  for it belongs to the trace export ([#37](https://github.com/open-ocpp-stack/ocpp-ts/issues/37)).
- Neutral, because a refusal keeps the parsed value alive as long as its result, beside its text.
- Bad, because a relay still writes its correlation, some twenty lines of the sample.
- Bad, because `decoded` exposes payloads to an observer that asked for it, personal data included:
  the documentation says so.

## Pros and Cons of the Options

### A passive session

- Good, because a relay would write nothing.
- Bad, because correlation depends on the topology: in a gateway, one CALL is answered by its primary
  CSMS and by each mirror, and how long an unanswered CALL is remembered is a policy. One consumer is
  too few to fix this in an API. It can be built on option 1 later.

### A richer diagnostic

- Good, because everything is in one object.
- Bad, because the diagnostic goes into logs, so it must not hold a payload, and because a refused
  frame would be read in the codec even for the receivers that only answer it.

### A lenient mode

- Bad, because the same function would accept a frame for one caller and refuse it for another, and a
  session with the wrong option would accept invalid frames.

## Confirmation

- `wire-parts.test.ts`: the refused frames of #417 on 1.6 and 2.0.1, with their verdict, due response
  and parts.
- `wire-refusals.test.ts` and `wire-legacy-refusals.test.ts`, unchanged: every verdict and response.
- `wire-inspect-disabled.test.ts`: one decoding per frame in decoded capture.
- `doc-samples.test.ts`: the sample of [wire inspection](../wire-inspection.md#validating-the-payloads).
