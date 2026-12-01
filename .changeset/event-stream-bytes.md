---
"@open-ocpp-stack/ocpp-ts": minor
---

`events(endpoint, { buffer, bufferBytes })` bounds a stream of events by bytes as well as by count. `bufferBytes`, optional, is how many bytes the events the stream keeps for its reader may take, measured as the UTF-8 length of each event's JSON text: 2 ** 20 (1 MiB) by default, as the outgoing queue of a session, and a safe integer from 1, or `events` throws a `RangeError`. A new event that would take more, or that takes more on its own, is dropped and counted in `dropped`, as one past `buffer`; an event handed to a waiting read is not kept and does not count. This bounds what a stream holds even for strings the SDK leaves unbounded, such as the identity of an OCPP 1.6 station or a `connectionId` from a custom `ids` port.
