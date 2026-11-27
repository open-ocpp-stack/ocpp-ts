// The events of an endpoint before and after its sessions (ADR 0016): refused
// handshakes, connections opened and closed, limits, numbered with the sessions.
import { describe, expect, it } from "vite-plus/test";

import { createCsms } from "../src/index.js";
import type { EndpointEvent, IdGenerator } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createEndpointEvents } from "../src/rpc/endpoint-events.js";
import { openSession } from "../src/rpc/session.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { bridgeSocket } from "../src/transports/websocket/core/bridge.js";
import type { Socket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { offer16 } from "./session-peer.js";

/** Gives `given` in order, then fails the test. */
function scripted(...given: string[]): IdGenerator {
  return {
    next() {
      const id = given.shift();
      if (id === undefined) throw new Error("No id left");
      return id;
    },
  };
}

function setup(ids: IdGenerator = createSeededIds(1)) {
  const time = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });
  const events = createEndpointEvents(time.clock, ids);
  const told: EndpointEvent[] = [];
  return { time, events, told, record: () => events.on((event) => told.push(event)) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("what an endpoint reports of its connections", () => {
  it("is numbered with its sessions and dated, even with no listener", () => {
    const { events, told, record } = setup();
    events.report({ type: "handshake-rejected", failure: { kind: "subprotocol-absent" } });
    record();
    events.report({ type: "connection-opened", connectionId: "c1", identity: "CP1" });
    events.open({ connectionId: "c1", identity: "CP1" }).end("peer");
    events.report({
      type: "connection-closed",
      connectionId: "c1",
      identity: "CP1",
      code: 1000,
      clean: true,
      initiator: "peer",
    });
    events.report({ type: "limit", bound: "handshakes" });
    expect(told.map(({ type, sequence }) => [type, sequence])).toStrictEqual([
      ["connection-opened", 2],
      ["session-opened", 3],
      ["session-ended", 4],
      ["connection-closed", 5],
      ["limit", 6],
    ]);
    expect(told[0]).toStrictEqual({
      type: "connection-opened",
      connectionId: "c1",
      identity: "CP1",
      sequence: 2,
      at: "2026-01-01T00:00:00.000Z",
    });
    expect(Object.isFrozen(told[0])).toBe(true);
  });

  it("tells a refused handshake with no connection", () => {
    const { events, told, record } = setup();
    record();
    events.report({
      type: "handshake-rejected",
      failure: { kind: "identity", reason: "too-long" },
    });
    events.report({
      type: "handshake-rejected",
      failure: { kind: "limit", bound: "connections" },
      identity: "CP1",
    });
    expect(told).toStrictEqual([
      {
        type: "handshake-rejected",
        failure: { kind: "identity", reason: "too-long" },
        sequence: 1,
        at: "2026-01-01T00:00:00.000Z",
      },
      {
        type: "handshake-rejected",
        failure: { kind: "limit", bound: "connections" },
        identity: "CP1",
        sequence: 2,
        at: "2026-01-01T00:00:00.000Z",
      },
    ]);
  });

  it("tells nothing of a connection after it closed", () => {
    const { events, told, record } = setup();
    record();
    events.report({ type: "connection-opened", connectionId: "c1", identity: "CP1" });
    const closed = {
      type: "connection-closed",
      connectionId: "c1",
      identity: "CP1",
      code: 1009,
      clean: true,
      initiator: "limit",
    } as const;
    events.report(closed);
    events.report({ type: "limit", bound: "frame-bytes", connectionId: "c1", identity: "CP1" });
    events.report(closed);
    events.report({ type: "limit", bound: "handshakes" });
    expect(told.map(({ type, sequence }) => [type, sequence])).toStrictEqual([
      ["connection-opened", 1],
      ["connection-closed", 2],
      ["limit", 3],
    ]);
  });
});

describe("the id of a connection", () => {
  it("is held from connection-opened to connection-closed, not only by its session", () => {
    const repeated = createSeededIds(3).next();
    const [one, two] = [createSeededIds(4).next(), createSeededIds(5).next()];
    const { events } = setup(scripted(repeated, repeated, one, repeated, two, repeated));
    expect(events.connectionId()).toBe(repeated);
    events.report({ type: "connection-opened", connectionId: repeated, identity: "CP1" });
    // Before its session opened.
    expect(events.connectionId()).toBe(one);
    events.open({ connectionId: repeated, identity: "CP1" }).end("local");
    // After its session ended.
    expect(events.connectionId()).toBe(two);
    events.report({
      type: "connection-closed",
      connectionId: repeated,
      identity: "CP1",
      code: 1000,
      clean: true,
      initiator: "local",
    });
    expect(events.connectionId()).toBe(repeated);
  });
});

/** A socket under the control of a test. */
function fake(): Socket & { readonly peer: SocketListener; readonly sent: string[] } {
  let peer: SocketListener | undefined;
  const sent: string[] = [];
  return {
    readyState: 1,
    sent,
    get peer() {
      if (peer === undefined) throw new Error("Nothing listens");
      return peer;
    },
    send: (text) => void sent.push(text),
    close: () => {},
    listen(listener) {
      peer = listener;
    },
  };
}

describe("a session over a WebSocket", () => {
  it("tells its connection around its session, and a frame of the handshake after it opened", async () => {
    const csms = createCsms({ offers: [offer16], ids: createSeededIds(7) });
    const internals = endpointInternals(csms, "csms");
    const { events } = internals;
    const told: EndpointEvent[] = [];
    events.on((event) => told.push(event));

    // What a CSMS transport does once the handshake is accepted.
    const identity = "CP1";
    const connectionId = events.connectionId();
    const socket = fake();
    const transport = bridgeSocket(socket, {
      scheduler: internals.scheduler,
      limits: { pingIntervalMs: 0 },
      ended: ({ code, clean, initiator }) =>
        events.report({
          type: "connection-closed",
          connectionId,
          identity,
          code,
          clean,
          initiator,
        }),
    });
    // Arrives while the session is not open yet.
    socket.peer.text('[2,"m1","Heartbeat",{}]');
    events.report({ type: "connection-opened", connectionId, identity });
    const { history, release } = internals.historyOf(identity);
    const offer = internals.offers[0];
    if (offer === undefined) throw new Error("No offer");
    openSession({
      offer,
      binding: "json",
      role: "csms",
      clock: internals.clock,
      scheduler: internals.scheduler,
      ids: internals.ids,
      limits: internals.limits,
      deadlines: internals.deadlines,
      history,
      ended: release,
      middleware: internals.middleware,
      handlers: internals.handlers,
      orphans: internals.orphansOf(identity),
      identity,
      transport,
      endpoint: { events, connectionId, initiator: () => "peer" },
    });
    await settle();
    socket.peer.close(1000, true);
    await settle();

    const types = told.map(({ type }) => type);
    expect(types.slice(0, 3)).toStrictEqual(["connection-opened", "session-opened", "frame"]);
    expect(told[2]).toMatchObject({ direction: "incoming", messageId: "m1", connectionId });
    expect(types.slice(-2)).toStrictEqual(["session-ended", "connection-closed"]);
    expect(told.at(-1)).toMatchObject({ code: 1000, clean: true, initiator: "peer" });
    for (const event of told) expect(event).toMatchObject({ connectionId, identity });
  });
});
