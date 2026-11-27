// The station connector behind `connectWebSocket` (ADR 0016): its state, the
// handle that gives its current connection, and the identities of a station
// that one of its connectors holds until it is closed.
import type { Result } from "../../model/index.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { closable } from "./close.js";
import type { ConnectFailure, ConnectorState } from "./connect.js";
import type { OpenConnection } from "./open.js";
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
 * Starts the connector of `identity` for `station` with `attempt`, unless one
 * of that identity is not closed yet: that is an `invalid-state` failure, with
 * its state, and no attempt is made. A failed first attempt closes the
 * connector; so does the end of its connection. `close(handle)` closes its
 * connection and resolves once the connector is closed.
 */
export function connectStation(
  station: object,
  identity: string,
  attempt: () => Promise<Result<OpenConnection, HandshakeFailure>>,
): Promise<Result<ConnectorHandle, ConnectFailure>> {
  let held = connectors.get(station);
  const existing = held?.get(identity);
  if (existing !== undefined) {
    return Promise.resolve({ ok: false, error: { kind: "invalid-state", state: existing.state } });
  }
  if (held === undefined) connectors.set(station, (held = new Map()));
  const of = held;
  const machine = stateMachine(connectorTransitions, "connecting");
  of.set(identity, machine);
  const closed = (): void => {
    machine.to("closed");
    of.delete(identity);
  };
  return attempt().then(
    (attempted) => {
      if (!attempted.ok) {
        closed();
        return attempted;
      }
      const current = attempted.value;
      machine.to("connected");
      void current.ended.then(closed);
      const handle: ConnectorHandle = Object.freeze({
        get state() {
          return machine.state;
        },
        get connectionId() {
          return current.connectionId;
        },
        get session() {
          return current.session;
        },
      });
      closable(handle, async () => {
        current.close();
        await current.ended;
      });
      return { ok: true, value: handle };
    },
    (error: unknown) => {
      closed();
      throw error;
    },
  );
}
