// The station side of the WebSocket transport (ADR 0016): a connector, whose
// attempt is a handshake, then a session inside its connection.
import type { Result } from "../../model/index.js";
import type { OfferInternals } from "../../rpc/actions.js";
import type { CompatibilityOptions } from "../../rpc/compatibility.js";
import {
  checkConnectionCompatibility,
  endpointInternals,
  offerOfConnection,
} from "../../rpc/endpoint.js";
import type { Endpoint, Offers, SessionOf } from "../../rpc/endpoint.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { globalClient } from "./adapters/global-client.js";
import { attemptConnection } from "./attempt.js";
import { connectStation } from "./connector.js";
import type { Attempting } from "./connector.js";
import type { SocketLimits } from "./core/bridge.js";
import type { ClientAdapter } from "./core/client.js";
import { encodeIdentity } from "./core/identity.js";
import { checkDelay, checkSocketLimits } from "./core/limits.js";
import { subprotocolsOf } from "./core/subprotocol.js";
import type { OnSession } from "./open.js";
import { planSecurity } from "./security.js";
import type { WebSocketConfigurationError, WebSocketSecurity } from "./security.js";

/** The limits of a station connection. All are implementation policy: OCPP gives none. */
export interface WebSocketClientLimits extends SocketLimits {
  /** Milliseconds the handshake may take before it is aborted: 10,000 by default. */
  readonly handshakeTimeoutMs?: number;
}

/** What `connectWebSocket` takes besides its station. */
export interface ConnectWebSocketOptions<
  S extends Endpoint<"station", Offers> = Endpoint<"station", Offers>,
> {
  /** The URL of the CSMS, to which the identity is appended. */
  readonly url: string;
  readonly identity: string;
  /** The client of the runtime: `globalClient()` by default. */
  readonly client?: ClientAdapter;
  readonly limits?: WebSocketClientLimits;
  /** What replaces the compatibility of the offers on this connection. */
  readonly compatibility?: CompatibilityOptions;
  /** Aborts the handshake; once connected, it does nothing. */
  readonly signal?: AbortSignal;
  /**
   * Connects again once the connection is lost: `backoff` gives the delay, in
   * milliseconds, before each attempt (see `retryBackOff`).
   */
  readonly reconnect?: { readonly backoff: (attempt: number) => number };
  /**
   * Called with each session, that of the first connection and those of its
   * reconnections, and with what the events carry of its connection. It comes after the
   * `session-opened` and before the session reads a frame: its handlers are registered
   * here. It must not be asynchronous. What it throws, or a `TypeError` when it returns a
   * promise or another thenable, closes the connection with 1011 and the connector for
   * good, and the session reads none of the frames already received:
   * `connectWebSocket` rejects with it on the first connection, and `close(connection)`
   * on a later one.
   */
  readonly onSession?: (
    session: SessionOf<S>,
    connection: { readonly connectionId: string; readonly identity: string },
  ) => void;
  /** The security profile: 0 by default. */
  readonly security?: WebSocketSecurity;
}
/**
 * The states of a station connector: `connecting` during an attempt,
 * `connected` while its connection is open, `reconnect-wait` between the
 * attempts of a reconnection, and `closed` once `close` ended it, its first
 * attempt failed or its connection ended.
 */
export type ConnectorState = "connecting" | "connected" | "reconnect-wait" | "closed";

/** A connector of the same station and identity is not closed: its state. */
export interface InvalidState {
  readonly kind: "invalid-state";
  readonly state: ConnectorState;
}

/** Why `connectWebSocket` gave no connection. */
export type ConnectFailure = HandshakeFailure | InvalidState | WebSocketConfigurationError;

declare const connection: unique symbol;

/**
 * The handle of a station connector: its state, and its current connection
 * and session. `close` it to end them. A session read from it, then kept,
 * stays that of its connection: once that connection ended, its calls settle
 * as at any end of a connection, and are never sent again.
 *
 * Once a reconnection opens, the listeners of its `connection-opened` read
 * its new `connectionId` and `connected` state, but still the session of the
 * previous connection: read `session` from its `session-opened` on.
 */
export interface WebSocketConnection<S extends Endpoint<"station", Offers>> {
  readonly [connection]: true;
  readonly state: ConnectorState;
  /** The id of the current connection, which its events carry. */
  readonly connectionId: string;
  /** The session of the current connection. */
  readonly session: SessionOf<S>;
}

/**
 * The URL of `identity` under `url`: the query stays as is. Userinfo, kept
 * here, is refused at every profile by `planSecurity`, before any I/O.
 */
function urlOf(url: string, segment: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // A new error: that of the runtime holds the URL, its secrets with it.
    throw new TypeError("The url of a WebSocket connection is not a URL");
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new TypeError("The url of a WebSocket connection starts with ws: or wss:");
  }
  parsed.pathname = `${parsed.pathname.replace(/\/$/, "")}/${segment}`;
  return parsed.href;
}

/**
 * Connects `station` to the CSMS at `url`, as `identity`, appended to its
 * path, percent-encoded. It offers the subprotocol of each of its offers, in
 * their order, and opens a session on the version of the one the server
 * selects, which must be one of them: none, or another one, is a failure
 * (implementation policy, as no edition says what a station does then).
 *
 * The identity is checked before any I/O, for every version offered, as the
 * server may select any of them (implementation policy). Each failure is a
 * `HandshakeFailure` that carries nothing of the URL, the answer or the
 * runtime: no session opens. `client` is `globalClient()` by default.
 *
 * `security` is profile 0 by default. A configuration it refuses, also before
 * any I/O, is a `WebSocketConfigurationError` (see `planSecurity`). A provider
 * of a password or of TLS material is called once per attempt, within
 * `handshakeTimeoutMs`, before its handshake: one that fails fails that
 * attempt with a `WebSocketConfigurationError`. A TLS failure is a `tls`
 * `HandshakeFailure` when the adapter can tell it apart.
 *
 * While a connector of the same station and identity is not closed, the
 * connector is not started: the failure is `invalid-state`, with its state,
 * before any I/O. Other identities connect as they would.
 *
 * `signal` aborts the handshake: the failure is `aborted`, no session opens,
 * and a socket the runtime opens afterwards is closed. A signal already aborted
 * makes no I/O and holds no identity. Once connected, the signal does nothing:
 * `close(connection)` closes the connection with 1000, see {@link close}.
 *
 * With `reconnect`, once a connection that opened ends other than by `close`
 * (the peer closed it, the network lost it, a limit closed it), the connector
 * waits in `reconnect-wait` the delay that `backoff(attempt)` gives, told by a
 * `reconnect-scheduled` event, then makes a new attempt in `connecting`:
 * `attempt` is 1 after the loss, and one more after each failed attempt, until
 * one opens a new connection, with a new connection id, never that of the
 * connection it follows, and a new session. The handle then gives them; until then, it
 * gives the ended ones. The calls of an ended session settle as at any end of a
 * connection and are never sent again. A failed first attempt is resolved at
 * once, as without `reconnect`: J201 §5.4 reconnects "When the connection is
 * lost", and retrying a first attempt is left to the application. `close`
 * ends a reconnection for good: it cancels the wait, or aborts the attempt.
 *
 * A backoff that throws, or gives a delay that is not a finite number of at
 * least 0, is a programmer error: the connector closes, frees the identity,
 * and `close(connection)` rejects with what it threw, or a `TypeError`. So
 * does an ids port or an `onSession` that throws while a reconnection opens.
 *
 * @throws TypeError when `station` was not created by `createStation`, `url` is
 * not a `ws:` or `wss:` URL, or `compatibility` is malformed, as that of
 * `defineOffer`, or has a profile that does not list the version of an offer,
 * or a limit is invalid: `maxFrameBytes` or `maxBufferedBytes` not an
 * integer from 1 to 2^31 - 1, `pingIntervalMs` or `pongTimeoutMs` not a finite number from 0,
 * `handshakeTimeoutMs` or `writeTimeoutMs` not one above 0, or the backoff of
 * `reconnect`, or `onSession`, is not a function.
 */
export function connectWebSocket<const S extends Endpoint<"station", Offers>>(
  station: S,
  options: ConnectWebSocketOptions<S>,
): Promise<Result<WebSocketConnection<S>, ConnectFailure>> {
  const endpoint = endpointInternals(station, "station");
  const protocols = subprotocolsOf(endpoint.offers.map(({ version }) => version));
  const { url, identity, client = globalClient(), compatibility, signal, reconnect } = options;
  const limits = checkSocketLimits(options.limits, "connection");
  checkDelay(limits.handshakeTimeoutMs, "handshakeTimeoutMs", 0, true);
  const overrides = checkConnectionCompatibility(
    compatibility === undefined ? undefined : { station: compatibility },
  );
  // Before any I/O: a profile that misses the version of an offer throws here.
  const offers: readonly OfferInternals[] = endpoint.offers.map((offer) =>
    offerOfConnection(offer, overrides.station),
  );
  let segment = "";
  for (const { version } of offers) {
    const encoded = encodeIdentity(identity, version);
    if (!encoded.ok) return Promise.resolve(encoded);
    segment = encoded.value;
  }
  const target = urlOf(url, segment);
  const { handshakeTimeoutMs = 10_000, ...given } = limits;
  // Read when a connection opens: `setPingInterval` changes it for the next ones.
  const socketLimits: { -readonly [K in keyof SocketLimits]: SocketLimits[K] } = given;
  if (reconnect !== undefined && typeof reconnect.backoff !== "function") {
    throw new TypeError("The backoff of a reconnection is a function of the attempt");
  }
  const { onSession } = options;
  if (onSession !== undefined && typeof onSession !== "function") {
    throw new TypeError("The onSession of a connection must be a function");
  }
  const versions = offers.map(({ version }) => version);
  const plan = planSecurity(options.security, { url, identity, versions, client });
  if (!plan.ok) return Promise.resolve(plan);
  const security = plan.value;
  // Before the connector: an aborted signal holds no identity.
  if (signal?.aborted) return Promise.resolve({ ok: false, error: { kind: "aborted" } });

  const attempt: Attempting = (attemptSignal, past, opening) =>
    attemptConnection(endpoint, {
      client,
      target,
      offers,
      protocols,
      identity,
      socketLimits,
      handshakeTimeoutMs,
      security,
      signal: attemptSignal,
      past,
      opening,
      // Each session is one of the offers of the station.
      onSession: onSession as OnSession | undefined,
    });
  // The handle of the connector is that of its type.
  return connectStation(station, identity, attempt, {
    signal,
    scheduler: endpoint.scheduler,
    pingInterval: (ms) => void (socketLimits.pingIntervalMs = ms),
    ...(reconnect !== undefined && {
      reconnect: {
        backoff: reconnect.backoff,
        events: endpoint.events,
      },
    }),
  }) as Promise<Result<WebSocketConnection<S>, ConnectFailure>>;
}
