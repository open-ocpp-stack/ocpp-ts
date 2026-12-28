// The events of an endpoint (ADR 0016): the start and the end of its sessions,
// and every event of its sessions with the connection it came from.
import { observe, timestamp } from "./events.js";
import type { ConnectionLife, EndpointEvent, EventSink, Initiator } from "./events.js";
import { drawUnused } from "./outbound.js";
import type { Clock, IdGenerator } from "./ports.js";

/** What became of a session, before it is numbered and dated. */
type Life =
  | { readonly type: "session-opened" }
  | { readonly type: "session-ended"; readonly initiator: Initiator };

/** What became of a connection outside of its session, before it is numbered and dated. */
type Report<E = Extract<EndpointEvent, { readonly type: ReportType }>> = E extends unknown
  ? Omit<E, "sequence" | "endpointSequence" | "at">
  : never;
type ReportType = ConnectionLife["type"];

/** One session, as its endpoint follows it. */
interface Connection extends EventSink {
  /**
   * Tells the `session-opened` numbered when it opened, then what was told
   * since: until this, nothing is given to the listeners. Idempotent.
   */
  announce(): void;
  /**
   * Gives the endpoint an event of the session, until the session has ended.
   * With no listener, it is not told, and takes no `endpointSequence`.
   */
  forward: EventSink["forward"];
  /** Tells that the session has ended, once: nothing of it is forwarded after. */
  end(initiator: Initiator): void;
}

/** The events of one endpoint, over all its sessions. */
export interface EndpointEvents {
  /**
   * An id that no live connection of the endpoint has, nor one of `past`, from
   * its ids. That it is never reused afterwards is what the ids port promises.
   *
   * @throws Error when the ids port gives 16 ids in a row that live
   * connections or `past` have, and what the port throws.
   */
  connectionId(past?: ReadonlySet<string>): string;
  /**
   * Numbers the `session-opened` of a session with `connectionId`, and holds it,
   * with everything told after it, until {@link Connection.announce}: its session
   * can be registered before a listener reaches it.
   */
  open(connection: { readonly connectionId: string; readonly identity: string }): Connection;
  /**
   * Tells what became of a connection outside of its session, numbered with the
   * start and the end of the sessions, listeners or not. The id of a connection
   * is held from its `connection-opened` to its `connection-closed`, after which
   * nothing that names it is told.
   */
  report(occurrence: Report): void;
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
  // From connection-opened to connection-closed: its session may not be live yet, or any more.
  const connections = new Set<string>();
  // The `sequence` of the events the endpoint owns, its sessions keeping theirs.
  let last = 0;
  // The `endpointSequence` of every event told, from all its connections.
  let told = 0;
  // What is told while a listener runs waits for the events told before it:
  // every listener gets the events in the order they were told.
  const pending: EndpointEvent[] = [];
  let telling = false;
  // The sessions opened and not announced yet: nothing is told meanwhile.
  let held = 0;

  const drain = (): void => {
    if (telling || held > 0) return;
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
  const tell = (event: EndpointEvent): void => {
    pending.push(event);
    drain();
  };

  return {
    connectionId: (past) =>
      drawUnused(ids, (id) => live.has(id) || connections.has(id) || past?.has(id) === true),
    open({ connectionId, identity }) {
      live.add(connectionId);
      const of = { connectionId, identity };
      const own = (life: Life) => {
        // Read first: a clock may have the session emit.
        const at = timestamp(clock);
        tell(Object.freeze({ ...life, ...of, sequence: ++last, endpointSequence: ++told, at }));
      };
      held += 1;
      own({ type: "session-opened" });
      let announced = false;
      let ended = false;
      const isHeard = (): boolean => !ended && listeners.size > 0;
      return {
        announce() {
          if (announced) return;
          announced = true;
          held -= 1;
          drain();
        },
        isHeard,
        forward(event) {
          if (!isHeard()) return;
          tell(Object.freeze({ ...event, ...of, endpointSequence: ++told }));
        },
        end(initiator) {
          if (ended) return;
          ended = true;
          live.delete(connectionId);
          own({ type: "session-ended", initiator });
        },
      };
    },
    report(occurrence) {
      const connectionId = "connectionId" in occurrence ? occurrence.connectionId : undefined;
      const { type } = occurrence;
      if (type === "connection-opened" || type === "logical-connection-opened") {
        connections.add(occurrence.connectionId);
      } else if (connectionId !== undefined && !connections.has(connectionId)) return;
      if (type === "connection-closed" || type === "logical-connection-closed") {
        connections.delete(occurrence.connectionId);
      }
      // Read first: a clock may have a session emit.
      const at = timestamp(clock);
      tell(Object.freeze({ ...occurrence, sequence: ++last, endpointSequence: ++told, at }));
    },
    on(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
