---
status: "accepted"
date: 2026-12-25
decision-makers: Julien Herr
---

# Relaxed validation and raw frames on a nominal session

## Context and Problem Statement

A session is strict: it refuses an invalid payload in both directions, and writes only what its codec
makes. That is right for a product. A simulator is also a peer that is wrong on purpose, or that
stays up in front of a product that is wrong. Its integration of the SDK
([M5](https://github.com/open-ocpp-stack/ocpp-ts/milestone/6)) found two gaps:

- [#426](https://github.com/open-ocpp-stack/ocpp-ts/issues/426): its operators choose between
  ignoring, reporting and refusing the invalid messages. A session only refuses.
- [#427](https://github.com/open-ocpp-stack/ocpp-ts/issues/427): its expert mode writes any text on
  the connection, a truncated JSON or an unknown message type, and reads the reply itself. The
  [Lab](../lab.md) does this on a connection of its own, without the session, its boot and its
  heartbeats.

How does a session let a test peer be wrong, and stay strict for everyone else?

## Decision Drivers

- A handler of `onCall` never gets a value that its type excludes. The types of the SDK mean
  something only while this holds.
- Strictness is the default, and no configuration away: relaxing is a call that a review sees.
- The engine still correlates, bounds, orders and answers. Nobody writes a second one beside it.
- One mechanism for the three modes of the simulator, chosen for each message and not at the start.

## Considered Options

1. **Functions of a session**: a handler apart for the invalid CALLs, a sending function apart for
   the unchecked ones, a reply that says that it is unchecked, a raw write and a claim on what is received.
2. **A mode of the offer or the endpoint**: `validation: "off" | "warn" | "enforce"`.
3. **A lenient validator**, given to the offer in place of the bundled schemas.
4. **The socket itself**, handed to the application beside the session.

## Decision Outcome

Chosen option: 1.

- `onInvalidCall(session, handler)` receives, as `unknown` and with the validation failure, the CALLs
  that validation refuses. `undefined` leaves the CALL to the session, which refuses it as before.
- `submitUnchecked(session, action, request)` takes an `unknown` request, and gives the failure of
  the validation on the operation.
- `uncheckedResponse(payload)` and `uncheckedCallError(code, …)` give a reply that a handler returns to
  have it sent as it is. Without them, a response is checked as before, in both directions. The first
  trial of the simulator needed it: its scenarios override a response with any payload or code, which
  the raw frames could only do outside the middleware and without the action of the CALL.
- `invalid-payload` tells the failure, without the paths, and whether the CALL was
  admitted for the handler (`delivered`), once that is decided.

The three modes are then: the handler answers without looking, it reports the failure and answers, or
it returns `undefined`. `enforce` is also a session without the handler.

The raw frames follow the same line, on a JSON session:

- `sendRaw(session, text)` writes a text in its turn, through the queue and within its bounds. The
  session neither reads it nor expects a reply.
- `claimFrames(session, claim)` asks the application first of each frame received, with its text and
  a frozen copy of its one decoding, made when it is read. A claimed frame is out of the session: no answer, no correlation, no
  `late-response`.
- Both are told as `raw-frame`.

The correlation of a raw CALL stays with the application, which alone knows what its text means. The
session does not guess it: a raw text may repeat an id, hold none, or be a reply.

All of them are exported by `/rpc/testing`, and not by the root nor `/rpc`: the import says that a
module does what a product does not. They run on the engine of `/rpc`, whose code is the same with
or without them. `scripts/check-boundaries.mjs` keeps every other module of the SDK away from this entry point.

### Consequences

- Good, because the type of every handler and response stays true.
- Good, because the opt-in is by session: one endpoint can serve a strict and a relaxed one.
- Good, because admission, middleware, deadlines and duplicate detection apply unchanged.
- Bad, because an application that wants one function for valid and invalid requests registers it
  twice, and types its request itself in the second place.
- Bad, because a claim runs for each frame, and one that is wrong takes frames that the session
  waits for: a CALL whose reply is claimed ends at its deadline.
- Bad, because a raw CALL does not count as the one in flight: a peer can see two, which is what the
  test of a peer may want.
- Bad, because the type of every handler of a CALL admits an unchecked reply. Only a named function
  gives one, which a review sees.
- Neutral, because `HandlerContext` has an optional `failure`, which only middleware can see there.

## Amendment: no helper for a raw exchange (2026-12-26)

The Open OCPP TCK ([#452](https://github.com/open-ocpp-stack/ocpp-ts/issues/452)) asked whether
`/rpc/testing` should send a raw text and resolve to the reply, a timeout or the close, as the Lab
does. It does not: the documentation has the function to copy, which a test runs.

- The session cannot know which frame answers a text that it does not understand. A peer that
  cannot read the id answers `"-1"` or `null`, and SteVe and CitrineOS differ. The Lab correlates by
  id alone, and its caller sees every other frame; a session handles them.
- A session has one claim. A helper would take it from the application, or need a second one with an
  order between them.
- A test that needs these outcomes and no station has the Lab, and [the Lab page](../lab.md#the-lab-or-a-session)
  says which one to use.

To revisit when a second consumer writes the same function.

## Amendment: what an envelope can lack (2026-12-26)

The migration audit of the simulator
([#461](https://github.com/open-ocpp-stack/ocpp-ts/issues/461)) found that `submitUnchecked` refused
on SOAP a `meterValue` with no `sampledValue`, which its firmware quirks send.

- On SOAP, an unchecked request or response is sent when it lacks an element that the WSDL requires,
  or has an empty list for one. XML writes both alike: the element is not there. The `failure` says
  `minOccurs`, as the strict refusal does.
- The rest is still refused before anything is sent: an element that the WSDL has not, a value of
  another type, a text that XML cannot carry, and an absent text content, which XML cannot tell from
  an empty one.
- `encodeSoapRequest`, `encodeSoapResponse` and `decodeSoap` stay strict, and take no option for it.

## Amendment: a CALL left unanswered (2026-12-28)

The simulator ([#482](https://github.com/open-ocpp-stack/ocpp-ts/issues/482)) leaves a CALL of the
CSMS unanswered on demand: an inbound policy that ignores it, or a scenario that answers it with a raw
frame. A handler could not say so. `undefined` is answered `InternalError`, and a promise that never
settles holds its place, so the CALLs past `maxInFlight` were refused with `GenericError`.

- `noReply()`, in `/rpc/testing` with the two unchecked replies, is a third one: nothing is written,
  the place is freed at once and the CALL is forgotten. `afterReply` gets `withheld`.
- A frame that answers it later is the application's, as every raw frame is: the session keeps no
  record of a CALL it did not answer, so it can neither refuse nor correlate that text.
- On SOAP the HTTP exchange still needs an answer. It gets the one of a reply that cannot be written,
  the `Receiver` Fault at `requestMs`, rather than a new rule of the channel.

## Pros and Cons of the Options

### A mode of the offer or the endpoint

- Good, because it is one word in a configuration.
- Bad, because the handlers of `onCall` would get anything under their precise type, or every
  handler would have to be typed `unknown` as soon as the mode exists.
- Bad, because it is fixed for a session, and a setting left on reaches production unseen.

### A lenient validator

- Good, because it needs nothing new.
- Bad, for the same reason of types, and because no event tells what was wrong.

### The socket itself

- Bad, because a text written beside the queue breaks the order, the bounds and the drain, and a
  reply read twice is answered twice.

## Confirmation

- `session-invalid-calls.test.ts` and `session-invalid-calls.types.ts`.
- `session-unchecked-replies.test.ts` and `session-unchecked-replies.types.ts`.
- `session-raw-frames.test.ts` and `session-raw-frames.types.ts`.
- `websocket-raw-frames.test.ts`: a raw exchange beside ordinary CALLs over a real socket, from each role on
  1.6, 2.0.1 and 2.1.
- `rpc-inbound.test.ts`, `session-validation.test.ts` and `session-frames.test.ts`: the strict
  answers, unchanged.
- `doc-samples.test.ts`: the samples of [relaxed validation](../rpc.md#relaxed-validation) and
  [raw frames](../rpc.md#raw-frames).
