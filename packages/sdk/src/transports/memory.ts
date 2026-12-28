import type { Result, Role } from "../model/index.js";
import type { OfferInternals } from "../rpc/actions.js";
import {
  checkConnectionCompatibility,
  endpointInternals,
  isOfferVersion,
  negotiate,
  offerOfConnection,
} from "../rpc/endpoint.js";
import type { EndpointInternals, Offers } from "../rpc/endpoint.js";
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
import type { LinkInternals, MemoryLink } from "./memory-link.js";

export { createMemoryLink } from "./memory-link.js";
export type { MemoryDelivery, MemoryFrame, MemoryLink } from "./memory-link.js";

type Station = Endpoint<"station", Offers>;
type Csms = Endpoint<"csms", Offers>;

/** Both ends of a connection, on the versions that both endpoints offer. */
export interface MemorySessions<S extends Station, C extends Csms> {
  readonly station: Extract<SessionOf<S>, { readonly version: SessionOf<C>["version"] }>;
  readonly csms: Extract<SessionOf<C>, { readonly version: SessionOf<S>["version"] }>;
}

type IdentityCase = "insensitive" | "sensitive";

function checkIdentity(identity: unknown, identityCase: unknown): void {
  if (typeof identity !== "string" || identity === "") {
    throw new TypeError("The station identity must be a string that is not empty");
  }
  if (identityCase !== "insensitive" && identityCase !== "sensitive") {
    throw new TypeError('The identityCase of a connection is "insensitive" or "sensitive"');
  }
}

/**
 * What a link that no session was opened on holds, or its end. The failure is
 * spelled out: a named type that is not exported would keep a consumer from
 * emitting declarations of a result.
 */
function freeLink(
  link: MemoryLink,
): Result<LinkInternals, { readonly kind: "disconnected"; readonly cause: unknown }> {
  const internals = linkInternals(link);
  if (internals.claimed) {
    throw new TypeError("Sessions were already opened on the link");
  }
  const end = internals.ended();
  if (end !== undefined) {
    return { ok: false, error: { kind: "disconnected", cause: end.cause } };
  }
  return { ok: true, value: internals };
}

/**
 * Opens the session of `role` on its end of a claimed link. When it fails to
 * open, closes the link as the transport of that side would (#253), and throws
 * what the session threw.
 */
function openOn(
  link: MemoryLink,
  role: Role,
  side: {
    readonly endpoint: EndpointInternals;
    readonly offer: OfferInternals;
    readonly connectionId: string;
    readonly identity: string;
    readonly identityCase: IdentityCase;
  },
) {
  const { endpoint, offer, connectionId, identity, identityCase } = side;
  const { clock, scheduler, ids, limits, deadlines, middleware, handlers, observation } = endpoint;
  try {
    // As over WebSocket: the CSMS keys the identity as its listener would, the
    // station keeps it as given.
    const key = role === "csms" ? identityKey(identity, offer.version, identityCase) : identity;
    const { history, release } = endpoint.historyOf(key);
    return openSession({
      offer,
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
      orphans: endpoint.orphansOf(key),
      observation,
      identity,
      transport: link[role],
      endpoint: {
        events: endpoint.events,
        connectionId,
        // Which side ended the link, as `role` sees it: never read from the cause.
        initiator: (): Initiator => {
          const by = linkInternals(link).ended()?.by;
          if (by === undefined) return "network";
          return by === role ? "local" : "peer";
        },
      },
    });
  } catch (error) {
    try {
      link[role].close();
    } catch {
      // The error of the session is the one the caller gets, whatever the
      // close threw.
    }
    throw error;
  }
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
    readonly identityCase?: IdentityCase;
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
  checkIdentity(identity, identityCase);
  // Read once and checked before negotiation, which gives the version.
  const overrides = checkConnectionCompatibility(compatibility);
  const free = freeLink(link);
  if (!free.ok) return free;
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

  free.value.claimed = true;
  const open = (role: Role) =>
    openOn(link, role, {
      endpoint: endpoints[role],
      offer: offers[role],
      connectionId: connectionIds[role],
      identity,
      identityCase,
    });
  // Both sessions open, or the link is closed (#253): when it is the CSMS that
  // fails, the station session, already open, ends too; when it is the station,
  // the CSMS opens none.
  const stationSession = open("station");
  const csmsSession = open("csms");
  const sessions: unknown = Object.freeze({ station: stationSession, csms: csmsSession });
  return { ok: true, value: sessions as MemorySessions<S, C> };
}

/**
 * Opens the session of a CSMS on `link.csms`, for a station that is no endpoint
 * of this package: `link.station` is left to the caller, whose own client writes
 * and reads raw text on it. For a station of {@link createStation}, use
 * {@link connectMemory}.
 *
 * Nothing is negotiated: `version` names the version of the connection, as the
 * subprotocol does over WebSocket. A version that the CSMS does not offer gives a
 * `no-common-offer` failure, and leaves the link connected and free. With a
 * `version` that is a union, the session is one too. The caller also names the
 * `identity` of the station, which a WebSocket listener reads from the URL.
 *
 * All else is as {@link connectMemory} says for its CSMS session: the ids, the
 * events, the end and its `initiator`, a link that has ended, and a session that
 * fails to open, which closes the link. The link is claimed: no other session
 * opens on either end. What the client wrote before this call reaches the
 * session, in order. Register the handlers synchronously after it, before any
 * frame is read.
 *
 * @throws TypeError when the endpoint was not created by `createCsms`, `version`
 * is no version an offer can have, or the identity, `identityCase`, the link or
 * the compatibility is refused as by {@link connectMemory}.
 * @throws Error when the ids of the endpoint give 16 ids in a row that its live
 * connections have, and what they throw.
 */
export function acceptMemory<const C extends Csms, const V extends SessionOf<C>["version"]>(
  csms: C,
  link: MemoryLink,
  options: {
    /** The version that the station speaks. */
    readonly version: V;
    /**
     * Station identity of the connection. Required: the link tells none, and two
     * stations under one identity would share their message-id history and their
     * orphaned handlers.
     */
    readonly identity: string;
    /** As that of {@link connectMemory}. Default: `"insensitive"`. */
    readonly identityCase?: IdentityCase;
    /**
     * What replaces the compatibility of the offer on this connection. Read once.
     * Default: that of the offer.
     */
    readonly compatibility?: CompatibilityOptions;
  },
): Result<
  Extract<SessionOf<C>, { readonly version: V }>,
  NegotiationFailure | { readonly kind: "disconnected"; readonly cause: unknown }
> {
  const endpoint = endpointInternals(csms, "csms");
  const { version, identity, identityCase = "insensitive", compatibility } = options;
  if (!isOfferVersion(version)) {
    throw new TypeError("The version of a connection is OCPP 1.2, 1.5, 1.6, 2.0.1 or 2.1");
  }
  checkIdentity(identity, identityCase);
  // Read once and checked before the offer is looked for.
  const overrides = checkConnectionCompatibility(
    compatibility === undefined ? undefined : { csms: compatibility },
  );
  const free = freeLink(link);
  if (!free.ok) return free;
  const negotiated = negotiate({ offers: [{ version }] }, endpoint);
  if (!negotiated.ok) return negotiated;
  // Before anything opens: a refused compatibility leaves the link free.
  const offer = offerOfConnection(negotiated.value.csms, overrides.csms);
  const connectionId = endpoint.events.connectionId();

  free.value.claimed = true;
  const session: unknown = openOn(link, "csms", {
    endpoint,
    offer,
    connectionId,
    identity,
    identityCase,
  });
  return { ok: true, value: session as Extract<SessionOf<C>, { readonly version: V }> };
}
