import type { Result, Role } from "../model/index.js";
import {
  checkConnectionCompatibility,
  endpointInternals,
  negotiate,
  offerOfConnection,
} from "../rpc/endpoint.js";
import type { Offers } from "../rpc/endpoint.js";
import type {
  CompatibilityOptions,
  Endpoint,
  NegotiationFailure,
  SessionOf,
} from "../rpc/index.js";
import type { Initiator } from "../rpc/events.js";
import { identityKey } from "../rpc/identity-key.js";
import { openSession } from "../rpc/session.js";
import { createMemoryLink, linkInternals } from "./memory-link.js";
import type { MemoryLink } from "./memory-link.js";

export { createMemoryLink } from "./memory-link.js";
export type { MemoryDelivery, MemoryFrame, MemoryLink } from "./memory-link.js";

type Station = Endpoint<"station", Offers>;
type Csms = Endpoint<"csms", Offers>;

/** Both ends of a connection, on the versions that both endpoints offer. */
export interface MemorySessions<S extends Station, C extends Csms> {
  readonly station: Extract<SessionOf<S>, { readonly version: SessionOf<C>["version"] }>;
  readonly csms: Extract<SessionOf<C>, { readonly version: SessionOf<S>["version"] }>;
}

/**
 * Connects a station to a CSMS in this process, on the first offer of the
 * station that the CSMS has too.
 *
 * With several common versions, each session is a union: narrow its `version`
 * before calling or handling an action.
 *
 * The sessions last as long as their link. Once it has ended, what they had not
 * written fails as `closed`, as does what they send later, and the outcome of
 * what they had started to write is unknown. To reconnect, call this again with
 * another link: nothing is sent again.
 *
 * A link that has already ended gives a `disconnected` failure, with the cause it
 * ended with. A failed negotiation leaves the link connected, for another call.
 *
 * Each session takes the id of its connection from the `ids` of its endpoint,
 * before any message id, and tells its endpoint of its start and its end. Its
 * end has the `initiator` of the side that ended the link: `local` for the
 * `close` of its own transport, `peer` for that of the other, `network` for
 * `disconnect`. A failed negotiation, a link that has ended or a refused
 * compatibility draws no id and tells nothing. When the ids of an endpoint
 * throw or keep giving ids of live connections, nothing is told and the link
 * stays free, but the ids already drawn are spent: the station draws first.
 * A session that fails to open once told ends at once, with `local`, and what
 * it threw reaches the caller: both sessions open, or the link is closed by the
 * side whose session failed, as its transport would. When it is that of the
 * CSMS, the station session ends with `peer`; when it is that of the station,
 * the CSMS opens none. Either way the link stays claimed, and a later write on
 * it rejects as on any link that has ended.
 *
 * `compatibility` replaces, for this connection alone, the `compatibility` of
 * the offer that a side negotiated: its profiles and its mode, `strict` by
 * default. It is checked as that of the offer, against the version negotiated,
 * before the sessions open: a refused one leaves the link free.
 *
 * @throws TypeError when an endpoint was not created with its role, the
 * identity is not a string or is empty, or `identityCase` is neither
 * `"insensitive"` nor `"sensitive"`. Also when the link was not created by
 * {@link createMemoryLink}, which an object that wraps or copies one was not, or
 * when sessions were already opened on it, even if it has ended since. Also
 * when the compatibility of the connection is malformed, as that of
 * `defineOffer`, or has a profile that does not list the version negotiated.
 * @throws Error when the ids of an endpoint give 16 ids in a row that its live
 * connections have, and what they throw.
 */
export function connectMemory<const S extends Station, const C extends Csms>(
  station: S,
  csms: C,
  options: {
    /** Station identity of the connection. Default: `"station"`. */
    readonly identity?: string;
    /**
     * Whether the case of the identity tells two stations apart for the CSMS,
     * in its message-id history and its orphaned handlers, as the
     * `identityCase` of `listenWebSocket`: a 2.x identity is always
     * case-insensitive (P2-201 §2.1.4, P2-21 §2.1.4), any other version follows
     * this option. Default: `"insensitive"`. The station keys them by the
     * identity as given, and events carry it as given.
     */
    readonly identityCase?: "insensitive" | "sensitive";
    /** The connection. Default: a link without faults. */
    readonly link?: MemoryLink;
    /**
     * By side, what replaces the compatibility of its offer on this connection.
     * Read once. Default: that of the offers.
     */
    readonly compatibility?: {
      readonly station?: CompatibilityOptions;
      readonly csms?: CompatibilityOptions;
    };
  } = {},
): Result<
  MemorySessions<S, C>,
  NegotiationFailure | { readonly kind: "disconnected"; readonly cause: unknown }
> {
  const endpoints = {
    station: endpointInternals(station, "station"),
    csms: endpointInternals(csms, "csms"),
  };
  const {
    identity = "station",
    identityCase = "insensitive",
    link = createMemoryLink(),
    compatibility,
  } = options;
  if (typeof identity !== "string" || identity === "") {
    throw new TypeError("The station identity must be a string that is not empty");
  }
  if (identityCase !== "insensitive" && identityCase !== "sensitive") {
    throw new TypeError('The identityCase of a connection is "insensitive" or "sensitive"');
  }
  // Read once and checked before negotiation, which gives the version.
  const overrides = checkConnectionCompatibility(compatibility);
  const internals = linkInternals(link);
  if (internals.claimed) {
    throw new TypeError("Sessions were already opened on the link");
  }
  const end = internals.ended();
  if (end !== undefined) {
    return { ok: false, error: { kind: "disconnected", cause: end.cause } };
  }
  const negotiated = negotiate(endpoints.station, endpoints.csms);
  if (!negotiated.ok) return negotiated;
  // Before anything opens: a refused compatibility leaves the link free.
  const offers = {
    station: offerOfConnection(negotiated.value.station, overrides.station),
    csms: offerOfConnection(negotiated.value.csms, overrides.csms),
  };
  // Before the first message id of either session, and before the link is claimed.
  const connectionIds = {
    station: endpoints.station.events.connectionId(),
    csms: endpoints.csms.events.connectionId(),
  };

  internals.claimed = true;
  // Which side ended the link, as `role` sees it: never read from the cause.
  const initiator = (role: Role) => (): Initiator => {
    const by = internals.ended()?.by;
    if (by === undefined) return "network";
    return by === role ? "local" : "peer";
  };
  const open = (role: Role) => {
    const {
      clock,
      scheduler,
      ids,
      limits,
      deadlines,
      historyOf,
      orphansOf,
      middleware,
      handlers,
      observation,
    } = endpoints[role];
    // As over WebSocket: the CSMS keys the identity as its listener would, the
    // station keeps it as given.
    const key =
      role === "csms" ? identityKey(identity, offers.csms.version, identityCase) : identity;
    const { history, release } = historyOf(key);
    return openSession({
      offer: offers[role],
      binding: "json",
      role,
      clock,
      scheduler,
      ids,
      limits,
      deadlines,
      history,
      ended: release,
      middleware,
      handlers,
      orphans: orphansOf(key),
      observation,
      identity,
      transport: link[role],
      endpoint: {
        events: endpoints[role].events,
        connectionId: connectionIds[role],
        initiator: initiator(role),
      },
    });
  };
  // Both sessions open, or the link is closed (#253): the side whose session
  // failed closes it as its transport would. When it is the CSMS, the station
  // session, already open, ends too; when it is the station, the CSMS opens none.
  const opened = (role: Role): unknown => {
    try {
      return open(role);
    } catch (error) {
      try {
        link[role].close();
      } catch {
        // The error of the session is the one the caller gets, whatever the
        // close threw.
      }
      throw error;
    }
  };
  const stationSession = opened("station");
  const csmsSession = opened("csms");
  const sessions: unknown = Object.freeze({ station: stationSession, csms: csmsSession });
  return { ok: true, value: sessions as MemorySessions<S, C> };
}
