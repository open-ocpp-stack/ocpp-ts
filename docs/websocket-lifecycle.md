# WebSocket lifecycle

This page is meant to become the "Lifecycle" section of the WebSocket transport guide. It says
how a station connector, its connections and a CSMS listener start, reconnect, stay alive and
close. [ADR 0016](decisions/0016-websocket-transport-and-endpoint-events.md) records the
transport and its endpoint events; [Sessions and RPC](rpc.md) says what a session does with its
messages, and what [the end of a connection](rpc.md#end-of-the-connection) settles.

Section references use these abbreviations for the pinned OCA documents (see
[normative provenance](normative-provenance.md)):

| Abbreviation | Document                                                        |
| ------------ | --------------------------------------------------------------- |
| J16          | OCPP-J 1.6 specification                                        |
| J16E         | OCPP-J 1.6 errata sheet, 2025-04                                |
| J201         | OCPP 2.0.1 Edition 4, Part 4 (OCPP-J), P4-201 in the codec page |
| J21          | OCPP 2.1 Edition 2, Part 4 (OCPP-J), P4-21 in the codec page    |
| P2-201       | OCPP 2.0.1 Edition 4, Part 2 (specification)                    |
| P2-21        | OCPP 2.1 Edition 2, Part 2 (specification)                      |

"Implementation policy" marks a choice of this project that no clause settles, and
"interpretation" a reading of a quoted clause (see [reference sources](reference-sources.md)).

## States

Each `connectWebSocket` call starts one **station connector**. Its handle, a
`WebSocketConnection`, has a read-only `state`:

| State            | Meaning                                                                                                                                                                                                                                                                | Moves to                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `connecting`     | An attempt is in progress.                                                                                                                                                                                                                                             | `connected`, `reconnect-wait`, `closed` |
| `connected`      | Its connection is open.                                                                                                                                                                                                                                                | `reconnect-wait`, `closed`              |
| `reconnect-wait` | With `reconnect`, it waits before its next attempt.                                                                                                                                                                                                                    | `connecting`, `closed`                  |
| `closed`         | `close` ended it, its first attempt failed, without `reconnect` its connection ended, or a `backoff`, an ids port or the scheduler threw during a reconnection ([reconnection](#reconnection)): it frees the identity and `close(connection)` rejects with that error. | none                                    |

A **connection** exists once its handshake succeeded, and goes `open → closing → closed`; a peer's
close ends an open connection at once. A failed handshake is a `HandshakeFailure`, never a
connection. That state is internal: a station sees the state of its connector.

A **listener** of `listenWebSocket` has a read-only `state`: `listening` until `close`, `closing`
while its connections end, then `closed`.

### A second connect of the same identity

While a connector of the same station and the same identity is not `closed`, `connecting`
included, a second `connectWebSocket` resolves `{ ok: false, error: { kind: "invalid-state",
state } }`, `state` being that connector's, before any I/O. Other identities, and other stations,
connect as they would. Once the first connector is `closed`, after a failed first attempt
included, the identity is free again.

`connectWebSocket` resolves a `ConnectFailure`: a `HandshakeFailure` or that `InvalidState`.

### Aborting a connect

`connectWebSocket(station, { …, signal })` takes an `AbortSignal`. An abort during the handshake
resolves `{ ok: false, error: { kind: "aborted" } }`: no session opens, and a socket that the
runtime opens afterwards is closed. A signal already aborted makes no I/O and holds no identity.
Once connected, the signal does nothing: `close(connection)` ends the connection.

## Reconnection

Reconnection is opt-in, for a station only:
`connectWebSocket(station, { …, reconnect: { backoff } })`. `backoff(attempt)` gives the delay, in
milliseconds, before each attempt.

Once a connection that **opened** ends other than by `close` (the peer closed it, the network
lost it, a limit or the [pong timeout](#liveness) closed it), the connector moves to
`reconnect-wait`, tells a `reconnect-scheduled` event with `attempt`, `delay` and `identity`, after
the `connection-closed` of the lost connection, waits on the endpoint `Scheduler`, then makes a new
attempt in `connecting`. `attempt` is 1 after the loss, and one more after each failed attempt; a
connection that opens starts again at 1. A reconnection's handshake times out as any other.

The first attempt is not retried: its failure is returned at once, as without `reconnect`. J201
§5.4 and J21 §5.4 reconnect "When the connection is lost". P2-201 B10.FR.09 (and P2-21, identical)
says "The Charging Station SHOULD NOT stop trying to reconnect to the CSMS": retrying a first
attempt is the application's, which can loop on `connectWebSocket` with the delays of
`retryBackOff` and stop with its `signal`. See [limitations](#limitations).

A `backoff` that throws, or gives a delay that is not a finite number of at least 0, is a
programmer error: the connector closes, frees the identity, and `close(connection)` rejects with
what it threw, or a `TypeError`. So does an ids port that throws while a reconnection opens.

### `retryBackOff`

`retryBackOff({ waitMinimum, randomRange, repeatTimes, random })` builds a `backoff` from the
algorithm of OCPP 2.0.1 and 2.1:

> "The first reconnection attempts SHALL be after a back-off time of: RetryBackOffWaitMinimum
> seconds, plus a random value with a maximum of RetryBackOffRandomRange seconds. After every
> failed reconnection attempt the Charging Station SHALL double the previous back-off time, with a
> maximum of RetryBackOffRepeatTimes, adding a new random value with a maximum of
> RetryBackOffRandomRange seconds to every reconnection attempt. After RetryBackOffRepeatTimes
> reconnection attempts, the Charging Station SHALL keep reconnecting with the last back-off time,
> not increasing it any further. After a successful connection the backoff wait timer SHALL be
> reset to RetryBackOffWaitMinimum seconds." — J201 §5.4, J21 §5.4.

The delay of `attempt` is `waitMinimum * 2 ** min(attempt - 1, repeatTimes) + random() *
randomRange`. Interpretation: the base wait doubles after each failed attempt, at most
`repeatTimes` times; a fresh random part is added to every attempt and is never doubled; the
connector starts again at attempt 1 after a connection opens.

- All values are in **milliseconds**, as the `Scheduler`. The `RetryBackOff*` keys are in seconds,
  "Required yes" and without default (J201 §8.1–8.3, J21 §8.1–8.3): multiply them by 1000. The SDK
  gives no default.
- `random` draws in `[0, 1)`, `Math.random` by default; inject it for deterministic tests.
- OCPP 1.6 has no back-off keys. J16E §3.4 only says, after a 404, "The Charge Point SHALL retry
  with an appropriate back-off mechanism to prevent overloading the Central System". Using
  `retryBackOff` with 1.6 is implementation policy.

### The handle across connections

The handle always gives the **current** connection: `connectionId` and `session` are getters.
Until a reconnection opens, they give the ended connection; once it opens, the new one.

- Read `handle.session` from the `session-opened` of the new connection on. The listeners of its
  `connection-opened` already read the new `connectionId` and the `connected` state, but still the
  previous session.
- A `session` copied out of the handle stays that of its connection. Once that connection ended,
  its calls settle as at any end of a connection and fail as `closed` afterwards.
- Nothing is replayed ([ADR 0012](decisions/0012-outbound-scheduling-of-sessions.md)): a CALL
  whose write had started when the connection dropped ends as `outcome-unknown`, `closed`; one
  still queued ends as `closed`. None is written on the next connection.
- Each connection has a new `connectionId`, never one of the connector's past connections: the
  connector draws again when the ids port repeats one.
- The SDK sends no BootNotification on its own. "When reconnecting, a Charging Station SHOULD NOT
  send a BootNotification unless one or more of the elements in the BootNotification have changed
  since the last connection" (J201 §5.4; J16 §5.4 says the same in lowercase): that is the
  application's.

## Liveness

The ping/pong of the WebSocket transport is the liveness check. `limits.pingIntervalMs` (30,000 by
default; 0 disables it, as a `WebSocketPingInterval` of 0 does, J16 §7 Table 8, J201 §8.4) sets the
interval between pings, and `limits.pongTimeoutMs` (10,000 by default) how long to wait for a pong
before dropping the connection, ended with the initiator `network`. With `reconnect`, the connector
then reconnects. Both defaults are implementation policy: no edition gives a default
`WebSocketPingInterval` (J16 §7 Table 8, J201 §8.4, J21 §8.4), and none was found that defines a
pong timeout (unverified).

There is no idle timeout: "The Client (Charging Station) SHALL keep this WebSocket connection open
all the time." — J201 §3.1, J21 §3.1.

## Shutdown

`close(target, { drain })` closes a station connector or a listener. `drain` is in milliseconds,
0 by default.

1. **Stop admitting.** A connector schedules no reconnection: `close` cancels a wait, or aborts an
   attempt in progress. A listener accepts no new upgrade and aborts its handshakes in progress;
   each, and each upgrade that comes while it closes, is told as `handshake-rejected` with the
   failure `aborted`.
2. **Wait.** While `drain` lasts, a CALL or a SEND that the application makes fails as after the
   end of the connection (`closed`) and is not written. The CALLs that come are handled as usual,
   and their replies written. The wait ends once no CALL awaits its reply, no SEND is being written
   and no handler is in flight, or once `drain` has elapsed.
3. **Close.** The socket closes with **1000** for a connector, **1001** (going away) for the
   connections of a listener. Implementation policy: OCPP names no WebSocket close code. The end of
   the connection then settles what is left (ADR 0012): a CALL whose reply has not come is
   `outcome-unknown`, and a reply that comes later is too late.
4. **Bound.** A peer that does not complete the closing handshake within `handshakeTimeoutMs` (of
   the connector's or the listener's `limits`, 10,000 by default) is terminated when the socket
   can be (`ws`). A socket that cannot, such as a WHATWG `WebSocket` (the default client), is
   ended by the SDK at that bound: `connection-closed` with the code 1006, `clean: false` and the
   initiator `local`, and nothing that socket tells afterwards is heard. Its runtime may keep the
   socket until it gives up on its own: the WHATWG `WebSocket` has no way to terminate it.

`close` is idempotent: every call gives the same promise, which resolves once every connection it
closed has ended. The options of a later call, its `drain` included, are ignored. No timer or
listener of the SDK survives it, and no socket it can terminate.

## Duplicate identity

A listener takes `duplicates: "replace" | "refuse"`:

- `"replace"` (default): a second connection of an identity replaces the first once the new
  handshake passed every check and the runtime accepted it. The first one's session ends before the
  new one opens. Its close is awaited up to `handshakeTimeoutMs`, then its socket is terminated. A
  handshake refused at any point before that leaves the first connection untouched.
- `"refuse"`: the new handshake is refused with HTTP 409.

Both, and 409, are implementation policy: no edition says what a CSMS does with a second
connection of an identity already connected. With security profile 0 and `"replace"`, any peer
that knows an identity can take its connection: use `"refuse"`, or authenticate the stations.

## Limitations

- The first attempt of a connector is never retried, even with `reconnect`. An application that
  must keep trying, as P2-201 B10.FR.09 recommends, loops itself with `retryBackOff` and `signal`.
- `close` takes a second parameter, so `listeners.map(close)` no longer type-checks:
  `Array.prototype.map` passes the index there. Write `listeners.map((listener) => close(listener))`.
