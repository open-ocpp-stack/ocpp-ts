import type { Result, Role } from "../model/index.js";
import { endpointInternals, negotiate } from "../rpc/endpoint.js";
import type { Offers } from "../rpc/endpoint.js";
import type {
  Endpoint,
  NegotiationFailure,
  SessionOf,
  Transport,
  TransportListener,
} from "../rpc/index.js";
import { openSession } from "../rpc/session.js";

export { createMemoryLink } from "./memory-link.js";
export type { MemoryDelivery, MemoryFrame, MemoryLink } from "./memory-link.js";

type Station = Endpoint<"station", Offers>;
type Csms = Endpoint<"csms", Offers>;

/** Both ends of a connection, on the versions that both endpoints offer. */
interface MemorySessions<S extends Station, C extends Csms> {
  readonly station: Extract<SessionOf<S>, { readonly version: SessionOf<C>["version"] }>;
  readonly csms: Extract<SessionOf<C>, { readonly version: SessionOf<S>["version"] }>;
}

/** Delivers the texts of each end to the listener of the other one. */
function createTransports(): Readonly<Record<Role, Transport>> {
  const listeners = new Map<Role, TransportListener>();
  const transport = (role: Role, peer: Role): Transport => ({
    async write(raw) {
      const listener = listeners.get(peer);
      if (!listener) throw new Error("The peer is not connected");
      await Promise.resolve();
      listener.message(raw);
    },
    subscribe(listener) {
      listeners.set(role, listener);
    },
    // Both ends are then without a peer.
    close: listeners.clear.bind(listeners),
  });
  return { station: transport("station", "csms"), csms: transport("csms", "station") };
}

/**
 * Connects a station to a CSMS in this process, on the first offer of the
 * station that the CSMS has too.
 *
 * With several common versions, each session is a union: narrow its `version`
 * before calling or handling an action.
 *
 * @throws TypeError when an endpoint was not created with its role, or the
 * identity is not a string or is empty.
 */
export function connectMemory<const S extends Station, const C extends Csms>(
  station: S,
  csms: C,
  options: {
    /** Station identity of the connection. Default: `"station"`. */
    readonly identity?: string;
  } = {},
): Result<MemorySessions<S, C>, NegotiationFailure> {
  const endpoints = {
    station: endpointInternals(station, "station"),
    csms: endpointInternals(csms, "csms"),
  };
  const { identity = "station" } = options;
  if (typeof identity !== "string" || identity === "") {
    throw new TypeError("The station identity must be a string that is not empty");
  }
  const negotiated = negotiate(endpoints.station, endpoints.csms);
  if (!negotiated.ok) return negotiated;

  const transports = createTransports();
  const open = (role: Role) =>
    openSession({
      offer: negotiated.value[role],
      binding: "json",
      role,
      ids: endpoints[role].ids,
      identity,
      transport: transports[role],
    });
  const sessions: unknown = Object.freeze({ station: open("station"), csms: open("csms") });
  return { ok: true, value: sessions as MemorySessions<S, C> };
}
