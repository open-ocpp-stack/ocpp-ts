// The events of an endpoint before and after its sessions (ADR 0016): refused
// handshakes, connections opened and closed, limits, numbered with the sessions.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type {
  Clock,
  EndpointEvent,
  IdGenerator,
  Middleware,
  NegotiatedSession,
  Role,
  Transport,
  TransportListener,
} from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createEndpointEvents } from "../src/rpc/endpoint-events.js";
import { openSession } from "../src/rpc/session.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { createMemoryLink } from "../src/transports/memory.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import { retryBackOff } from "../src/transports/websocket/backoff.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { bridgeSocket } from "../src/transports/websocket/core/bridge.js";
import type { Socket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";
import { offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const noPing = { pingIntervalMs: 0 };
const now = "2026-01-01T00:00:00Z";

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

function setup(ids: IdGenerator = createSeededIds(1), clock?: Clock) {
  const time = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });
  const events = createEndpointEvents(clock ?? time.clock, ids);
  const told: EndpointEvent[] = [];
  return { time, events, told, record: () => events.on((event) => told.push(event)) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("what an endpoint reports of its connections", () => {
  it("is numbered with its sessions and dated, even with no listener", () => {
    const { events, told, record } = setup();
    events.report({ type: "handshake-rejected", failure: { kind: "subprotocol-absent" } });
    record();
    events.report({
      type: "connection-opened",
      connectionId: "c1",
      identity: "CP1",
      compression: "none",
    });
    const opened = events.open({ connectionId: "c1", identity: "CP1" });
    opened.announce();
    opened.end("peer");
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
      compression: "none",
      sequence: 2,
      endpointSequence: 2,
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
        endpointSequence: 1,
        at: "2026-01-01T00:00:00.000Z",
      },
      {
        type: "handshake-rejected",
        failure: { kind: "limit", bound: "connections" },
        identity: "CP1",
        sequence: 2,
        endpointSequence: 2,
        at: "2026-01-01T00:00:00.000Z",
      },
    ]);
  });

  it("tells nothing of a connection after it closed", () => {
    const { events, told, record } = setup();
    record();
    events.report({
      type: "connection-opened",
      connectionId: "c1",
      identity: "CP1",
      compression: "none",
    });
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

describe("the endpointSequence of an event", () => {
  const frame = (sequence: number, messageId: string) =>
    ({
      type: "frame",
      direction: "incoming",
      messageType: 2,
      messageId,
      sequence,
      at: now,
    }) as const;

  it("numbers every event of the endpoint from 1, across interleaved connections", () => {
    const { events, told, record } = setup();
    record();
    events.report({
      type: "connection-opened",
      connectionId: "c1",
      identity: "CP1",
      compression: "none",
    });
    const one = events.open({ connectionId: "c1", identity: "CP1" });
    one.announce();
    events.report({
      type: "connection-opened",
      connectionId: "c2",
      identity: "CP2",
      compression: "none",
    });
    const two = events.open({ connectionId: "c2", identity: "CP2" });
    two.announce();
    one.forward(frame(1, "a1"));
    two.forward(frame(1, "b1"));
    one.forward(frame(2, "a2"));
    // Whatever its bound: a limit is numbered like the rest.
    events.report({ type: "limit", bound: "handshakes" });
    two.end("peer");
    one.end("local");

    expect(told.map(({ type, endpointSequence }) => [type, endpointSequence])).toStrictEqual([
      ["connection-opened", 1],
      ["session-opened", 2],
      ["connection-opened", 3],
      ["session-opened", 4],
      ["frame", 5],
      ["frame", 6],
      ["frame", 7],
      ["limit", 8],
      ["session-ended", 9],
      ["session-ended", 10],
    ]);
    // `sequence` keeps its meaning: a forwarded event keeps that of its session.
    expect(told.map(({ sequence }) => sequence)).toStrictEqual([1, 2, 3, 4, 1, 1, 2, 5, 6, 7]);
    expect(Object.isFrozen(told[4])).toBe(true);
  });

  it("is taken by no event forwarded with no listener", () => {
    const { events, told, record } = setup();
    const opened = events.open({ connectionId: "c1", identity: "CP1" });
    opened.announce();
    opened.forward(frame(1, "dropped"));
    const off = record();
    opened.forward(frame(2, "m2"));
    off();
    opened.forward(frame(3, "dropped"));
    record();
    opened.forward(frame(4, "m4"));
    opened.end("peer");

    expect(told.map(({ type, endpointSequence }) => [type, endpointSequence])).toStrictEqual([
      ["frame", 2],
      ["frame", 3],
      ["session-ended", 4],
    ]);
  });

  it("is taken when an event is told, and a held event keeps it", () => {
    const { events, told, record } = setup();
    record();
    const first = events.open({ connectionId: "c1", identity: "CP1" });
    first.forward(frame(1, "a1"));
    // Told while the first session is held: numbered now, delivered after it.
    events.report({ type: "limit", bound: "handshakes" });
    const second = events.open({ connectionId: "c2", identity: "CP2" });
    second.forward(frame(1, "b1"));
    expect(told).toStrictEqual([]);
    second.announce();
    expect(told).toStrictEqual([]);
    first.announce();

    expect(told.map(({ type, endpointSequence }) => [type, endpointSequence])).toStrictEqual([
      ["session-opened", 1],
      ["frame", 2],
      ["limit", 3],
      ["session-opened", 4],
      ["frame", 5],
    ]);
  });

  it("follows the order of delivery when the clock tells an event while one is dated", () => {
    // Reading the date runs `reenter` once, as a clock that has a session emit.
    let reenter: (() => void) | undefined;
    const clock: Clock = {
      now: () => 0,
      date() {
        const run = reenter;
        reenter = undefined;
        run?.();
        return new Date(now);
      },
    };
    const { events, told, record } = setup(createSeededIds(1), clock);
    record();
    const one = events.open({ connectionId: "c1", identity: "CP1" });
    one.announce();
    // While a session-opened is dated.
    reenter = () => one.forward(frame(1, "a1"));
    const two = events.open({ connectionId: "c2", identity: "CP2" });
    two.announce();
    // While a report is dated.
    reenter = () => one.forward(frame(2, "a2"));
    events.report({ type: "limit", bound: "handshakes" });
    // While a session-ended is dated.
    reenter = () => two.forward(frame(1, "b1"));
    one.end("peer");

    expect(told.map(({ type, endpointSequence }) => [type, endpointSequence])).toStrictEqual([
      ["session-opened", 1],
      ["frame", 2],
      ["session-opened", 3],
      ["frame", 4],
      ["limit", 5],
      ["frame", 6],
      ["session-ended", 7],
    ]);
  });

  it("follows the order of delivery when a listener tells an event while it is told one", () => {
    const { events, told, record } = setup();
    record();
    let reported = false;
    events.on((event) => {
      if (reported || event.type !== "session-opened") return;
      reported = true;
      events.report({ type: "limit", bound: "handshakes" });
    });
    const opened = events.open({ connectionId: "c1", identity: "CP1" });
    opened.announce();
    opened.forward(frame(1, "a1"));
    opened.end("peer");

    expect(told.map(({ type, endpointSequence }) => [type, endpointSequence])).toStrictEqual([
      ["session-opened", 1],
      ["limit", 2],
      ["frame", 3],
      ["session-ended", 4],
    ]);
  });
});

describe("the id of a connection", () => {
  it("is held from connection-opened to connection-closed, not only by its session", () => {
    const repeated = createSeededIds(3).next();
    const [one, two] = [createSeededIds(4).next(), createSeededIds(5).next()];
    const { events } = setup(scripted(repeated, repeated, one, repeated, two, repeated));
    expect(events.connectionId()).toBe(repeated);
    events.report({
      type: "connection-opened",
      connectionId: repeated,
      identity: "CP1",
      compression: "none",
    });
    // Before its session opened.
    expect(events.connectionId()).toBe(one);
    const opened = events.open({ connectionId: repeated, identity: "CP1" });
    opened.announce();
    opened.end("local");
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
    events.report({ type: "connection-opened", connectionId, identity, compression: "none" });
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

describe("a session that fails to open", () => {
  /** A transport whose `subscribe` throws `error`, after `before` has used the listener. */
  const faulty = (error: Error, before?: (listener: TransportListener) => void): Transport => ({
    write: () => Promise.resolve(),
    subscribe(listener) {
      before?.(listener);
      throw error;
    },
    close: () => {},
  });

  /** What `run` throws. */
  const thrown = (run: () => unknown): unknown => {
    try {
      run();
    } catch (error) {
      return error;
    }
    throw new Error("Expected a throw");
  };

  it("is ended by this side, after the events held for it, and its error reaches the caller", async () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const error = new Error("Faulty");
    const transport = faulty(error, (listener) => listener.message('[2,"m1","Heartbeat",{}]'));

    // The same error, not a copy or a wrapper.
    expect(thrown(() => openOn(csms, "csms", transport))).toBe(error);
    await settle();

    const types = told.map(({ type }) => type);
    expect(types[0]).toBe("session-opened");
    expect(types[1]).toBe("frame");
    expect(told[1]).toMatchObject({ direction: "incoming", messageId: "m1" });
    expect(types.at(-1)).toBe("session-ended");
    expect(types.filter((type) => type === "session-ended")).toHaveLength(1);
    expect(told.at(-1)).toMatchObject({ initiator: "local" });
    const { connectionId } = told[0] as EndpointEvent & { readonly connectionId: string };
    for (const event of told) expect(event).toMatchObject({ connectionId, identity: "CP1" });
  });

  it("releases its connection id: the ids may give it again, and a later open succeeds", async () => {
    // Always the same id: one still live would be refused.
    const ids: IdGenerator = { next: () => "c1" };
    const csms = createCsms({ offers: [offer16], ids });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const errors = [new Error("Faulty 1"), new Error("Faulty 2"), new Error("Faulty 3")];

    for (const error of errors) {
      expect(thrown(() => openOn(csms, "csms", faulty(error)))).toBe(error);
    }
    const link = createMemoryLink();
    openOn(csms, "csms", link.csms);
    await settle();

    expect(told.map(({ type }) => type)).toStrictEqual([
      ...errors.flatMap(() => ["session-opened", "session-ended"]),
      "session-opened",
    ]);
    for (const event of told) expect(event).toMatchObject({ connectionId: "c1" });
  });

  it("releases the history of its identity, which identities disconnected later push out", () => {
    const csms = createCsms({ offers: [offer16] });
    const { historyOf } = endpointInternals(csms, "csms");
    // The history of CP1, disconnected first.
    const first = historyOf("CP1");
    first.release();

    expect(() => openOn(csms, "csms", faulty(new Error("Faulty")))).toThrow("Faulty");
    // Enough identities disconnected after it to push its history out, once released.
    for (let index = 0; index <= 1024; index += 1) historyOf(`other-${index}`).release();

    expect(historyOf("CP1").history).not.toBe(first.history);
  });

  it("ends once when its transport has ended it before throwing", () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const error = new Error("Faulty");
    let released = 0;

    const transport = faulty(error, (listener) => listener.closed(new Error("Gone")));
    expect(thrown(() => openOn(csms, "csms", transport, undefined, () => released++))).toBe(error);

    // The first end stands: that of the transport, whose initiator is the peer here.
    expect(told.map(({ type }) => type)).toStrictEqual(["session-opened", "session-ended"]);
    expect(told[1]).toMatchObject({ initiator: "peer" });
    expect(released).toBe(1);
  });

  it("keeps its error over that of the release of its history, and still tells its end", () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const error = new Error("Faulty");
    const release = () => {
      throw new Error("Release failed");
    };

    expect(thrown(() => openOn(csms, "csms", faulty(error), undefined, release))).toBe(error);

    expect(told.map(({ type }) => type)).toStrictEqual(["session-opened", "session-ended"]);
    expect(told[1]).toMatchObject({ initiator: "local" });
  });
});

/** Opens a session of `endpoint` on `transport`, as a transport does once connected. */
function openOn(
  endpoint: object,
  role: Role,
  transport: Transport,
  created?: (session: NegotiatedSession) => void,
  /** Called with the release of the history, when the session ends. */
  released?: () => void,
): NegotiatedSession {
  const internals = endpointInternals(endpoint, role);
  const identity = "CP1";
  const history = internals.historyOf(identity);
  const release = () => {
    released?.();
    history.release();
  };
  const offer = internals.offers[0];
  if (offer === undefined) throw new Error("No offer");
  return openSession({
    ...(created !== undefined && { created }),
    offer,
    binding: "json",
    role,
    clock: internals.clock,
    scheduler: internals.scheduler,
    ids: internals.ids,
    limits: internals.limits,
    deadlines: internals.deadlines,
    history: history.history,
    ended: release,
    middleware: internals.middleware,
    handlers: internals.handlers,
    orphans: internals.orphansOf(identity),
    identity,
    transport,
    endpoint: {
      events: internals.events,
      connectionId: internals.events.connectionId(),
      initiator: () => "peer",
    },
  });
}

/** Calls `action` on `session` at once, and keeps what the call returned or threw. */
function callNow(session: unknown, action: string, kept: unknown[]): void {
  try {
    kept.push(untyped(call, session, action, {}));
  } catch (error) {
    kept.push(error);
  }
}

describe("a listener of session-opened", () => {
  it("calls the session it is told about, over the memory link", async () => {
    const station = createStation({ offers: [offer16] });
    const csms = createCsms({ offers: [offer16] });
    const link = createMemoryLink();
    const answering = openOn(station, "station", link.station);
    untyped(onCall, answering, "ClearCache", () => ({ status: "Accepted" }));
    let session: unknown;
    const kept: unknown[] = [];
    onEvent(csms, "session-opened", () => callNow(session, "ClearCache", kept));
    openOn(csms, "csms", link.csms, (created) => (session = created));

    expect(kept).toHaveLength(1);
    expect(kept[0]).toBeInstanceOf(Promise);
    expect(await kept[0]).toStrictEqual({ ok: true, value: { status: "Accepted" } });
  });

  it("opens a second session of its endpoint, both numbered in order and callable", async () => {
    const station = createStation({ offers: [offer16] });
    const csms = createCsms({ offers: [offer16] });
    const { events } = endpointInternals(csms, "csms");
    const told: EndpointEvent[] = [];
    events.on((event) => told.push(event));
    const links = [createMemoryLink(), createMemoryLink()] as const;
    for (const link of links) {
      untyped(onCall, openOn(station, "station", link.station), "ClearCache", () => ({
        status: "Accepted",
      }));
    }
    const sessions: unknown[] = [];
    const kept: unknown[] = [];
    onEvent(csms, "session-opened", () => {
      // Each session is called from its own session-opened.
      callNow(sessions[kept.length], "ClearCache", kept);
      if (sessions.length === 1) openOn(csms, "csms", links[1].csms, (s) => sessions.push(s));
    });
    openOn(csms, "csms", links[0].csms, (s) => sessions.push(s));

    expect(kept).toHaveLength(2);
    for (const outcome of kept) {
      expect(await outcome).toStrictEqual({ ok: true, value: { status: "Accepted" } });
    }
    for (const link of links) link.disconnect();
    await until(() => told.filter(({ type }) => type === "session-ended").length === 2, 1000);
    events.report({ type: "limit", bound: "handshakes" });

    const numbered = told.filter(({ type }) =>
      ["session-opened", "session-ended", "limit"].includes(type),
    );
    expect(numbered.map(({ type }) => type)).toStrictEqual([
      "session-opened",
      "session-opened",
      "session-ended",
      "session-ended",
      "limit",
    ]);
    const sequences = numbered.map(({ sequence }) => sequence);
    expect(sequences).toStrictEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(sequences).size).toBe(sequences.length);
    const ids = new Set(
      told.flatMap((event) => ("connectionId" in event ? [event.connectionId] : [])),
    );
    expect(ids.size).toBe(2);
    for (const id of ids) {
      const own = told.filter((event) => "connectionId" in event && event.connectionId === id);
      expect(own[0]?.type).toBe("session-opened");
      expect(own.filter(({ type }) => type === "session-opened")).toHaveLength(1);
      expect(own.length).toBeGreaterThan(2);
    }
  });

  it("gets the events of a frame delivered at once after it, and none before", () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const kept: unknown[] = [];
    let session: unknown;
    onEvent(csms, "session-opened", () => callNow(session, "ClearCache", kept));
    // Delivers a frame and its end inside `subscribe`, which the port allows.
    const transport: Transport = {
      write: () => Promise.resolve(),
      subscribe(listener) {
        listener.message('[2,"m1","Heartbeat",{}]');
        listener.closed(new Error("Gone"));
      },
      close: () => {},
    };
    openOn(csms, "csms", transport, (created) => (session = created));

    // Held until session-opened, not lost: the frame read, its answer queued,
    // then the end.
    expect(told.map(({ type }) => type)).toStrictEqual([
      "session-opened",
      "frame",
      "message-queued",
      "session-ended",
    ]);
    expect(told[1]).toMatchObject({ direction: "incoming", messageId: "m1" });
    expect(told[2]).toMatchObject({ messageId: "m1" });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toBeInstanceOf(Promise);
  });

  it("is told, then ended, when the session fails to open, and holds nothing after", () => {
    const csms = createCsms({ offers: [offer16] });
    const { events } = endpointInternals(csms, "csms");
    const told: EndpointEvent[] = [];
    events.on((event) => told.push(event));
    const failing: Transport = {
      write: () => Promise.resolve(),
      subscribe() {
        throw new Error("Faulty");
      },
      close: () => {},
    };
    expect(() => openOn(csms, "csms", failing)).toThrow("Faulty");
    events.report({ type: "limit", bound: "handshakes" });

    // #253: every session-opened has its session-ended, here at once.
    expect(told.map(({ type }) => type)).toStrictEqual([
      "session-opened",
      "session-ended",
      "limit",
    ]);
  });

  it("calls the session of a reconnection, over the WebSocket loopback", async () => {
    const { http, server, url } = await loopback();
    // Each session of the CSMS answers Heartbeat.
    const answered = new WeakSet<object>();
    const answer: Middleware = (context, next) => {
      if (!answered.has(context.session)) {
        answered.add(context.session);
        untyped(onCall, context.session, "Heartbeat", () => ({ currentTime: now }));
      }
      return next();
    };
    const csms = createCsms({ offers: [offer16], middleware: [answer] });
    const first = listenWebSocket(csms, { server, limits: noPing });
    later(() => close(first));
    const station = createStation({ offers: [offer16] });
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: wsClient(WebSocket),
        limits: { ...noPing, handshakeTimeoutMs: 200 },
        reconnect: { backoff: retryBackOff({ waitMinimum: 20, randomRange: 0, repeatTimes: 5 }) },
      }),
    );
    later(() => close(connection));
    const lost = connection.connectionId;
    const kept: unknown[] = [];
    onEvent(station, "session-opened", ({ connectionId }) => {
      if (connectionId !== lost) callNow(connection.session, "Heartbeat", kept);
    });

    await close(first);
    const second = listenWebSocket(csms, {
      server: wsServerAdapter(WebSocketServer, http),
      limits: noPing,
    });
    later(() => close(second));
    await until(() => kept.length === 1, 2000);

    expect(kept[0]).toBeInstanceOf(Promise);
    expect(await kept[0]).toStrictEqual({ ok: true, value: { currentTime: now } });
  });
});
