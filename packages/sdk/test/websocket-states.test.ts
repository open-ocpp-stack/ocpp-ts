// The states of a station connector, of a connection and of a listener of the
// WebSocket transport (ADR 0016), as transition tables: every pair outside a
// table is a programmer error.
import { describe, expect, it } from "vite-plus/test";

import { connectorTransitions } from "../src/transports/websocket/connector.js";
import { listenerTransitions } from "../src/transports/websocket/listen.js";
import { connectionTransitions } from "../src/transports/websocket/open.js";
import { stateMachine } from "../src/transports/websocket/states.js";
import type { Transitions } from "../src/transports/websocket/states.js";

/** Every pair of states of `table` that it does not list. */
function forbidden<S extends string>(table: Transitions<S>): (readonly [S, S])[] {
  const states = Object.keys(table) as S[];
  return states.flatMap((from) =>
    states.filter((to) => !table[from].includes(to)).map((to) => [from, to] as const),
  );
}

describe("the transition tables", () => {
  it("lists the transitions of a station connector", () => {
    expect(connectorTransitions).toStrictEqual({
      connecting: ["connected", "reconnect-wait", "closed"],
      connected: ["reconnect-wait", "closed"],
      "reconnect-wait": ["connecting", "closed"],
      closed: [],
    });
  });

  it("lists the transitions of a connection", () => {
    expect(connectionTransitions).toStrictEqual({
      connecting: ["open", "failed"],
      open: ["closing", "closed"],
      closing: ["closed"],
      failed: [],
      closed: [],
    });
  });

  it("lists the transitions of a listener", () => {
    expect(listenerTransitions).toStrictEqual({
      listening: ["closing"],
      closing: ["closed"],
      closed: [],
    });
  });

  it("are frozen", () => {
    for (const table of [connectorTransitions, connectionTransitions, listenerTransitions]) {
      expect(Object.isFrozen(table)).toBe(true);
      for (const targets of Object.values<readonly string[]>(table)) {
        expect(Object.isFrozen(targets)).toBe(true);
      }
    }
  });
});

describe("stateMachine", () => {
  it("reconnects a connector any number of times, then closes it", () => {
    const connector = stateMachine(connectorTransitions, "connecting");
    connector.to("connected");
    for (let round = 0; round < 3; round += 1) {
      connector.to("reconnect-wait");
      connector.to("connecting");
      // A failed reconnection waits again.
      connector.to("reconnect-wait");
      connector.to("connecting");
      connector.to("connected");
    }
    connector.to("closed");
    expect(connector.state).toBe("closed");
  });

  it("closes a connection, or fails one that never opened", () => {
    const opened = stateMachine(connectionTransitions, "connecting");
    for (const next of ["open", "closing", "closed"] as const) opened.to(next);
    expect(opened.state).toBe("closed");
    const failed = stateMachine(connectionTransitions, "connecting");
    failed.to("failed");
    expect(failed.state).toBe("failed");
  });

  it.each([
    ["connector", connectorTransitions],
    ["connection", connectionTransitions],
    ["listener", listenerTransitions],
  ] as const)("throws on every transition a %s does not have", (_name, table) => {
    const pairs = forbidden<string>(table);
    expect(pairs.length).toBeGreaterThan(0);
    for (const [from, to] of pairs) {
      const machine = stateMachine<string>(table, from);
      expect(() => machine.to(to)).toThrow(`No transition from ${from} to ${to}`);
      expect(machine.state).toBe(from);
    }
  });

  it("has a state no one sets but through a transition", () => {
    const machine = stateMachine(listenerTransitions, "listening");
    expect(() => Object.assign(machine, { state: "closed" })).toThrow(TypeError);
    expect(machine.state).toBe("listening");
  });
});
