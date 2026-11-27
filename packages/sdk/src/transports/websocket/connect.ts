// The station side of the WebSocket transport (ADR 0016): one handshake, then
// a session inside its connection. Minimal (#25): reconnection and the states
// of a connector are #27's, which replaces the closure of `connectWebSocket`
// and the registry of `close.ts`.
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
import { closable } from "./close.js";
import { DEFAULT_MAX_FRAME_BYTES } from "./core/bridge.js";
import type { SocketLimits } from "./core/bridge.js";
import type { ClientAdapter, ClientOpenOptions, ClientOutcome } from "./core/client.js";
import { encodeIdentity } from "./core/identity.js";
import { checkDelay, checkSocketLimits } from "./core/limits.js";
import { checkSelected, subprotocolOf } from "./core/subprotocol.js";
import { openConnection } from "./open.js";
import type { OpenConnection } from "./open.js";
import { openOptions, planSecurity } from "./security.js";
import type { WebSocketConfigurationError, WebSocketSecurity } from "./security.js";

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
  /** The security profile: 0 by default. */
  readonly security?: WebSocketSecurity;
}

declare const connection: unique symbol;

/** A station connection and its session: `close` it to end both. */
export interface WebSocketConnection<S extends Endpoint<"station", Offers>> {
  readonly [connection]: true;
  /** The id of the connection, which its events carry. */
  readonly connectionId: string;
  readonly session: SessionOf<S>;
}

// Implementation policy, as in `listen.ts`: OCPP names no close code.
const NO_SUBPROTOCOL = 1002;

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
 * of a password or of TLS material is called once, within
 * `handshakeTimeoutMs`, before the handshake. A TLS failure is a `tls`
 * `HandshakeFailure` when the adapter can tell it apart.
 *
 * `close(connection)` closes the connection with 1000: see {@link close}.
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
): Promise<Result<WebSocketConnection<S>, HandshakeFailure | WebSocketConfigurationError>> {
  const endpoint = endpointInternals(station, "station");
  const { url, identity, client = globalClient(), compatibility } = options;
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
  const versions = offers.map(({ version }) => version);
  const plan = planSecurity(options.security, { url, identity, versions, client });
  if (!plan.ok) return Promise.resolve(plan);
  const security = plan.value;

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error: HandshakeFailure): void => resolve({ ok: false, error });
    const done = (outcome: ClientOutcome): void => {
      if (settled) {
        if (outcome.kind === "open") outcome.socket.close(1000);
        return;
      }
      settled = true;
      cancel();
      switch (outcome.kind) {
        case "http-status":
          return fail({ kind: "http-status", status: outcome.status });
        case "network":
          return fail({ kind: "network" });
        case "tls":
          return fail({ kind: "tls", reason: outcome.reason });
        case "upgraded": {
          const checked = checkSelected(outcome.selected, offers);
          return fail(checked.ok ? { kind: "network" } : checked.error);
        }
        case "open": {
          const { socket } = outcome;
          const checked = checkSelected(socket.protocol, offers);
          if (!checked.ok) {
            socket.close(NO_SUBPROTOCOL);
            return fail(checked.error);
          }
          const offer = checked.value;
          let opened: OpenConnection;
          try {
            opened = openConnection(endpoint, {
              role: "station",
              offer,
              socket,
              identity,
              limits: socketLimits,
            });
          } catch (error) {
            // The ids of the endpoint failed: it closed the socket.
            return reject(error);
          }
          const value = Object.freeze({
            connectionId: opened.connectionId,
            session: opened.session,
          }) as unknown as WebSocketConnection<S>;
          closable(value, async () => {
            opened.close();
            await opened.ended;
          });
          return resolve({ ok: true, value });
        }
      }
    };
    // Set once `client.open` returns; when it throws, the timer is cancelled.
    let abort: (() => void) | undefined;
    const cancel = endpoint.scheduler.schedule(handshakeTimeoutMs, () => {
      if (settled) return;
      settled = true;
      abort?.();
      fail({ kind: "timeout" });
    });
    const open = (options?: ClientOpenOptions): void => {
      try {
        abort = client.open(
          target,
          protocols,
          { maxFrameBytes: socketLimits.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES },
          done,
          options,
        );
      } catch {
        // A client adapter that throws opened nothing: what it says is not kept.
        if (settled) return;
        settled = true;
        cancel();
        fail({ kind: "network" });
      }
    };
    if (security === undefined) return open();
    void openOptions(security).then((options) => {
      if (settled) return;
      if (options.ok) return open(options.value);
      settled = true;
      cancel();
      resolve(options);
    });
  });
}
