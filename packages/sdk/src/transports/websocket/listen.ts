// The CSMS side of the WebSocket transport (ADR 0016): what is done with each
// request to upgrade, before and after its session opens.
import type { OfferInternals } from "../../rpc/actions.js";
import type { CompatibilityOptions } from "../../rpc/compatibility.js";
import {
  checkConnectionCompatibility,
  endpointInternals,
  offerOfConnection,
} from "../../rpc/endpoint.js";
import type { Endpoint, Offers, SessionOf } from "../../rpc/endpoint.js";
import { observe } from "../../rpc/events.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { identityKey } from "../../rpc/identity-key.js";
import { authRefused, checkListenerSecurity, checkSecurity, checkTransport } from "./authorize.js";
import type { WebSocketListenerSecurity } from "./authorize.js";
import { closable, shutdown } from "./close.js";
import {
  boundClose,
  DEFAULT_MAX_BUFFERED_BYTES,
  DEFAULT_MAX_FRAME_BYTES,
  utf8Length,
} from "./core/bridge.js";
import type { SocketLimits } from "./core/bridge.js";
import { decodeIdentity } from "./core/identity.js";
import { checkCount, checkDelay, checkLength, checkSocketLimits } from "./core/limits.js";
import type { ServerAdapter, UpgradeRequest } from "./core/server.js";
import { relay } from "./core/socket.js";
import type { AcceptedSocket, SocketListener } from "./core/socket.js";
import { selectSubprotocol, subprotocolsOf } from "./core/subprotocol.js";
import { openConnection } from "./open.js";
import type { OpenConnection } from "./open.js";
import { stateMachine, transitions } from "./states.js";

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
  /**
   * The most events a connection that replaces another keeps while it waits
   * for that one to end, each frame, pong, error or close counted once: 64 by
   * default. Beyond, its handshake fails as a `kept` limit and it is
   * terminated.
   */
  readonly maxKeptFrames?: number;
  /**
   * The most bytes of text, in UTF-8, such a connection keeps meanwhile:
   * 1,048,576 (1 MiB) by default. Beyond, as beyond `maxKeptFrames`.
   */
  readonly maxKeptBytes?: number;
  /**
   * The most UTF-16 code units (`length`) of a 1.6 identity, counted once
   * percent-decoded: no maximum by default, as OCPP 1.6 gives none; Infinity
   * says so too. Otherwise an integer from 1 to 2^31 - 1. Beyond, 404, told as
   * `identity` / `too-long` without the identity. A 2.0.1 or 2.1 identity keeps
   * its 48 characters (J201 §3.1.1, J21 §3.1.1), whatever this maximum.
   */
  readonly maxIdentityLength?: number;
}

/** A connection that a listener accepted, with its session: read-only. */
export interface AcceptedWebSocketConnection<C extends Endpoint<"csms", Offers>> {
  /** The id of the connection, which its events carry. */
  readonly connectionId: string;
  /** The identity of the station, from the last segment of its path. */
  readonly identity: string;
  readonly session: SessionOf<C>;
}

/** What `listenWebSocket` takes besides its CSMS: its security profile too. */
export type ListenWebSocketOptions<C extends Endpoint<"csms", Offers> = Endpoint<"csms", Offers>> =
  ListenerOptions<C> & WebSocketListenerSecurity;

/** What `listenWebSocket` takes besides its CSMS and its security profile. */
interface ListenerOptions<C extends Endpoint<"csms", Offers>> {
  /** The server adapter of the runtime, whose upgrades the listener answers. */
  readonly server: ServerAdapter;
  readonly limits?: WebSocketListenerLimits;
  /** What replaces the compatibility of the offers on every connection. */
  readonly compatibility?: CompatibilityOptions;
  /** What becomes of a second connection of an identity. Default: `"replace"`. */
  readonly duplicates?: "replace" | "refuse";
  /**
   * Whether the case of an identity tells two stations apart, for its
   * duplicates, its message-id history and its orphaned handlers. A 2.x
   * identity is always case-insensitive (P2-201 §2.1.4, P2-21 §2.1.4); any
   * other version, which gives no case rule, follows this option. Default:
   * `"insensitive"`. `"sensitive"` keeps the case of a 1.6 identity, so 1.6
   * `CP1` and `cp1` are two stations, while 1.6 `cp1` and 2.x `CP1` are one.
   */
  readonly identityCase?: "insensitive" | "sensitive";
  /**
   * Whether the listener accepts the `permessage-deflate` a station offers
   * (RFC 7692), which 2.0.1 and 2.1 require of a CSMS (J201 §3.3, J21 §3.4),
   * with no context takeover, each message bounded by `maxFrameBytes` once
   * inflated. Default: true, for 1.6 too. False negotiates none.
   */
  readonly compression?: boolean;
  /**
   * Called once for each connection accepted, after its `session-opened`: the
   * CSMS may call the station from there, before it sends anything. What it
   * returns is ignored, and so is what it throws or rejects with: the
   * connection, the others and the listener go on.
   */
  readonly onConnection?: (connection: AcceptedWebSocketConnection<C>) => void;
}

declare const listener: unique symbol;

/**
 * The states of a listener: `listening` until `close`, `closing` while its
 * connections end, then `closed`.
 */
export type ListenerState = "listening" | "closing" | "closed";

/** What each state of a listener moves to. */
export const listenerTransitions = transitions<ListenerState>({
  listening: ["closing"],
  closing: ["closed"],
  closed: [],
});

/** A CSMS listening for stations: `close` it to stop. */
export interface WebSocketListener {
  readonly [listener]: true;
  readonly state: ListenerState;
}

/** One handshake in progress, which has an identity. */
interface Handshake {
  readonly request: UpgradeRequest;
  readonly identity: string;
  /** Its {@link identityKey}, which its claim is under. */
  readonly key: string;
  /** Once it gave a connection, or failed. */
  done: boolean;
  /** Cancels its timer: the timeout, then, once accepted, the close bound. */
  cancel: () => void;
  /** Its socket, once accepted, while it waits for the claims it replaces to end. */
  socket?: AcceptedSocket;
  /** Its claim on the identity, once authorized. */
  claim?: Claim;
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
 * Terminates each of `claims` that has not ended, every one tried, whose end
 * then calls the `next` that `replaceAll` was given.
 *
 * @returns Whether all of them could terminate.
 */
function terminateAll(claims: readonly Claim[]): boolean {
  let all = true;
  for (const claim of claims) if (!claim.ended && !claim.terminate()) all = false;
  return all;
}

const ignore = (): void => {};

/** A listener that only hears the close of its socket. */
function ignoring(close: () => void): SocketListener {
  return { text: ignore, binary: ignore, oversized: ignore, error: ignore, pong: ignore, close };
}

/** What a watched socket may keep before something listens to it. */
interface KeptBounds {
  readonly frames: number;
  readonly bytes: number;
}

/**
 * `socket`, watched until something listens to it: `ended` is called when it
 * closes or errs before. What it tells meanwhile is kept for that listener,
 * within `bounds`: the event that would cross one is not, `beyond` is called
 * once, and nothing is kept or told before a listener after it. Watching
 * starts at `watch`, which may call `ended` or `beyond` before it returns:
 * the socket may tell what it kept within its `listen`.
 */
function watched(
  socket: AcceptedSocket,
  bounds: KeptBounds,
  ended: () => void,
  beyond: () => void,
): { readonly kept: AcceptedSocket; readonly watch: () => void } {
  const { tell, listen, listening } = relay();
  let frames = 0;
  let bytes = 0;
  let over = false;
  // Whether an event of `size` bytes is kept, when nothing listens yet.
  const keeps = (size = 0): boolean => {
    if (listening()) return true;
    if (over) return false;
    if (frames >= bounds.frames || size > bounds.bytes - bytes) {
      over = true;
      beyond();
      return false;
    }
    frames += 1;
    bytes += size;
    return true;
  };
  const watch = (): void =>
    socket.listen({
      text(data) {
        if (keeps(listening() ? 0 : utf8Length(data, bounds.bytes - bytes))) {
          tell((to) => to.text(data));
        }
      },
      binary: () => keeps() && tell((to) => to.binary()),
      oversized: () => keeps() && tell((to) => to.oversized()),
      pong: () => keeps() && tell((to) => to.pong()),
      error() {
        if (!keeps()) return;
        if (!listening()) ended();
        tell((to) => to.error());
      },
      close(code, clean) {
        if (!keeps()) return;
        if (!listening()) ended();
        tell((to) => to.close(code, clean));
      },
    });
  const sendWithCompletion = socket.sendWithCompletion?.bind(socket);
  const ping = socket.ping?.bind(socket);
  const terminate = socket.terminate?.bind(socket);
  // Accepted, so its handshake, and what it negotiated, is over.
  const { extensions } = socket;
  const kept: AcceptedSocket = {
    get readyState() {
      return socket.readyState;
    },
    connection: socket.connection,
    ...(extensions !== undefined && { extensions }),
    send: (text) => socket.send(text),
    ...(sendWithCompletion !== undefined && { sendWithCompletion }),
    close: (code, reason) => socket.close(code, reason),
    ...(ping !== undefined && { ping }),
    ...(terminate !== undefined && { terminate }),
    listen,
  };
  // Relayed live, so `maxBufferedBytes` bounds the connection. A socket that
  // tells none reads as undefined, which keeps its writes unbounded.
  Object.defineProperty(kept, "bufferedAmount", {
    get: () => socket.bufferedAmount,
    enumerable: true,
  });
  return { kept, watch };
}

// HTTP statuses: 404 for an identity is a SHOULD (J16 §3.2, J201 §3.2, J21
// §3.3); 409 and 503 are implementation policy, as is 401 (`authorize.ts`). So is 1002, the close code
// after a handshake with no subprotocol, which OCPP does not name.
const statuses = { identity: 404, duplicate: 409, limit: 503 };
const NO_SUBPROTOCOL = 1002;
const GOING_AWAY = 1001;

/**
 * Listens for stations on `server`, for `csms`. Each request to upgrade is
 * checked in this order: the limits, then the transport security of its
 * profile (see `checkTransport`), then the subprotocol, chosen by the order
 * of the station among those that the CSMS offers, then the identity of the
 * last path segment, valid for the version of that subprotocol, then the
 * Basic header of profiles 1 and 2 and `authorize`, each refused with 401,
 * or with 404 when `authorize` refuses with `reason: "unknown-identity"`
 * (see `checkSecurity`), then, at profile 3, the serial number that
 * `authorize` accepted with against the CN of the client certificate, whose
 * mismatch is dropped with no HTTP answer. The transport security comes first: a non-TLS
 * connection from profile 2, or one without a verified client certificate
 * at profile 3, is dropped with no HTTP answer and told with no identity. Only then
 * does a second connection of an identity replace the first (`duplicates: "replace"`, by
 * default, once the runtime accepted the new handshake: its session ends
 * before the new one opens) or is refused with 409 (`"refuse"`); OCPP says
 * nothing of it, so both are implementation policy. A handshake refused at
 * any point before its socket is accepted leaves the first untouched, and a
 * peer refused by `authorize` cannot learn which identities are connected.
 *
 * Each refusal is told as `handshake-rejected` to the endpoint, with the
 * identity only when it was valid. With no acceptable subprotocol, the
 * handshake completes with none, then the connection closes at once (J16
 * §3.2, J201 §3.2, J21 §3.3): no version was negotiated, so no identity is
 * told. An accepted connection is told as `connection-opened` before its
 * `session-opened`, and `connection-closed` after its `session-ended`.
 * `onConnection` is given each one after its `session-opened`.
 *
 * `close(listener)` stops it: see {@link close}.
 *
 * @throws TypeError when `csms` was not created by `createCsms`, or offers
 * OCPP 1.2 or 1.5, which have no subprotocol, `duplicates`
 * is neither `"replace"` nor `"refuse"`, `identityCase` is neither
 * `"insensitive"` nor `"sensitive"`, `compression` is not a boolean,
 * `onConnection` is not a function, `security` is not a profile from 0 to 3
 * or comes without `authorize` from profile 1, or
 * `compatibility` is malformed, as
 * that of `defineOffer`, or has a profile that does not list the version of an
 * offer of the CSMS, or a limit is invalid: `maxFrameBytes` or
 * `maxBufferedBytes` not an integer from 1 to 2^31 - 1, `maxPendingHandshakes`, `maxKeptFrames`, `maxKeptBytes` or
 * `maxConnections` (but Infinity) not one from 0, `maxIdentityLength` (but
 * Infinity) not one from 1, `pingIntervalMs` or `pongTimeoutMs` not a finite
 * number from 0, `handshakeTimeoutMs` or `writeTimeoutMs` not one above 0.
 */
export function listenWebSocket<const C extends Endpoint<"csms", Offers>>(
  csms: C,
  options: ListenWebSocketOptions<C>,
): WebSocketListener {
  const endpoint = endpointInternals(csms, "csms");
  // OCPP 1.2 and 1.5 have no token: a programmer error, before listening.
  subprotocolsOf(endpoint.offers.map(({ version }) => version));
  const { server, compatibility, duplicates = "replace", compression = true } = options;
  const { onConnection, identityCase = "insensitive" } = options;
  if (duplicates !== "replace" && duplicates !== "refuse") {
    throw new TypeError('The duplicates of a listener are "replace" or "refuse"');
  }
  if (identityCase !== "insensitive" && identityCase !== "sensitive") {
    throw new TypeError('The identityCase of a listener is "insensitive" or "sensitive"');
  }
  if (typeof compression !== "boolean") {
    throw new TypeError("The compression of a listener is true or false");
  }
  if (onConnection !== undefined && typeof onConnection !== "function") {
    throw new TypeError("The onConnection of a listener must be a function");
  }
  const limits = checkSocketLimits(options.limits, "listener");
  checkCount(limits.maxPendingHandshakes, "maxPendingHandshakes");
  checkCount(limits.maxKeptFrames, "maxKeptFrames");
  checkCount(limits.maxKeptBytes, "maxKeptBytes");
  // No cap is the default: Infinity says so too.
  if (limits.maxConnections !== Number.POSITIVE_INFINITY) {
    checkCount(limits.maxConnections, "maxConnections");
  }
  checkDelay(limits.handshakeTimeoutMs, "handshakeTimeoutMs", 0, true);
  checkLength(limits.maxIdentityLength, "maxIdentityLength");
  const security = checkListenerSecurity(options);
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
    maxKeptFrames: 64,
    maxKeptBytes: 1_048_576,
    maxIdentityLength: Number.POSITIVE_INFINITY,
    // `checkSocketLimits` left out those given as undefined: the defaults stay.
    ...limits,
  };
  const keptBounds = { frames: bounds.maxKeptFrames, bytes: bounds.maxKeptBytes };
  const { events, scheduler } = endpoint;
  /** The handshakes in progress and the sockets accepted with no subprotocol, open yet: what drops each. */
  const pending = new Map<object, () => void>();
  const live = new Set<OpenConnection>();
  const claims = new Map<string, Claim>();
  const machine = stateMachine(listenerTransitions, "listening");

  const reject = (failure: HandshakeFailure, identity?: string): void =>
    events.report({
      type: "handshake-rejected",
      failure,
      ...(identity !== undefined && { identity }),
    });
  const unclaim = (key: string, claim: Claim): void => {
    if (claims.get(key) === claim) claims.delete(key);
  };
  const settle = (handshake: Handshake): boolean => {
    if (handshake.done) return false;
    handshake.done = true;
    handshake.cancel();
    pending.delete(handshake);
    return true;
  };
  const fail = (handshake: Handshake, failure: HandshakeFailure, status?: number): void => {
    if (!settle(handshake)) return;
    const { identity, key, claim } = handshake;
    // A refused handshake replaced nothing: the claim it found takes the identity back.
    if (claim !== undefined && claims.get(key) === claim) {
      const found = predecessors(claim)[0];
      if (found === undefined) claims.delete(key);
      else claims.set(key, found);
    }
    const { socket } = handshake;
    // Beyond what it may keep: what it kept is released, and it is dropped at
    // once, with no closing handshake to wait for. Its close tells nothing.
    if (socket?.terminate !== undefined && failure.kind === "limit" && failure.bound === "kept") {
      socket.listen(ignoring(ignore));
      socket.terminate();
    } else if (socket !== undefined) dismiss(socket, 1000);
    else if (status === undefined) handshake.request.abort();
    else handshake.request.refuse(status);
    reject(failure, identity);
  };

  // A socket that is closing, pending until `forget`, under the handshake
  // timeout, beyond which, or at the close of the listener, `end` ends it.
  const hold = (end: () => void) => {
    const entry = {};
    const forget = (): void => {
      cancel();
      pending.delete(entry);
    };
    const drop = (): void => {
      forget();
      end();
    };
    const cancel = scheduler.schedule(bounds.handshakeTimeoutMs, drop);
    pending.set(entry, drop);
    return { forget, drop, held: (): boolean => pending.has(entry) };
  };

  // A socket accepted for a handshake that failed: closed with `code` unless
  // already closing, it stays pending until it has closed, under the
  // handshake timeout, beyond which, or at the close of the listener, it is
  // terminated.
  const dismiss = (socket: AcceptedSocket, code?: number): void => {
    const { forget, drop, held } = hold(() => socket.terminate?.());
    socket.listen(ignoring(forget));
    if (code !== undefined) socket.close(code);
    if (machine.state !== "listening" && held()) drop();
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
    let socket: AcceptedSocket | undefined;
    const { forget, drop, held } = hold(() => {
      if (socket === undefined) request.abort();
      else if (socket.terminate) socket.terminate();
      else socket.close(NO_SUBPROTOCOL);
    });
    request.accept(undefined, (accepted) => {
      if (accepted === undefined) return forget();
      socket = accepted;
      if (!held()) return drop();
      accepted.listen(ignoring(forget));
      accepted.close(NO_SUBPROTOCOL);
    });
  };

  const upgrade = (request: UpgradeRequest): void => {
    if (machine.state !== "listening") {
      // A runtime may still give one while the listener closes: refused, as any
      // handshake in progress then. Once closed, the listener tells nothing more.
      if (machine.state === "closing") reject({ kind: "aborted" });
      return request.abort();
    }
    if (pending.size >= bounds.maxPendingHandshakes) return refuseBeyond(request, "handshakes");
    if (pending.size + live.size >= bounds.maxConnections) {
      return refuseBeyond(request, "connections");
    }
    // Before the subprotocol and the identity: a TLS refusal has no HTTP answer.
    const insecure = checkTransport(security, request.connection);
    if (insecure !== undefined) {
      reject(insecure);
      return request.abort();
    }
    const selected = selectSubprotocol(request.protocols, offers);
    if (!selected.ok) {
      reject(selected.error);
      return unnegotiated(request);
    }
    const { subprotocol, offer } = selected.value;
    const decoded = decodeIdentity(
      request.connection.path,
      offer.version,
      bounds.maxIdentityLength,
    );
    // Without the identity, which a refusal for its length would otherwise tell unbounded.
    if (!decoded.ok) {
      reject(decoded.error);
      return request.refuse(statuses.identity);
    }
    const identity = decoded.value;
    // ASCII lowercase on 2.x (normative). Elsewhere, implementation policy:
    // lowercase too by default, so the versions of two connections never split
    // a station, or as received under identityCase "sensitive".
    const key = identityKey(identity, offer.version, identityCase);
    const checked = checkSecurity(security, request.connection, {
      identity,
      version: offer.version,
      subprotocol,
    });
    if (!checked.ok) {
      reject(checked.error, identity);
      return request.refuse(authRefused.status);
    }
    const handshake: Handshake = {
      request,
      identity,
      key,
      done: false,
      cancel: scheduler.schedule(bounds.handshakeTimeoutMs, () =>
        fail(handshake, { kind: "timeout" }),
      ),
    };
    pending.set(handshake, () => fail(handshake, { kind: "aborted" }));
    const authorized = checked.value;
    if (authorized === undefined) return admit(handshake, subprotocol, offer);
    // Pending meanwhile, under its timeout: an answer after it ended is ignored.
    void authorized.then((refusal) => {
      if (handshake.done) return;
      // With no status, the handshake is dropped with no HTTP answer.
      if (refusal !== undefined) return fail(handshake, refusal.failure, refusal.status);
      admit(handshake, subprotocol, offer);
    });
  };

  // After `authorize`: an unauthorized peer never reaches the duplicates.
  const admit = (handshake: Handshake, subprotocol: string, offer: OfferInternals): void => {
    const { request, identity, key } = handshake;
    const previous = claims.get(key);
    if (previous !== undefined && duplicates === "refuse") {
      return fail(handshake, { kind: "duplicate-identity" }, statuses.duplicate);
    }
    let connection: OpenConnection | undefined;
    let closed = false;
    const claim: Claim = {
      replace: () =>
        connection === undefined ? fail(handshake, { kind: "aborted" }) : connection.close(),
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
    handshake.claim = claim;
    claims.set(key, claim);
    request.accept(subprotocol, (socket) => {
      if (handshake.done || socket === undefined) {
        if (socket !== undefined) dismiss(socket, 1000);
        return fail(handshake, { kind: "network" });
      }
      // Accepted: nothing may refuse it any more, so its timeout is disarmed
      // before the claims it found end, which they do before its session
      // opens. It stays pending while they end, watched: when it ends first,
      // its slot is released and no session opens. Those that have not ended
      // after `handshakeTimeoutMs` are terminated, and closing the listener
      // drops it.
      handshake.cancel();
      const { kept, watch } = watched(
        socket,
        keptBounds,
        () => fail(handshake, { kind: "network" }),
        () => {
          if (handshake.done) return;
          events.report({ type: "limit", bound: "kept", identity });
          fail(handshake, { kind: "limit", bound: "kept" });
        },
      );
      // The relay: once it fails, `dismiss` still hears a close it kept. Set
      // before `watch`, within which it may fail: it then replaces nothing.
      handshake.socket = kept;
      watch();
      if (handshake.done) return;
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
            key,
            limits,
            // The bound of its closing handshake is that of its opening one.
            closeBoundMs: bounds.handshakeTimeoutMs,
            // Live before its events are told: a `close` of the listener from
            // their listeners closes it too.
            opening: {
              opened(given) {
                connection = given;
                live.add(given);
                void given.ended.then(() => {
                  closed = true;
                  live.delete(given);
                  unclaim(key, claim);
                });
              },
            },
          });
        } catch {
          // Nothing reaches the runtime's upgrade listener. Its session failed
          // to open: the connection, live, closes with 1011, and its end
          // releases it, its identity and its slot (#253).
          if (connection !== undefined) return;
          // The ids of the endpoint failed: it closed the socket with 1011.
          unclaim(key, claim);
          dismiss(kept);
          return reject({ kind: "aborted" }, identity);
        }
        // As an event listener: what it throws or rejects with cannot reach
        // the connection, the others or the listener. Not once a listener of
        // the opening events has closed the listener, which closes it too.
        if (onConnection !== undefined && machine.state === "listening") {
          const { connectionId, session } = opened;
          const given = { connectionId, identity, session: session as SessionOf<C> };
          observe(onConnection, Object.freeze(given));
        }
      };
      // The close bound of the replaced, that of any closing handshake this
      // side starts: past it, they are terminated, and the new one opens at
      // once over one that could not be, overlapping its end. Before
      // `replaceAll`, which may end them all at once: `settle` cancels it.
      if (found.length > 0) {
        const terminate = (): boolean => terminateAll(found);
        handshake.cancel = boundClose(scheduler, bounds.handshakeTimeoutMs, terminate, open);
      }
      replaceAll(found, open);
    });
  };

  const stop = server.listen(upgrade, {
    maxFrameBytes: limits.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES,
    maxBufferedBytes: limits.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES,
    compression,
  });
  const handle = Object.freeze({
    get state() {
      return machine.state;
    },
  }) as WebSocketListener;
  return closable(handle, async (drain) => {
    machine.to("closing");
    stop();
    for (const drop of Array.from(pending.values())) drop();
    // 1001, going away, is implementation policy: OCPP names no close code.
    const ended = Array.from(live, (connection) =>
      shutdown(connection, { drain, scheduler, code: GOING_AWAY }),
    );
    await Promise.all(ended);
    machine.to("closed");
  });
}
