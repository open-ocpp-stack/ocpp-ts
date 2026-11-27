// The events of an endpoint (ADR 0016): the start and the end of its sessions,
// and every event of its sessions with the connection it came from.
import { observe, timestamp } from "./events.js";
import type { EndpointEvent, SessionEvent } from "./events.js";
import { MAX_ID_COLLISIONS } from "./outbound.js";
import type { Clock, IdGenerator } from "./ports.js";

/** Which side ended a connection, as its endpoint sees it. */
export type Initiator = Extract<EndpointEvent, { type: "session-ended" }>["initiator"];

/** One session, as its endpoint follows it. */
interface Connection {
  /** Gives the endpoint an event of the session, until the session has ended. */
  forward(event: SessionEvent): void;
  /** Tells that the session has ended, once: nothing of it is forwarded after. */
  end(initiator: Initiator): void;
}

/** The events of one endpoint, over all its sessions. */
export interface EndpointEvents {
  /**
   * An id that no live connection of the endpoint has, from its ids. That it is
   * never reused afterwards is what the ids port promises.
   *
   * @throws Error when the ids port gives {@link MAX_ID_COLLISIONS} ids in a row
   * that live connections have, and what the port throws.
   */
  connectionId(): string;
  /** Tells that a session has opened with `connectionId`, before any of its events. */
  open(connection: { readonly connectionId: string; readonly identity: string }): Connection;
  /** @returns Removes the listener, and is idempotent. */
  on(listener: (event: EndpointEvent) => void): () => void;
}

/**
 * Listeners can neither throw nor reject: what they do is ignored. An event told
 * while a listener runs is given to the listeners once the one being told has
 * been, so that every listener gets them in the order they were told.
 */
export function createEndpointEvents(clock: Clock, ids: IdGenerator): EndpointEvents {
  const listeners = new Set<(event: EndpointEvent) => void>();
  const live = new Set<string>();
  let last = 0;
  // What is told while a listener runs waits for the events told before it:
  // every listener gets the events in the order they were told.
  const pending: EndpointEvent[] = [];
  let telling = false;

  const tell = (event: EndpointEvent): void => {
    pending.push(event);
    if (telling) return;
    telling = true;
    // `observe` never throws.
    for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
      // A copy, as for a session: an event goes to the listeners of when it
      // starts to be told. One added meanwhile gets the next events, and one
      // removed meanwhile still gets this one.
      for (const listener of Array.from(listeners)) observe(listener, next);
    }
    telling = false;
  };

  return {
    connectionId() {
      for (let attempt = 0; attempt < MAX_ID_COLLISIONS; attempt += 1) {
        const connectionId = ids.next();
        if (!live.has(connectionId)) return connectionId;
      }
      throw new Error(`The id generator gave ${MAX_ID_COLLISIONS} ids in a row already used`);
    },
    open({ connectionId, identity }) {
      live.add(connectionId);
      const of = { connectionId, identity };
      const own = (
        life: { type: "session-opened" } | { type: "session-ended"; initiator: Initiator },
      ) => {
        // Read first: a clock may have the session emit.
        const at = timestamp(clock);
        tell(Object.freeze({ ...life, ...of, sequence: ++last, at }));
      };
      own({ type: "session-opened" });
      let ended = false;
      return {
        forward(event) {
          if (ended || listeners.size === 0) return;
          tell(Object.freeze({ ...event, ...of }));
        },
        end(initiator) {
          if (ended) return;
          ended = true;
          live.delete(connectionId);
          own({ type: "session-ended", initiator });
        },
      };
    },
    on(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
