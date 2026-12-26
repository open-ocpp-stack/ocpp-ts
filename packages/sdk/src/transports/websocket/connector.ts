// The station connector behind `connectWebSocket` (ADR 0016): its state, the
// handle that gives its current connection, its reconnection, and the
// identities of a station that one of its connectors holds until it is closed.
import type { Result } from "../../model/index.js";
import type { EndpointEvents } from "../../rpc/endpoint-events.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import type { Scheduler } from "../../rpc/ports.js";
import { closable, shutdown } from "./close.js";
import type { ConnectFailure, ConnectorState } from "./connect.js";
import type { OpenConnection, Opening } from "./open.js";
import { pinged } from "./ping-interval.js";
import type { WebSocketConfigurationError } from "./security.js";
import { stateMachine, transitions } from "./states.js";
import type { StateMachine } from "./states.js";

/**
 * What each state of a connector moves to. A failed attempt of a reconnection
 * waits again; `close` ends a connector in any state.
 */
export const connectorTransitions = transitions<ConnectorState>({
  connecting: ["connected", "reconnect-wait", "closed"],
  connected: ["reconnect-wait", "closed"],
  "reconnect-wait": ["connecting", "closed"],
  closed: [],
});

/** The connectors not closed of each station, by identity. */
const connectors = new WeakMap<object, Map<string, StateMachine<ConnectorState>>>();

/** The handle of a connector: its state, and its current connection. */
export interface ConnectorHandle {
  readonly state: ConnectorState;
  readonly connectionId: string;
  readonly session: unknown;
}

/**
 * One attempt, aborted by `signal`, whose connection has none of the `past`
 * ids (that of the last connection that opened), and of which `opening` is told before its events.
 */
export type Attempting = (
  signal: AbortSignal | undefined,
  past: ReadonlySet<string>,
  opening?: Opening,
) => Promise<Result<OpenConnection, HandshakeFailure | WebSocketConfigurationError>>;

/** How a connector connects again once its connection is lost. */
export interface Reconnection {
  readonly backoff: (attempt: number) => number;
  readonly events: EndpointEvents;
}

/** The delay `backoff` gives for `attempt`. @throws TypeError on one that is not a delay. */
function delayOf(backoff: (attempt: number) => number, attempt: number): number {
  const delay: unknown = backoff(attempt);
  if (typeof delay !== "number" || !Number.isFinite(delay) || delay < 0) {
    const given = typeof delay === "number" ? String(delay) : "no number";
    throw new TypeError(`The backoff gave ${given}, not a finite delay of at least 0`);
  }
  return delay;
}

/**
 * Starts the connector of `identity` for `station` with `attempt`, unless one
 * of that identity is not closed yet: that is an `invalid-state` failure, with
 * its state, and no attempt is made. A failed first attempt closes the
 * connector. The end of its connection closes it too, unless `reconnect` is
 * given and `close` did not end it: it then makes attempts after the delays of
 * the backoff until one opens. `close(handle)` closes its connection, cancels
 * the wait or aborts the attempt, and resolves once the connector is closed;
 * a connection is drained first, up to the `drain` of `close`;
 * it rejects with what the backoff, the scheduler or the ids threw when that
 * closed it.
 */
export function connectStation(
  station: object,
  identity: string,
  attempt: Attempting,
  options: {
    readonly signal?: AbortSignal | undefined;
    readonly reconnect?: Reconnection;
    /** That of the drain of `close` and of the waits of a reconnection. */
    readonly scheduler: Scheduler;
    /** Sets the interval of the pings of the connections still to open. */
    readonly pingInterval: (ms: number) => void;
  },
): Promise<Result<ConnectorHandle, ConnectFailure>> {
  let held = connectors.get(station);
  const existing = held?.get(identity);
  if (existing !== undefined) {
    return Promise.resolve({ ok: false, error: { kind: "invalid-state", state: existing.state } });
  }
  if (held === undefined) connectors.set(station, (held = new Map()));
  const of = held;
  const { reconnect } = options;
  const machine = stateMachine(connectorTransitions, "connecting");
  of.set(identity, machine);
  // The id of the last connection that opened, and of it only: a connector
  // that reconnects for years keeps no id of every connection it had.
  const past = new Set<string>();
  const remember = (connectionId: string): void => {
    past.clear();
    past.add(connectionId);
  };
  let closing = false;
  // What closed the connector other than `close`: `close` rejects with it.
  let failure: { readonly error: unknown } | undefined;
  // Cancels the wait, or aborts the attempt, of a reconnection.
  let stop: (() => void) | undefined;
  // The attempt of a reconnection, until the connector has handled it.
  let attempting: Promise<void> | undefined;

  const closed = (): void => {
    if (machine.state === "closed") return;
    machine.to("closed");
    of.delete(identity);
  };
  const fail = (error: unknown): void => {
    failure = { error };
    closed();
  };

  return attempt(options.signal, past).then(
    (attempted) => {
      if (!attempted.ok) {
        closed();
        return attempted;
      }
      let current = attempted.value;
      let session = current.session;

      const lost = (): void => {
        if (machine.state === "closed") return;
        if (closing || reconnect === undefined) return closed();
        schedule(reconnect, 1);
      };
      const take = (opened: OpenConnection): void => {
        current = opened;
        machine.to("connected");
        void opened.ended.then(lost);
      };
      // A reconnection takes its connection before its events are told: their
      // listeners read it from the handle, its session from `session-opened`.
      const opening = (): Opening => {
        let taken = false;
        return {
          opened(opened) {
            remember(opened.connectionId);
            // Unless `close` came during the attempt: `adopt` closes it.
            if (closing) return;
            taken = true;
            take(opened);
          },
          created(created) {
            if (taken) session = created;
          },
        };
      };
      // `opening` took the connection of the attempt, unless `close` came
      // during it: the connector then closes it.
      const adopt = (opened: OpenConnection): Promise<void> | void => {
        if (current === opened) return;
        current = opened;
        opened.close();
        return opened.ended.then(closed);
      };
      // What the backoff, the scheduler or the events throw closes the
      // connector, whose `close` rejects with it, and cancels the wait.
      const schedule = (given: Reconnection, number: number): void => {
        try {
          const delay = delayOf(given.backoff, number);
          machine.to("reconnect-wait");
          // Before the event: a listener may close the connector.
          stop = options.scheduler.schedule(delay, () => retry(given, number));
          given.events.report({ type: "reconnect-scheduled", attempt: number, delay, identity });
        } catch (error) {
          stop?.();
          stop = undefined;
          fail(error);
        }
      };
      const retry = (given: Reconnection, number: number): void => {
        machine.to("connecting");
        const controller = new AbortController();
        stop = () => controller.abort();
        // A session that fails to open is never registered (#264): the handle
        // then gives the previous session and connection again, together.
        const previous = { current, session };
        attempting = attempt(controller.signal, past, opening()).then(
          (outcome) => {
            stop = undefined;
            attempting = undefined;
            if (outcome.ok) return adopt(outcome.value);
            if (closing) return closed();
            schedule(given, number + 1);
          },
          (error: unknown) => {
            stop = undefined;
            attempting = undefined;
            ({ current, session } = previous);
            fail(error);
          },
        );
      };

      remember(current.connectionId);
      take(current);
      const handle: ConnectorHandle = Object.freeze({
        get state() {
          return machine.state;
        },
        get connectionId() {
          return current.connectionId;
        },
        get session() {
          return session;
        },
      });
      pinged(handle, (ms) => {
        options.pingInterval(ms);
        // An ended one ignores it.
        current.setPingInterval(ms);
      });
      closable(handle, async (drain) => {
        closing = true;
        if (machine.state === "connected") {
          // 1000 is implementation policy: OCPP names no close code.
          await shutdown(current, { drain, scheduler: options.scheduler, code: 1000 });
        } else if (machine.state === "reconnect-wait") {
          stop?.();
          closed();
        } else if (machine.state === "connecting") {
          stop?.();
          await attempting;
        }
        if (failure !== undefined) throw failure.error;
      });
      return { ok: true, value: handle };
    },
    (error: unknown) => {
      closed();
      throw error;
    },
  );
}
