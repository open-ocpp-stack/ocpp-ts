import type { Result, Role } from "../model/index.js";
import { endpointInternals, negotiate } from "../rpc/endpoint.js";
import type { Offers } from "../rpc/endpoint.js";
import type { Endpoint, NegotiationFailure, SessionOf } from "../rpc/index.js";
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
 * @throws TypeError when an endpoint was not created with its role, or the
 * identity is not a string or is empty. Also when the link was not created by
 * {@link createMemoryLink}, which an object that wraps or copies one was not, or
 * when sessions were already opened on it, even if it has ended since.
 */
export function connectMemory<const S extends Station, const C extends Csms>(
  station: S,
  csms: C,
  options: {
    /** Station identity of the connection. Default: `"station"`. */
    readonly identity?: string;
    /** The connection. Default: a link without faults. */
    readonly link?: MemoryLink;
  } = {},
): Result<
  MemorySessions<S, C>,
  NegotiationFailure | { readonly kind: "disconnected"; readonly cause: unknown }
> {
  const endpoints = {
    station: endpointInternals(station, "station"),
    csms: endpointInternals(csms, "csms"),
  };
  const { identity = "station", link = createMemoryLink() } = options;
  if (typeof identity !== "string" || identity === "") {
    throw new TypeError("The station identity must be a string that is not empty");
  }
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

  internals.claimed = true;
  const open = (role: Role) => {
    const { clock, scheduler, ids, limits, deadlines, historyOf, middleware, handlers } =
      endpoints[role];
    const { history, release } = historyOf(identity);
    return openSession({
      offer: negotiated.value[role],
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
      identity,
      transport: link[role],
    });
  };
  const sessions: unknown = Object.freeze({ station: open("station"), csms: open("csms") });
  return { ok: true, value: sessions as MemorySessions<S, C> };
}
