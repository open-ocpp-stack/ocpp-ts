---
status: "accepted"
date: 2026-12-25
decision-makers: Julien Herr
---

# The messages that an endpoint observes

## Context and Problem Statement

A trace of a session needs each message with its text, direction, time, station and verdict. The
events of an endpoint say that a frame went by, and that another was refused, without the text, and
without the action of a reply. The simulator
([#428](https://github.com/open-ocpp-stack/ocpp-ts/issues/428)) would have to wrap its socket, decode
each frame again and correlate the replies beside the session, and could not do that on SOAP, where a
session has no socket.

How does a session tell what a trace needs, without a payload in the events of everyone else?

## Decision Drivers

- By default no event holds a payload or a text: OCPP content can hold badge ids and vendor data.
- One decoding and one correlation: those of the session.
- The same event on OCPP-J and OCPP-S.
- An endpoint that asks for nothing pays nothing.

## Considered Options

1. **One more event, on an option of the endpoint**: `observation: "metadata" | "raw"`.
2. **More fields on `frame` and `refused-frame`**, with the same option.
3. **The `capture` of the offer** gets every text.
4. **The wire inspector**, given to the endpoint.

## Decision Outcome

Chosen option: 1. `message-observed` has the direction, message type and id, the action (that of its
CALL for a reply), the code of an error, the text with `"raw"`, and the verdict: `valid`,
`tolerated`, `refused` or `unchecked`. `"metadata"` leaves out the text and the paths of a failure.

- The verdict is that of the protocol and of the validation of the payload, and nothing else. Admission and
  handling are not part of it: a CALL without a handler, or refused for a bound, is `valid`, and its
  reply and `overload` tell the rest.
- An incoming message is told once its verdict is known and the session has admitted it or not, before its
  handler; an outgoing one once the transport took the text, as `frame` is. The id of a CALL is taken before
  a listener runs, so that observing changes nothing to the session, whatever a listener has received.
- Every text that reaches the session is told once, a dropped signed CALL and a text that is no JSON
  included. Those that a SOAP channel answers by itself are told through `ChannelListener.aside`.
- What the transport refuses before the session (a binary frame, one too large, an HTTP request
  without a valid envelope or an authorized station) belongs to no session, and is not told.

### Consequences

- Good, because a trace is a listener of one event.
- Good, because the verdict is that of the session, compatibility rules and direction included.
- Good, because the opt-in is on the endpoint, which the operator configures, and not on the offer,
  which several endpoints share.
- Bad, because a consumer of `"raw"` holds personal data: the documentation says so, and the option
  has no default that does it.
- Bad, because `frame` and `message-observed` tell the same message twice to a listener of both.
- Neutral, because a SOAP message is told under the id of its exchange, as every other event: the
  `MessageID` is in the text, and in a field of its own since the
  [amendment](#amendment-the-ids-and-the-payload-of-a-soap-message-2026-12-25).

## Pros and Cons of the Options

### More fields on `frame` and `refused-frame`

- Good, because there is no new event.
- Bad, because `frame` comes before the verdict and the action of a reply are known, and its order
  is a documented contract. Moving it breaks its consumers; without them, a trace still correlates.

### The capture of the offer

- Good, because it is where payloads go already.
- Bad, because it is no event: no stream, no connection id, no order with the other events. And SOAP
  offers take none (ADR 0020).

### The wire inspector

- Bad, because it decodes each frame a second time, knows neither direction rules nor correlation,
  and has no SOAP.

## Confirmation

- `message-observed.test.ts`: each verdict on 1.6, 2.0.1 and 2.1, the number of JSON parsings with and
  without the option, and no text or path in the metadata.
- `observation.test.ts` of the SOAP package: the same on envelopes, both roles, and the Faults of the
  channel, their ids and their payload.
- `doc-samples.test.ts`: the sample of [observed messages](../rpc.md#observed-messages).

## Amendment: the ids and the payload of a SOAP message (2026-12-25)

The simulator ([#441](https://github.com/open-ocpp-stack/ocpp-ts/issues/441)) found that a record made
from the event did not match its envelope nor the logs of the peer, and that its payload cost a
second reading of the XML.

- `addressing` has the `MessageID` and the `RelatesTo` of the envelope, with `"metadata"` too: they
  are ids, as `messageId`, which stays that of the exchange. An object of their own keeps the two
  meanings apart. The peer chooses its own and no edition bounds them, so each is cut after 512 code
  units (implementation policy): longer than any that the SDK writes.
- `payload` has what the session decoded, with `"raw"` only, since it holds what the text holds. The
  event gets a frozen copy: a handler may change its request. A channel gives JSON data; when it gives anything else, the
  event has no `payload`, and the message is processed all the same.
- Only SOAP has them. On OCPP-J the text is JSON, which a consumer parses at a low cost, and a copy
  would double the size of every event. Rejected for the same reason: the payload on both bindings.
- An envelope that the codec refuses gives neither: its headers were not all checked.
