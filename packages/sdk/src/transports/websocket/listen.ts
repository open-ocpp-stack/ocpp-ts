// The CSMS side of the WebSocket transport (ADR 0016): what is done with each
// request to upgrade, before and after its session opens.
import type { OfferInternals } from "../../rpc/actions.js";
import type { CompatibilityOptions } from "../../rpc/compatibility.js";
import {
  checkConnectionCompatibility,
  endpointInternals,
  offerOfConnection,
} from "../../rpc/endpoint.js";
import type { Endpoint, Offers } from "../../rpc/endpoint.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import type { Scheduler } from "../../rpc/ports.js";
import { closable } from "./close.js";
import { DEFAULT_MAX_FRAME_BYTES } from "./core/bridge.js";
import type { SocketLimits } from "./core/bridge.js";
import { decodeIdentity } from "./core/identity.js";
import { checkCount, checkDelay, checkSocketLimits } from "./core/limits.js";
import type { ServerAdapter, UpgradeRequest } from "./core/server.js";
import type { AcceptedSocket, SocketListener } from "./core/socket.js";
import { selectSubprotocol } from "./core/subprotocol.js";
import { openConnection } from "./open.js";
import type { OpenConnection } from "./open.js";

/**
 * The limits of a listener, besides those of each connection. All are
 * implementation policy: OCPP gives none (J16, J201, J21).
 */
export interface WebSocketListenerLimits extends SocketLimits {
  /**
   * Milliseconds a handshake may take before it is aborted: 10,000 by default.
   * Once a handshake that replaces a connection is accepted, as long again for
   * that connection to close, beyond which it is terminated.
   */
  readonly handshakeTimeoutMs?: number;
  /**
   * The most handshakes in progress at once, sockets accepted with no
   * subprotocol and not closed yet included: 64 by default. Beyond, 503.
   */
  readonly maxPendingHandshakes?: number;
  /**
   * The most connections open at once, the handshakes in progress included:
   * no cap by default. Beyond, 503.
   */
  readonly maxConnections?: number;
}

/** What `listenWebSocket` takes besides its CSMS. */
export interface ListenWebSocketOptions {
  /** The server adapter of the runtime, whose upgrades the listener answers. */
  readonly server: ServerAdapter;
  readonly limits?: WebSocketListenerLimits;
  /** What replaces the compatibility of the offers on every connection. */
  readonly compatibility?: CompatibilityOptions;
  /** What becomes of a second connection of an identity. Default: `"replace"`. */
  readonly duplicates?: "replace" | "refuse";
}

declare const listener: unique symbol;

/** A CSMS listening for stations: `close` it to stop. */
export interface WebSocketListener {
  readonly [listener]: true;
}

/** One handshake in progress, which has an identity. */
interface Handshake {
  readonly request: UpgradeRequest;
  readonly identity: string;
  /** Once it gave a connection, or failed. */
  done: boolean;
  /** Cancels its timer: the timeout, then, once accepted, the close bound. */
  cancel: () => void;
  /** Its socket, once accepted, while it waits for the claims it replaces to end. */
  socket?: AcceptedSocket;
}

/**
 * What an identity has: a handshake in progress, then the connection it gave.
 * `previous` is the claim it found, which it replaces once its socket is
 * accepted, and which takes the identity back when it fails before.
 */
interface Claim {
  /** Ends it, to make way for a new connection of the identity. */
  replace(): void;
  /** Calls `next` once it has ended. */
  whenEnded(next: () => void): void;
  /**
   * Drops its connection without a closing handshake, once `replace` did not
   * end it in time: false when its socket cannot terminate.
   */
  terminate(): boolean;
  /** Once its handshake failed, or its connection ended. */
  readonly ended: boolean;
  previous: Claim | undefined;
}

/** The claims before `claim` that have not ended, the latest first. */
function predecessors(claim: Claim): Claim[] {
  const found: Claim[] = [];
  for (let next = claim.previous; next !== undefined; next = next.previous) {
    if (!next.ended) found.push(next);
  }
  return found;
}

/** Replaces each of `claims`, then calls `next` once all have ended. */
function replaceAll(claims: readonly Claim[], next: () => void): void {
  let left = claims.length;
  if (left === 0) return next();
  for (const claim of claims) claim.replace();
  for (const claim of claims) claim.whenEnded(() => (left -= 1) === 0 && next());
}

/**
 * The close bound of a replacement (#27 generalises the close timeouts): after
 * `ms`, terminates each of `claims` that has not ended, whose end then calls
 * the `next` that `replaceAll` was given. Calls `next` itself when one cannot
 * terminate: the new session then overlaps the end of the old one. Returns
 * what cancels it.
 */
function boundClose(
  scheduler: Scheduler,
  ms: number,
  claims: readonly Claim[],
  next: () => void,
): () => void {
  return scheduler.schedule(ms, () => {
    let stuck = false;
    for (const claim of claims) if (!claim.ended && !claim.terminate()) stuck = true;
    if (stuck) next();
  });
}

/**
 * `socket`, watched until something listens to it: `ended` is called when it
 * closes or errs before. What it tells meanwhile is kept for that listener.
 */
function watched(socket: AcceptedSocket, ended: () => void): AcceptedSocket {
  let target: SocketListener | undefined;
  const kept: ((to: SocketListener) => void)[] = [];
  const tell = (event: (to: SocketListener) => void): void => {
    if (target === undefined) kept.push(event);
    else event(target);
  };
  socket.listen({
    text: (data) => tell((to) => to.text(data)),
    binary: () => tell((to) => to.binary()),
    oversized: () => tell((to) => to.oversized()),
    pong: () => tell((to) => to.pong()),
    error() {
      if (target === undefined) ended();
      tell((to) => to.error());
    },
    close(code, clean) {
      if (target === undefined) ended();
      tell((to) => to.close(code, clean));
    },
  });
  const sendWithCompletion = socket.sendWithCompletion?.bind(socket);
  const ping = socket.ping?.bind(socket);
  const terminate = socket.terminate?.bind(socket);
  const relay: AcceptedSocket = {
    get readyState() {
      return socket.readyState;
    },
    connection: socket.connection,
    send: (text) => socket.send(text),
    ...(sendWithCompletion !== undefined && { sendWithCompletion }),
    close: (code, reason) => socket.close(code, reason),
    ...(ping !== undefined && { ping }),
    ...(terminate !== undefined && { terminate }),
    listen(next) {
      target = next;
      for (const event of kept.splice(0)) event(next);
    },
  };
  // Only when the runtime tells it, as the socket it relays.
  if ("bufferedAmount" in socket) {
    Object.defineProperty(relay, "bufferedAmount", {
      get: () => socket.bufferedAmount,
      enumerable: true,
    });
  }
  return relay;
}

// HTTP statuses: 404 for an identity is a SHOULD (J16 §3.2, J201 §3.2, J21
// §3.3); 409 and 503 are implementation policy. So is 1002, the close code
// after a handshake with no subprotocol, which OCPP does not name.
const statuses = { identity: 404, duplicate: 409, limit: 503 };
const NO_SUBPROTOCOL = 1002;

/**
 * Listens for stations on `server`, for `csms`. Each request to upgrade is
 * checked in this order: the limits, then the subprotocol, chosen by the order
 * of the station among those that the CSMS offers, then the identity of the
 * last path segment, valid for the version of that subprotocol. Then a second
 * connection of an identity replaces the first (`duplicates: "replace"`, by
 * default, once the runtime accepted the new handshake: its session ends
 * before the new one opens) or is refused with 409 (`"refuse"`); OCPP says
 * nothing of it, so both are implementation policy. A handshake refused at
 * any point before its socket is accepted leaves the first untouched.
 *
 * Each refusal is told as `handshake-rejected` to the endpoint, with the
 * identity only when it was valid. With no acceptable subprotocol, the
 * handshake completes with none, then the connection closes at once (J16
 * §3.2, J201 §3.2, J21 §3.3): no version was negotiated, so no identity is
 * told. An accepted connection is told as `connection-opened` before its
 * `session-opened`, and `connection-closed` after its `session-ended`.
 *
 * `close(listener)` stops it: see {@link close}.
 *
 * @throws TypeError when `csms` was not created by `createCsms`, `duplicates`
 * is neither `"replace"` nor `"refuse"`, or `compatibility` is malformed, as
 * that of `defineOffer`, or has a profile that does not list the version of an
 * offer of the CSMS, or a limit is invalid: `maxFrameBytes` not an integer from
 * 1 to 2^31 - 1, `maxPendingHandshakes` or `maxConnections` (but Infinity) not
 * one from 0, `pingIntervalMs` or `pongTimeoutMs` not a finite number from 0,
 * `handshakeTimeoutMs` not one above 0.
 */
export function listenWebSocket(
  csms: Endpoint<"csms", Offers>,
  options: ListenWebSocketOptions,
): WebSocketListener {
  const endpoint = endpointInternals(csms, "csms");
  const { server, compatibility, duplicates = "replace" } = options;
  if (duplicates !== "replace" && duplicates !== "refuse") {
    throw new TypeError('The duplicates of a listener are "replace" or "refuse"');
  }
  const limits = checkSocketLimits(options.limits, "listener");
  checkCount(limits.maxPendingHandshakes, "maxPendingHandshakes");
  // No cap is the default: Infinity says so too.
  if (limits.maxConnections !== Number.POSITIVE_INFINITY) {
    checkCount(limits.maxConnections, "maxConnections");
  }
  checkDelay(limits.handshakeTimeoutMs, "handshakeTimeoutMs", 0, true);
  const overrides = checkConnectionCompatibility(
    compatibility === undefined ? undefined : { csms: compatibility },
  );
  // Before listening: a profile that misses the version of an offer throws here.
  const offers: readonly OfferInternals[] = endpoint.offers.map((offer) =>
    offerOfConnection(offer, overrides.csms),
  );
  const bounds = {
    handshakeTimeoutMs: 10_000,
    maxPendingHandshakes: 64,
    maxConnections: Number.POSITIVE_INFINITY,
    ...limits,
  };
  const { events, scheduler } = endpoint;
  /** The handshakes in progress and the sockets accepted with no subprotocol, open yet: what drops each. */
  const pending = new Map<object, () => void>();
  const live = new Set<OpenConnection>();
  const claims = new Map<string, Claim>();
  let closing = false;

  const reject = (failure: HandshakeFailure, identity?: string): void =>
    events.report({
      type: "handshake-rejected",
      failure,
      ...(identity !== undefined && { identity }),
    });
  const unclaim = (identity: string, claim: Claim): void => {
    if (claims.get(identity) === claim) claims.delete(identity);
  };
  const settle = (handshake: Handshake): boolean => {
    if (handshake.done) return false;
    handshake.done = true;
    handshake.cancel();
    pending.delete(handshake);
    return true;
  };
  const fail = (handshake: Handshake, claim: Claim, failure: HandshakeFailure): void => {
    if (!settle(handshake)) return;
    const { identity } = handshake;
    // A refused handshake replaced nothing: the claim it found takes the identity back.
    if (claims.get(identity) === claim) {
      const found = predecessors(claim)[0];
      if (found === undefined) claims.delete(identity);
      else claims.set(identity, found);
    }
    if (handshake.socket === undefined) handshake.request.abort();
    else dismiss(handshake.socket, 1000);
    reject(failure, identity);
  };

  // A socket accepted for a handshake that failed: closed with `code` unless
  // already closing, it stays pending until it has closed, under the
  // handshake timeout, beyond which, or at the close of the listener, it is
  // terminated.
  const dismiss = (socket: AcceptedSocket, code?: number): void => {
    const entry = {};
    const forget = (): void => {
      cancel();
      pending.delete(entry);
    };
    const drop = (): void => {
      forget();
      socket.terminate?.();
    };
    const cancel = scheduler.schedule(bounds.handshakeTimeoutMs, drop);
    pending.set(entry, drop);
    const ignore = (): void => {};
    socket.listen({
      text: ignore,
      binary: ignore,
      oversized: ignore,
      error: ignore,
      pong: ignore,
      close: forget,
    });
    if (code !== undefined) socket.close(code);
    if (closing && pending.has(entry)) drop();
  };

  const refuseBeyond = (request: UpgradeRequest, bound: "handshakes" | "connections"): void => {
    events.report({ type: "limit", bound });
    reject({ kind: "limit", bound });
    request.refuse(statuses.limit);
  };

  // With no subprotocol, the handshake completes, then the socket closes at
  // once. It stays pending until it has closed, under the handshake timeout,
  // beyond which, or at the close of the listener, it is terminated.
  const unnegotiated = (request: UpgradeRequest): void => {
    const entry = {};
    let socket: AcceptedSocket | undefined;
    const forget = (): void => {
      cancel();
      pending.delete(entry);
    };
    const drop = (): void => {
      forget();
      if (socket === undefined) request.abort();
      else if (socket.terminate) socket.terminate();
      else socket.close(NO_SUBPROTOCOL);
    };
    const cancel = scheduler.schedule(bounds.handshakeTimeoutMs, drop);
    pending.set(entry, drop);
    request.accept(undefined, (accepted) => {
      if (accepted === undefined) return forget();
      socket = accepted;
      if (!pending.has(entry)) return drop();
      const ignore = (): void => {};
      accepted.listen({
        text: ignore,
        binary: ignore,
        oversized: ignore,
        error: ignore,
        pong: ignore,
        close: forget,
      });
      accepted.close(NO_SUBPROTOCOL);
    });
  };

  const upgrade = (request: UpgradeRequest): void => {
    if (closing) return request.abort();
    if (pending.size >= bounds.maxPendingHandshakes) return refuseBeyond(request, "handshakes");
    if (pending.size + live.size >= bounds.maxConnections) {
      return refuseBeyond(request, "connections");
    }
    const selected = selectSubprotocol(request.protocols, offers);
    if (!selected.ok) {
      reject(selected.error);
      return unnegotiated(request);
    }
    const { subprotocol, offer } = selected.value;
    const decoded = decodeIdentity(request.connection.path, offer.version);
    if (!decoded.ok) {
      reject(decoded.error);
      return request.refuse(statuses.identity);
    }
    const identity = decoded.value;
    const previous = claims.get(identity);
    if (previous !== undefined && duplicates === "refuse") {
      reject({ kind: "duplicate-identity" }, identity);
      return request.refuse(statuses.duplicate);
    }
    const handshake: Handshake = {
      request,
      identity,
      done: false,
      cancel: scheduler.schedule(bounds.handshakeTimeoutMs, () =>
        fail(handshake, claim, { kind: "timeout" }),
      ),
    };
    let connection: OpenConnection | undefined;
    let closed = false;
    const claim: Claim = {
      replace: () =>
        connection === undefined ? fail(handshake, claim, { kind: "aborted" }) : connection.close(),
      whenEnded: (next) => (connection === undefined ? next() : void connection.ended.then(next)),
      terminate() {
        const terminate = handshake.socket?.terminate;
        if (terminate === undefined) return false;
        terminate.call(handshake.socket);
        return true;
      },
      get ended() {
        return connection === undefined ? handshake.done : closed;
      },
      previous,
    };
    pending.set(handshake, () => claim.replace());
    claims.set(identity, claim);
    // #26: `authorize` runs here, after every check above and before anything
    // replaces `previous`: a handshake it refuses never touches that claim.
    request.accept(subprotocol, (socket) => {
      if (handshake.done || socket === undefined) {
        if (socket !== undefined) dismiss(socket, 1000);
        return fail(handshake, claim, { kind: "network" });
      }
      // Accepted: nothing may refuse it any more, so its timeout is disarmed
      // before the claims it found end, which they do before its session
      // opens. It stays pending while they end, watched: when it ends first,
      // its slot is released and no session opens. Those that have not ended
      // after `handshakeTimeoutMs` are terminated, and closing the listener
      // drops it.
      handshake.cancel();
      const kept = watched(socket, () => fail(handshake, claim, { kind: "network" }));
      // The relay: once it fails, `dismiss` still hears a close it kept.
      handshake.socket = kept;
      const found = predecessors(claim);
      const open = (): void => {
        if (!settle(handshake)) return;
        claim.previous = undefined;
        let opened: OpenConnection;
        try {
          opened = openConnection(endpoint, {
            role: "csms",
            offer,
            socket: kept,
            identity,
            limits,
          });
        } catch {
          // The ids of the endpoint failed: it closed the socket with 1011.
          // Nothing reaches the runtime's upgrade listener.
          unclaim(identity, claim);
          dismiss(kept);
          return reject({ kind: "aborted" }, identity);
        }
        connection = opened;
        live.add(opened);
        void opened.ended.then(() => {
          closed = true;
          live.delete(opened);
          unclaim(identity, claim);
        });
      };
      // Before `replaceAll`, which may end them all at once: `settle` cancels it.
      if (found.length > 0) {
        handshake.cancel = boundClose(scheduler, bounds.handshakeTimeoutMs, found, open);
      }
      replaceAll(found, open);
    });
  };

  const stop = server.listen(upgrade, {
    maxFrameBytes: limits.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES,
  });
  return closable(Object.freeze({}) as WebSocketListener, async () => {
    closing = true;
    stop();
    for (const drop of Array.from(pending.values())) drop();
    const ended = Array.from(live, (connection) => {
      connection.close();
      return connection.ended;
    });
    await Promise.all(ended);
  });
}
