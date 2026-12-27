// A session over a WebSocket whose handshake succeeded, inside its connection:
// `connection-opened` before `session-opened`, `connection-closed` after
// `session-ended` (ADR 0016).
import type { Role } from "../../model/index.js";
import type { OfferInternals } from "../../rpc/actions.js";
import type { EndpointInternals } from "../../rpc/endpoint.js";
import { drainSession, openSession } from "../../rpc/session.js";
import type { NegotiatedSession } from "../../rpc/session.js";
import { bridgeSocket } from "./core/bridge.js";
import type { SocketEnd, SocketLimits } from "./core/bridge.js";
import { compressionOf } from "./core/socket.js";
import type { Socket } from "./core/socket.js";
import { stateMachine, transitions } from "./states.js";

/**
 * The states of a connection: `open` once its handshake succeeded (a failed
 * handshake is a `HandshakeFailure`, never a connection); `closing` once this
 * side closed it; `closed` once it ended. Internal: a station sees that of its
 * connector.
 */
export type ConnectionState = "open" | "closing" | "closed";

/** What each state of a connection moves to: a peer's close ends an open one at once. */
export const connectionTransitions = transitions<ConnectionState>({
  open: ["closing", "closed"],
  closing: ["closed"],
  closed: [],
});

/** A connection with its session. */
export interface OpenConnection {
  readonly connectionId: string;
  /** `open`, `closing` or `closed`: its handshake succeeded. */
  readonly state: ConnectionState;
  readonly session: unknown;
  /** Closes it with `code`, 1000 by default. */
  close(code?: number): void;
  /** Pings every `ms` from now on, 0 for never. Nothing once it closes. */
  setPingInterval(ms: number): void;
  /**
   * Makes its session take no more CALL nor SEND of the application, and
   * resolves once nothing is in flight, or once the connection ended.
   */
  drain(): Promise<void>;
  /** Resolves once `connection-closed` was told. */
  readonly ended: Promise<SocketEnd>;
}

/** The `onSession` of a station, whatever its offers. */
export type OnSession = (
  session: unknown,
  of: { readonly connectionId: string; readonly identity: string },
) => unknown;

/** What a connector learns of a connection before its events are told. */
export interface Opening {
  /** Before `connection-opened`: its session is not created yet. */
  readonly opened: (connection: OpenConnection) => void;
  /** Before `session-opened`. */
  readonly created?: (session: unknown) => void;
}

/**
 * Opens the session of `socket` on `offer`.
 *
 * @throws Error when the ids of the endpoint give 16 ids in a row that its live
 * connections or `past` have, and what they throw: the socket is closed with
 * 1011, and no connection was told. What the opening of its session throws,
 * once `connection-opened` was told: the session is ended, and the connection
 * closed with 1011, which `connection-closed` ends. What `onSession` throws, and a
 * TypeError when it gives a promise or another thenable, whose end no frame waits for: the
 * connection is closed with 1011, and its session is given none of the frames received.
 */
export function openConnection(
  endpoint: EndpointInternals,
  options: {
    readonly role: Role;
    readonly offer: OfferInternals;
    readonly socket: Socket;
    readonly identity: string;
    /** What keys its history and orphans on the endpoint. Default: `identity`. */
    readonly key?: string;
    readonly limits: SocketLimits | undefined;
    /** Milliseconds the closing handshake this side starts may take: then terminated. */
    readonly closeBoundMs: number;
    /** Ids the connection may not have: that of the last connection of its connector. */
    readonly past?: ReadonlySet<string> | undefined;
    readonly opening?: Opening | undefined;
    /**
     * Called with the session once it is registered, before its first frame: the bridge
     * only calls its listener from a microtask. Not when a listener of the opening
     * events closed the connection.
     */
    readonly onSession?: OnSession | undefined;
  },
): OpenConnection {
  const { events } = endpoint;
  const {
    role,
    offer,
    socket,
    identity,
    key = identity,
    limits,
    past,
    opening,
    onSession,
    closeBoundMs,
  } = options;
  let connectionId: string;
  try {
    // Before the first message id of the session.
    connectionId = events.connectionId(past);
  } catch (error) {
    // 1011 is implementation policy: OCPP names no close code (J16, J201, J21).
    try {
      socket.close(1011);
    } catch {
      // The error of the ids is the one the caller gets, whatever the close threw.
    }
    throw error;
  }
  const of = { connectionId, identity };
  const machine = stateMachine(connectionTransitions, "open");
  let end: SocketEnd | undefined;
  let resolve: (end: SocketEnd) => void;
  const ended = new Promise<SocketEnd>((done) => (resolve = done));
  let transport: ReturnType<typeof bridgeSocket> | undefined;
  let early: { readonly code: number | undefined } | undefined;
  let session: unknown;
  // Whether `openSession` returned: the session API knows the session only then.
  // Kept (#226) for the two cases it still guards. A drain asked from a
  // `connection-opened` listener, before the session exists, waits for the
  // next microtask, by which `openSession` returned, and so reaches the
  // session. A session set by `created` but never registered, because its open
  // failed (#253), is never drained: `drainSession` would refuse it with a
  // `TypeError`.
  let ready = false;
  const drained = (): Promise<void> =>
    session === undefined || !ready
      ? Promise.resolve()
      : drainSession(session as NegotiatedSession);
  const connection: OpenConnection = {
    connectionId,
    get session() {
      return session;
    },
    get state() {
      return machine.state;
    },
    close(code) {
      if (machine.state === "open") machine.to("closing");
      // From a `connection-opened` listener, the bridge does not exist yet:
      // it takes the close once created.
      if (transport === undefined) early ??= { code };
      else transport.close(code);
    },
    // Before the bridge exists, it is the limit that the connector changed.
    setPingInterval: (ms) => transport?.setPingInterval(ms),
    drain: () => (ready ? drained() : Promise.resolve().then(drained)),
    ended,
  };
  opening?.opened(connection);
  // Before the bridge: it may refuse a frame kept while a replaced connection ended.
  events.report({ type: "connection-opened", ...of, ...compressionOf(socket.extensions) });
  const bridged = bridgeSocket(socket, {
    scheduler: endpoint.scheduler,
    ...(limits !== undefined && { limits }),
    closeBoundMs,
    limit: (bound) => events.report({ type: "limit", bound, ...of }),
    closing: (given) => (end = given),
    ended(given) {
      machine.to("closed");
      events.report({ type: "connection-closed", ...of, ...given });
      resolve(given);
    },
  });
  transport = bridged;
  if (early !== undefined) bridged.close(early.code);
  const {
    clock,
    scheduler,
    ids,
    deadlines,
    historyOf,
    orphansOf,
    middleware,
    handlers,
    observation,
  } = endpoint;
  const { history, release } = historyOf(key);
  try {
    openSession({
      created(created) {
        session = created;
        opening?.created?.(created);
      },
      offer,
      binding: "json",
      role,
      clock,
      scheduler,
      ids,
      limits: endpoint.limits,
      deadlines,
      history,
      ended: release,
      middleware,
      handlers,
      orphans: orphansOf(key),
      observation,
      identity,
      transport: bridged,
      // Known before the session is told its end.
      endpoint: { events, connectionId, initiator: () => end?.initiator ?? "network" },
    });
  } catch (error) {
    // The session failed to open, and was ended (#253): this side closes its
    // connection with 1011, as for the ids above. The bridge tells its end
    // once a listener was: one that drops what is left, whether or not the
    // session had subscribed, so that `connection-closed` is told.
    try {
      bridged.subscribe({ message: () => {}, closed: () => {} });
      connection.close(1011);
    } catch {
      // The error of the session is the one the caller gets, whatever the
      // close threw.
    }
    throw error;
  }
  ready = true;
  if (onSession !== undefined && machine.state === "open") {
    try {
      const given = onSession(session, Object.freeze({ connectionId, identity }));
      if (typeof (given as PromiseLike<unknown> | null | undefined)?.then === "function") {
        // What it rejects with has nowhere to go: the TypeError tells enough.
        Promise.resolve(given).catch(() => {});
        throw new TypeError("The onSession of a connection must not be asynchronous");
      }
    } catch (error) {
      // The frames that came with the handshake would reach the handlers it registered.
      bridged.discard();
      connection.close(1011);
      throw error;
    }
  }
  return connection;
}
