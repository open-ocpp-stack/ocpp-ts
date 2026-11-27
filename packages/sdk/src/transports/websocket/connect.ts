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
import type { SocketLimits } from "./core/bridge.js";
import type { ClientAdapter } from "./core/client.js";
import { encodeIdentity } from "./core/identity.js";
import { checkDelay, checkSocketLimits } from "./core/limits.js";
import { subprotocolOf } from "./core/subprotocol.js";

/** The limits of a station connection. All are implementation policy: OCPP gives none. */
export interface WebSocketClientLimits extends SocketLimits {
  /** Milliseconds the handshake may take before it is aborted: 10,000 by default. */
  readonly handshakeTimeoutMs?: number;
}

/** What `connectWebSocket` takes besides its station. */
export interface ConnectWebSocketOptions {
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
export type ConnectFailure = HandshakeFailure | InvalidState;

declare const connection: unique symbol;

/**
 * The handle of a station connector: its state, and its current connection
 * and session. `close` it to end them. A session read from it, then kept,
 * stays that of its connection: once that connection ended, its calls settle
 * as at any end of a connection, and are never sent again.
 */
export interface WebSocketConnection<S extends Endpoint<"station", Offers>> {
  readonly [connection]: true;
  readonly state: ConnectorState;
  /** The id of the current connection, which its events carry. */
  readonly connectionId: string;
  /** The session of the current connection. */
  readonly session: SessionOf<S>;
}

/** The URL of `identity` under `url`: the query, userinfo included, stays as is. */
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
 * While a connector of the same station and identity is not closed, the
 * connector is not started: the failure is `invalid-state`, with its state,
 * before any I/O. Other identities connect as they would.
 *
 * `signal` aborts the handshake: the failure is `aborted`, no session opens,
 * and a socket the runtime opens afterwards is closed. A signal already aborted
 * makes no I/O and holds no identity. Once connected, the signal does nothing:
 * `close(connection)` closes the connection with 1000, see {@link close}.
 *
 * @throws TypeError when `station` was not created by `createStation`, `url` is
 * not a `ws:` or `wss:` URL, or `compatibility` is malformed, as that of
 * `defineOffer`, or has a profile that does not list the version of an offer,
 * or a limit is invalid: `maxFrameBytes` not an integer from 1 to 2^31 - 1,
 * `pingIntervalMs` or `pongTimeoutMs` not a finite number from 0,
 * `handshakeTimeoutMs` not one above 0.
 */
export function connectWebSocket<const S extends Endpoint<"station", Offers>>(
  station: S,
  options: ConnectWebSocketOptions,
): Promise<Result<WebSocketConnection<S>, ConnectFailure>> {
  const endpoint = endpointInternals(station, "station");
  const { url, identity, client = globalClient(), compatibility, signal } = options;
  const limits = checkSocketLimits(options.limits, "connection");
  checkDelay(limits.handshakeTimeoutMs, "handshakeTimeoutMs", 0, true);
  const overrides = checkConnectionCompatibility(
    compatibility === undefined ? undefined : { station: compatibility },
  );
  // Before any I/O: a profile that misses the version of an offer throws here.
  const offers: readonly OfferInternals[] = endpoint.offers.map((offer) =>
    offerOfConnection(offer, overrides.station),
  );
  const protocols = offers.map(({ version }) => subprotocolOf(version));
  let segment = "";
  for (const { version } of offers) {
    const encoded = encodeIdentity(identity, version);
    if (!encoded.ok) return Promise.resolve(encoded);
    segment = encoded.value;
  }
  const target = urlOf(url, segment);
  const { handshakeTimeoutMs = 10_000, ...socketLimits } = limits;
  // Before the connector: an aborted signal holds no identity.
  if (signal?.aborted) return Promise.resolve({ ok: false, error: { kind: "aborted" } });

  const attempt = () =>
    attemptConnection(endpoint, {
      client,
      target,
      offers,
      protocols,
      identity,
      socketLimits,
      handshakeTimeoutMs,
      signal,
    });
  // The handle of the connector is that of its type.
  return connectStation(station, identity, attempt) as Promise<
    Result<WebSocketConnection<S>, ConnectFailure>
  >;
}
