---
"@open-ocpp-stack/ocpp-ts": minor
---

Sessions schedule what they send. `submit` and `call` take a `signal` and `deadlines`, the operation of `submit` has a `state` and a `cancel`, and `createStation` and `createCsms` take `limits` and default `deadlines`. A `late-response` event reports a reply that settles no call, and an endpoint does not give again the last 256 ids it gave for a station identity, which it keeps for the identities with a connection and the last 1,024 disconnected. An `IdGenerator` must not repeat an id for a station identity: the endpoint only catches a repeat within those 256 ids. Nothing is ever sent again. `docs/rpc.md` of the repository describes the rules.

Breaking: a session sends one CALL at a time, on every version. Replies and SENDs go ahead of the CALLs that wait. Breaking: what waits is bounded, by default to 64 messages and 1 MiB for CALLs, SENDs and replies each, and a CALL or a SEND beyond that fails as `queue-full`. Breaking: a CALL that is never answered ends by default, after 30 s without a reply or 60 s in the queue, and a write has 10 s.

Breaking: a session ends with its connection. What was not written fails as `closed`, as later calls do, and what was in flight as `outcome-unknown`: the peer may have acted. What the handlers of the messages it was handling give afterwards is ignored. Breaking: `CallFailure` and `SendFailure` gain the kinds `queue-full`, `canceled`, `deadline`, `closed` and `outcome-unknown`, `SessionEvent` gains `late-response`, and `Operation` gains `state` and `cancel`. An exhaustive `switch` needs a case for each kind and type.
