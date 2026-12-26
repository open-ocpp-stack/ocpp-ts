// The bounded shutdown of a station connector and of a listener (#27, contract
// §4): `close(target, { drain })` stops admitting, waits up to `drain` ms for
// the CALLs awaiting their reply and the handlers in flight, then closes the
// socket, 1000 for a connector and 1001 for the connections of a listener;
// the end of the connection settles the rest (ADR 0012). Over fake adapters
// on virtual time: once each scenario is over, no timer is left.
import { describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, onCall, send } from "../src/index.js";
import type { EndpointEvent, Middleware, QueueLimits } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { close, shutdown } from "../src/transports/websocket/close.js";
import type { SocketLimits } from "../src/transports/websocket/core/bridge.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ServerAdapter, UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type {
  AcceptedSocket,
  ClientSocket,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { WebSocketListenerLimits } from "../src/transports/websocket/listen.js";
import { openConnection } from "../src/transports/websocket/open.js";
import type { OpenConnection } from "../src/transports/websocket/open.js";
import { deferred } from "./rpc-integration-pair.js";
import { offer16, offer21, untyped } from "./session-peer.js";

const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "10" }] };
const noPing = { pingIntervalMs: 0 };

interface SocketOptions {
  readonly silent?: boolean;
  readonly held?: boolean;
  readonly untermable?: boolean;
  readonly pinging?: boolean;
  /** Bytes held unsent at first: then it does not tell when it wrote, and never drains. */
  readonly buffered?: number;
}

type Frame = readonly [type: number, messageId: string, ...rest: unknown[]];

/**
 * A socket that logs what this side does with it, in order: each text, each
 * close and terminate. Its peer answers a close unless `silent`; with `held`,
 * its writes complete only when `release` is called; with `untermable`, it has
 * no `terminate`, as a WHATWG `WebSocket`; with `pinging`, it has a `ping`
 * that its peer never answers; with `buffered`, it has no `sendWithCompletion`
 * and reports in `bufferedAmount` what it held and each text it took.
 */
function fakeSocket(protocol: string, options: SocketOptions = {}) {
  let peer: SocketListener | undefined;
  const log: string[] = [];
  const pending: (() => void)[] = [];
  const socket: ClientSocket & AcceptedSocket = {
    readyState: 1,
    protocol,
    connection: { path: "/CP1", header: () => undefined, peerCertificate: undefined },
    send: (text) => void log.push(text),
    sendWithCompletion(text, done) {
      log.push(text);
      if (options.held) pending.push(() => done());
      else done();
    },
    close(code) {
      log.push(`close ${code}`);
      if (!options.silent) queueMicrotask(() => peer?.close(code, true));
    },
    terminate() {
      log.push("terminate");
      queueMicrotask(() => peer?.close(1006, false));
    },
    listen: (listener) => void (peer = listener),
  };
  if (options.untermable) delete socket.terminate;
  if (options.buffered !== undefined) {
    let held = options.buffered;
    delete socket.sendWithCompletion;
    socket.send = (text) => {
      log.push(text);
      held += new TextEncoder().encode(text).length;
    };
    Object.defineProperty(socket, "bufferedAmount", { get: () => held });
  }
  if (options.pinging) socket.ping = () => void log.push("ping");
  const frames = () =>
    log.filter((entry) => entry.startsWith("[")).map((raw) => JSON.parse(raw) as Frame);
  return {
    socket,
    log,
    frames,
    receive: (frame: Frame) => peer?.text(JSON.stringify(frame)),
    /** The runtime ends the socket on its own. */
    giveUp: (code: number, clean: boolean) => peer?.close(code, clean),
    release: () => pending.splice(0).forEach((done) => done()),
  };
}

/** A station of `offer`, connected over a fake socket, with the limits of its queue and socket. */
async function station(
  offer: typeof offer16 | typeof offer21,
  socketOptions: SocketOptions = {},
  { queue, socketLimits }: { queue?: Partial<QueueLimits>; socketLimits?: SocketLimits } = {},
) {
  const time = createVirtualTime();
  const endpoint = createStation({ offers: [offer], ...time, ...(queue && { limits: queue }) });
  const told: EndpointEvent[] = [];
  endpointInternals(endpoint, "station").events.on((event) => told.push(event));
  let done: ((outcome: ClientOutcome) => void) | undefined;
  const client: ClientAdapter = {
    open(_url, _protocols, _limits, next) {
      done = next;
      return () => {};
    },
  };
  const connecting = connectWebSocket(endpoint, {
    url: "ws://h",
    identity: "CP1",
    client,
    limits: { ...noPing, ...socketLimits },
    reconnect: { backoff: () => 1000 },
  });
  const fake = fakeSocket(offer === offer16 ? "ocpp1.6" : "ocpp2.1", socketOptions);
  done?.({ kind: "open", socket: fake.socket });
  const result = await connecting;
  if (!result.ok) throw new Error("Not connected");
  const connection = result.value;
  const flush = () => time.advance(0);
  return { time, told, connection, session: connection.session as unknown, flush, ...fake };
}

/** What a CALL of the station resolves to, as it settles. */
function calling(session: unknown) {
  const outcomes: unknown[] = [];
  const promise = (untyped(call, session, "Heartbeat", {}) as Promise<unknown>).then((outcome) => {
    outcomes.push(outcome);
    return outcome;
  });
  return { promise, outcomes };
}

describe("closing a station connector", () => {
  it("closes at once with 1000 without drain: its CALL in flight is outcome-unknown", async () => {
    const { time, connection, session, log, frames, flush } = await station(offer16);
    const pending = calling(session);
    await flush();
    expect(frames()).toHaveLength(1);
    await close(connection);
    expect(log.at(-1)).toBe("close 1000");
    expect(await pending.promise).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
  });

  it("settles a CALL whose reply comes within the drain, then closes with 1000", async () => {
    const { time, connection, session, log, frames, receive, flush } = await station(offer16);
    const pending = calling(session);
    await flush();
    let closed = false;
    const closing = close(connection, { drain: 5000 }).then(() => (closed = true));
    await time.advance(1000);
    expect(log.some((entry) => entry.startsWith("close"))).toBe(false);
    expect(connection.state).toBe("connected");
    receive([3, frames()[0]?.[1] ?? "", heartbeat]);
    expect(await pending.promise).toMatchObject({ ok: true, value: heartbeat });
    await flush();
    expect(log.at(-1)).toBe("close 1000");
    await closing;
    expect(closed).toBe(true);
    // No reconnection: `close` ended the connector for good.
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
  });

  it("closes once the drain elapses: a reply that comes later is too late", async () => {
    const { time, connection, session, log, flush } = await station(offer16);
    const pending = calling(session);
    await flush();
    const closing = close(connection, { drain: 5000 });
    await time.advance(4999);
    expect(pending.outcomes).toStrictEqual([]);
    expect(log.some((entry) => entry.startsWith("close"))).toBe(false);
    await time.advance(1);
    await closing;
    expect(log.at(-1)).toBe("close 1000");
    expect(await pending.promise).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    expect(time.pending).toBe(0);
  });

  it("refuses a new CALL and a new SEND while it drains, without writing them", async () => {
    const { time, connection, session, frames, receive, flush } = await station(offer21);
    const pending = calling(session);
    await flush();
    const closing = close(connection, { drain: 5000 });
    const late = calling(session);
    const sent = untyped(send, session, "NotifyPeriodicEventStream", stream) as Promise<unknown>;
    const closedError = { ok: false, error: { kind: "closed" } };
    expect(await late.promise).toMatchObject(closedError);
    expect(await sent).toMatchObject(closedError);
    await flush();
    expect(frames()).toHaveLength(1);
    receive([3, frames()[0]?.[1] ?? "", heartbeat]);
    expect(await pending.promise).toMatchObject({ ok: true });
    await closing;
    expect(time.pending).toBe(0);
  });

  it("waits within the drain for a SEND being written", async () => {
    const { time, connection, session, log, flush, release } = await station(offer21, {
      held: true,
    });
    const sent = untyped(send, session, "NotifyPeriodicEventStream", stream) as Promise<unknown>;
    await flush();
    const closing = close(connection, { drain: 5000 });
    await time.advance(1000);
    expect(log.some((entry) => entry.startsWith("close"))).toBe(false);
    release();
    expect(await sent).toMatchObject({ ok: true, value: { taken: true } });
    await closing;
    expect(log.at(-1)).toBe("close 1000");
    expect(time.pending).toBe(0);
  });

  it("terminates a socket whose peer does not answer its close, after the handshake timeout", async () => {
    const { time, connection, log } = await station(offer16, { silent: true });
    let closed = false;
    const closing = close(connection).then(() => (closed = true));
    expect(log.at(-1)).toBe("close 1000");
    await time.advance(9999);
    expect(closed).toBe(false);
    await time.advance(1);
    await closing;
    expect(log.slice(-2)).toStrictEqual(["close 1000", "terminate"]);
    expect(time.pending).toBe(0);
  });

  it("ends a socket without terminate whose peer does not answer its close, after the handshake timeout", async () => {
    const { time, told, connection, log, giveUp } = await station(offer16, {
      silent: true,
      untermable: true,
    });
    let closed = false;
    const closing = close(connection).then(() => (closed = true));
    await time.advance(9999);
    expect(closed).toBe(false);
    await time.advance(1);
    expect(closed).toBe(true);
    await closing;
    expect(log.at(-1)).toBe("close 1000");
    const ends = () => told.filter((event) => event.type === "connection-closed");
    expect(ends()).toStrictEqual([
      expect.objectContaining({ code: 1006, clean: false, initiator: "local" }),
    ]);
    expect(told.filter((event) => event.type === "session-ended")).toHaveLength(1);
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
    // The runtime gives up later: nothing of that socket is told again.
    const count = told.length;
    giveUp(1006, false);
    await time.advance(0);
    expect(told).toHaveLength(count);
    expect(ends()).toHaveLength(1);
  });
});

/** A server adapter whose requests a test makes; `accept` gives a fake socket at once, or holds it. */
function fakeServer(socketOptions: SocketOptions = {}) {
  let upgrade: ((request: UpgradeRequest) => void) | undefined;
  const server: ServerAdapter = {
    listen(next) {
      upgrade = next;
      return () => {};
    },
  };
  const request = (path: string, hold = false) => {
    const fake = fakeSocket("ocpp1.6", socketOptions);
    const answers: string[] = [];
    let held: ((socket: AcceptedSocket) => void) | undefined;
    upgrade?.({
      connection: { path, header: () => undefined, peerCertificate: undefined },
      protocols: ["ocpp1.6"],
      accept(_protocol, next) {
        answers.push("accepted");
        if (hold) held = next;
        else next(fake.socket);
      },
      refuse: (status) => void answers.push(`refused ${status}`),
      abort: () => void answers.push("aborted"),
    });
    /** Completes a held handshake, as a runtime late on its abort would. */
    const complete = () => held?.(fake.socket);
    return { ...fake, answers, complete };
  };
  return { server, request };
}

/** A CSMS listening on a fake server, whose Heartbeat handler waits for `gate`. */
function csms(options: { limits?: WebSocketListenerLimits; socket?: SocketOptions } = {}) {
  const time = createVirtualTime();
  const gate = deferred();
  let bound = false;
  const bind: Middleware = (context, next) => {
    if (!bound) {
      bound = true;
      untyped(onCall, context.session, "Heartbeat", async () => {
        await gate.promise;
        return heartbeat;
      });
    }
    return next();
  };
  const endpoint = createCsms({
    offers: [offer16],
    ...time,
    ids: createSeededIds(1),
    middleware: [bind],
  });
  const told: EndpointEvent[] = [];
  endpointInternals(endpoint, "csms").events.on((event) => told.push(event));
  const fake = fakeServer(options.socket);
  const given: string[] = [];
  const sessions: unknown[] = [];
  const listener = listenWebSocket(endpoint, {
    server: fake.server,
    limits: options.limits ?? noPing,
    onConnection: ({ identity, session }) => {
      given.push(identity);
      sessions.push(session);
    },
  });
  const flush = () => time.advance(0);
  return { endpoint, time, told, listener, gate, flush, given, sessions, request: fake.request };
}

/** The events of the connection `id` after its `connection-closed`. */
const afterClosed = (told: readonly EndpointEvent[], id: string) =>
  told
    .slice(
      told.findIndex((event) => event.type === "connection-closed" && event.connectionId === id) +
        1,
    )
    .filter((event) => "connectionId" in event && event.connectionId === id);

describe("closing a listener", () => {
  it("aborts a handshake at once, lets a handler in flight answer within the drain, then closes with 1001", async () => {
    const { time, told, listener, gate, flush, request } = csms();
    const live = request("/CP1");
    await flush();
    live.receive([2, "in-1", "Heartbeat", {}]);
    await flush();
    const handshake = request("/CP2", true);
    const closing = close(listener, { drain: 5000 });
    expect(listener.state).toBe("closing");
    expect(handshake.answers).toStrictEqual(["accepted", "aborted"]);
    expect(told).toContainEqual(
      expect.objectContaining({
        type: "handshake-rejected",
        failure: { kind: "aborted" },
        identity: "CP2",
      }),
    );
    // A CALL that comes during the drain is handled, within the same bound.
    live.receive([2, "in-2", "Heartbeat", {}]);
    await time.advance(1000);
    expect(live.log.some((entry) => entry.startsWith("close"))).toBe(false);
    gate.resolve(undefined);
    await closing;
    expect(listener.state).toBe("closed");
    // The replies are written before the close frame.
    expect(live.log).toStrictEqual([
      JSON.stringify([3, "in-1", heartbeat]),
      JSON.stringify([3, "in-2", heartbeat]),
      "close 1001",
    ]);
    const closed = told.find((event) => event.type === "connection-closed");
    expect(closed).toMatchObject({ code: 1001, initiator: "local" });
    if (closed?.type !== "connection-closed") throw new Error("Not closed");
    expect(afterClosed(told, closed.connectionId)).toStrictEqual([]);
    // Nothing more once closed, whatever the runtime still tells.
    const count = told.length;
    live.receive([2, "in-3", "Heartbeat", {}]);
    await time.advance(60_000);
    expect(told).toHaveLength(count);
    expect(time.pending).toBe(0);
  });

  it("closes with 1001 once the drain elapses, its handler still running", async () => {
    const { time, told, listener, flush, request } = csms();
    const live = request("/CP1");
    await flush();
    live.receive([2, "in-1", "Heartbeat", {}]);
    await flush();
    const closing = close(listener, { drain: 2000 });
    await time.advance(1999);
    expect(live.log).toStrictEqual([]);
    await time.advance(1);
    await closing;
    expect(live.log).toStrictEqual(["close 1001"]);
    expect(told.find((event) => event.type === "connection-closed")).toMatchObject({ code: 1001 });
    expect(time.pending).toBe(0);
  });

  // #263: the 1009 close that refused a frame is bounded as a local close, from that close.
  it("settles within the handshake timeout of a 1009 close whose peer does not answer", async () => {
    const { time, told, listener, flush, request } = csms({
      limits: { pingIntervalMs: 0, maxFrameBytes: 8 },
      socket: { silent: true },
    });
    const live = request("/CP1");
    await flush();
    live.receive([2, "m1", "Heartbeat", {}]);
    await flush();
    expect(live.log).toStrictEqual(["close 1009"]);
    // The listener closes 4 s after the 1009 close: the bound keeps counting from the latter.
    await time.advance(4000);
    expect(live.log).toStrictEqual(["close 1009"]);
    let closed = false;
    const closing = close(listener).then(() => (closed = true));
    await time.advance(5999);
    expect(closed).toBe(false);
    await time.advance(1);
    expect(closed).toBe(true);
    await closing;
    expect(listener.state).toBe("closed");
    expect(live.log).toStrictEqual(["close 1009", "terminate"]);
    expect(told.filter((event) => event.type === "connection-closed")).toStrictEqual([
      expect.objectContaining({ code: 1009, clean: false, initiator: "limit" }),
    ]);
    expect(time.pending).toBe(0);
  });

  it("settles within the handshake timeout after a pong timeout on a socket without terminate", async () => {
    const { time, told, listener, flush, request } = csms({
      limits: { pingIntervalMs: 100, pongTimeoutMs: 30 },
      socket: { silent: true, untermable: true, pinging: true },
    });
    const live = request("/CP1");
    await flush();
    await time.advance(130);
    // 1006 is reserved: the wire only ever sees 1001.
    expect(live.log).toStrictEqual(["ping", "close 1001"]);
    let closed = false;
    const closing = close(listener).then(() => (closed = true));
    await time.advance(9999);
    expect(closed).toBe(false);
    await time.advance(1);
    expect(closed).toBe(true);
    await closing;
    expect(listener.state).toBe("closed");
    expect(live.log).toStrictEqual(["ping", "close 1001"]);
    const ends = () => told.filter((event) => event.type === "connection-closed");
    expect(ends()).toStrictEqual([
      expect.objectContaining({ code: 1006, clean: false, initiator: "network" }),
    ]);
    expect(told.filter((event) => event.type === "session-ended")).toHaveLength(1);
    expect(time.pending).toBe(0);
    // The runtime gives up later: nothing of that socket is told again.
    const count = told.length;
    live.giveUp(1006, false);
    await time.advance(0);
    expect(told).toHaveLength(count);
  });

  it("settles its CALL in flight and ends within the handshake timeout after a write timeout on a socket without terminate", async () => {
    const { time, told, listener, sessions, flush, request } = csms({
      limits: { pingIntervalMs: 0, writeTimeoutMs: 100 },
      socket: { held: true, silent: true, untermable: true },
    });
    const live = request("/CP1");
    await flush();
    const outcomes: unknown[] = [];
    const pending = (untyped(call, sessions[0], "ClearCache", {}) as Promise<unknown>).then(
      (outcome) => void outcomes.push(outcome),
    );
    await time.advance(99);
    expect(live.log.filter((entry) => entry.startsWith("close"))).toStrictEqual([]);
    expect(outcomes).toStrictEqual([]);
    await time.advance(1);
    await pending;
    // 1006 is reserved: the wire only ever sees 1001.
    expect(live.log.filter((entry) => !entry.startsWith("["))).toStrictEqual(["close 1001"]);
    expect(outcomes).toStrictEqual([
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ kind: "outcome-unknown", reason: "transport" }),
      }),
    ]);
    const ends = () => told.filter((event) => event.type === "connection-closed");
    let closed = false;
    const closing = close(listener).then(() => (closed = true));
    await time.advance(9999);
    expect(closed).toBe(false);
    expect(ends()).toStrictEqual([]);
    await time.advance(1);
    expect(closed).toBe(true);
    await closing;
    expect(ends()).toStrictEqual([
      expect.objectContaining({ code: 1006, clean: false, initiator: "limit" }),
    ]);
    expect(told.filter((event) => event.type === "session-ended")).toHaveLength(1);
    expect(listener.state).toBe("closed");
    expect(live.log.filter((entry) => !entry.startsWith("["))).toStrictEqual(["close 1001"]);
    expect(time.pending).toBe(0);
  });

  // `session-opened` is told before the listener has its connection back.
  it.each([0, 5000])(
    "from session-opened of a connection, with a drain of %i, closes it with 1001",
    async (drain) => {
      const { endpoint, time, told, listener, flush, request } = csms();
      let closing: Promise<void> | undefined;
      let closedFirst: boolean | undefined;
      endpointInternals(endpoint, "csms").events.on((event) => {
        if (event.type !== "session-opened" || closing !== undefined) return;
        closing = close(listener, { drain }).then(() => {
          closedFirst = told.some((told) => told.type === "connection-closed");
        });
      });
      const live = request("/CP1");
      await flush();
      await closing;
      expect(live.log).toStrictEqual(["close 1001"]);
      expect(closedFirst).toBe(true);
      expect(listener.state).toBe("closed");
      expect(time.pending).toBe(0);
    },
  );

  it("from connection-opened of a connection, closes it with 1001 and gives it to no onConnection", async () => {
    const { endpoint, time, listener, given, flush, request } = csms();
    let closing: Promise<void> | undefined;
    endpointInternals(endpoint, "csms").events.on((event) => {
      if (event.type === "connection-opened" && closing === undefined) closing = close(listener);
    });
    const live = request("/CP1");
    await flush();
    await closing;
    expect(given).toStrictEqual([]);
    expect(live.log).toStrictEqual(["close 1001"]);
    expect(listener.state).toBe("closed");
    expect(time.pending).toBe(0);
  });

  // #226: asked before the session exists, the drain still reaches it.
  it("drains the session of a connection whose drain is asked from connection-opened", async () => {
    const time = createVirtualTime();
    const endpoint = createCsms({ offers: [offer16], ...time, ids: createSeededIds(1) });
    const internals = endpointInternals(endpoint, "csms");
    const offer = internals.offers[0];
    if (offer === undefined) throw new Error("No offer");
    let connection: OpenConnection | undefined;
    let drained: Promise<void> | undefined;
    internals.events.on((event) => {
      if (event.type === "connection-opened") drained = connection?.drain();
    });
    const fake = fakeSocket("ocpp1.6");
    const opened = openConnection(internals, {
      role: "csms",
      offer,
      socket: fake.socket,
      identity: "CP1",
      limits: noPing,
      closeBoundMs: 10_000,
      opening: { opened: (given) => void (connection = given) },
    });
    expect(drained).toBeDefined();
    await drained;
    // The session takes no CALL of the application any more.
    const outcome = await untyped(call, opened.session, "GetConfiguration", {});
    expect(outcome).toMatchObject({ ok: false, error: { kind: "closed" } });
    expect(fake.frames()).toStrictEqual([]);
    opened.close();
    await opened.ended;
    expect(time.pending).toBe(0);
  });

  it("from session-opened of a connection, gives it to no onConnection", async () => {
    const { endpoint, time, listener, given, flush, request } = csms();
    let closing: Promise<void> | undefined;
    endpointInternals(endpoint, "csms").events.on((event) => {
      if (event.type === "session-opened" && closing === undefined) closing = close(listener);
    });
    const live = request("/CP1");
    await flush();
    await closing;
    expect(given).toStrictEqual([]);
    expect(live.log).toStrictEqual(["close 1001"]);
    expect(time.pending).toBe(0);
  });

  it("rejects a handshake that completes once it closes, and gives it to no onConnection", async () => {
    const { time, told, listener, given, flush, request } = csms();
    const handshake = request("/CP1", true);
    const closing = close(listener);
    handshake.complete();
    await flush();
    await closing;
    expect(given).toStrictEqual([]);
    expect(told.filter((event) => event.type === "handshake-rejected")).toStrictEqual([
      expect.objectContaining({ failure: { kind: "aborted" }, identity: "CP1" }),
    ]);
    expect(told.some((event) => event.type === "connection-opened")).toBe(false);
    // Its socket is closed, then terminated at once: the listener is closing.
    expect(handshake.log).toStrictEqual(["close 1000", "terminate"]);
    expect(time.pending).toBe(0);
  });

  it("closes its connections with 1001 at once without drain", async () => {
    const { time, listener, flush, request } = csms();
    const live = request("/CP1");
    await flush();
    await close(listener);
    expect(live.log).toStrictEqual(["close 1001"]);
    expect(time.pending).toBe(0);
  });
});

describe("the shutdown of a connection whose drain fails", () => {
  const failing = new Error("drain failed");
  it.each<[string, () => Promise<void>]>([
    [
      "throws",
      () => {
        throw failing;
      },
    ],
    ["rejects", () => Promise.reject(failing)],
  ])("closes it all the same when its drain %s, then rejects with that error", async (_, drain) => {
    const time = createVirtualTime();
    const codes: (number | undefined)[] = [];
    const connection: OpenConnection = {
      connectionId: "c1",
      state: "open",
      session: undefined,
      close: (code) => void codes.push(code),
      setPingInterval: () => {},
      drain,
      ended: Promise.resolve({ code: 1000, clean: true, initiator: "local" }),
    };
    const closing = shutdown(connection, { drain: 5000, scheduler: time.scheduler, code: 1000 });
    await expect(closing).rejects.toBe(failing);
    expect(codes).toStrictEqual([1000]);
    expect(time.pending).toBe(0);
  });
});

// The queue of a session bounds what waits to be written; maxBufferedBytes
// bounds what a socket that does not tell when it wrote holds unsent.
describe("a write beyond maxBufferedBytes, with the limits of the queue", () => {
  const limits = { queue: { maxMessages: 1, maxBytes: 4096 } };
  /** The events but those of the frames and of the messages queued, in short. */
  const short = (told: readonly EndpointEvent[]) =>
    told
      .filter(({ type }) => type !== "frame" && type !== "message-queued")
      .map((event) => ("bound" in event ? `${event.type} ${event.bound}` : event.type));

  it("is a transport limit that ends the connection, not a queue-full", async () => {
    // The queue takes both texts; the socket takes the CALL, empty, then holds it.
    const { told, connection, session, frames, flush, time } = await station(
      offer21,
      { buffered: 0 },
      { ...limits, socketLimits: { maxBufferedBytes: 1 } },
    );
    const pending = calling(session);
    await flush();
    expect(frames()).toHaveLength(1);
    const sent = untyped(send, session, "NotifyPeriodicEventStream", stream);
    await flush();
    expect(await sent).toMatchObject({
      ok: false,
      error: { kind: "transport", cause: { name: "NotTransmittedError" } },
    });
    expect(await pending.promise).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    expect(frames()).toHaveLength(1);
    expect(short(told)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "limit write",
      "unanswered-call",
      "session-ended",
      "connection-closed",
      "reconnect-scheduled",
    ]);
    expect(told.find(({ type }) => type === "connection-closed")).toMatchObject({
      code: 1006,
      clean: false,
      initiator: "limit",
    });
    await close(connection);
    expect(time.pending).toBe(0);
  });

  it("leaves queue-full as before when the socket is not the bound", async () => {
    // The first CALL awaits its reply, the second waits, the third has no room.
    const { told, connection, session, frames, flush, time } = await station(
      offer21,
      { buffered: 0 },
      limits,
    );
    calling(session);
    calling(session);
    const third = calling(session);
    await flush();
    expect(await third.promise).toStrictEqual({ ok: false, error: { kind: "queue-full" } });
    expect(frames()).toHaveLength(1);
    expect(short(told)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "queue-full messages",
    ]);
    await close(connection);
    expect(time.pending).toBe(0);
  });

  it("refuses with queue-full what the session holds back, and with the socket what reaches it", async () => {
    // Both bounds armed: the socket holds the first CALL, the second CALL fills
    // the queue of the CALLs. The SEND does not wait behind them: it reaches the socket.
    const { told, connection, session, frames, flush, time } = await station(
      offer21,
      { buffered: 0 },
      { ...limits, socketLimits: { maxBufferedBytes: 1 } },
    );
    const first = calling(session);
    const second = calling(session);
    const third = calling(session);
    await flush();
    expect(await third.promise).toStrictEqual({ ok: false, error: { kind: "queue-full" } });
    expect(first.outcomes).toStrictEqual([]);
    expect(second.outcomes).toStrictEqual([]);
    expect(frames()).toHaveLength(1);
    expect(short(told)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "queue-full messages",
    ]);

    const sent = untyped(send, session, "NotifyPeriodicEventStream", stream);
    await flush();
    expect(await sent).toMatchObject({
      ok: false,
      error: { kind: "transport", cause: { name: "NotTransmittedError" } },
    });
    expect(await sent).not.toMatchObject({ error: { kind: "queue-full" } });
    expect(await first.promise).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    expect(await second.promise).toMatchObject({ ok: false });
    expect(await second.promise).not.toMatchObject({ error: { kind: "queue-full" } });
    expect(frames()).toHaveLength(1);
    expect(short(told)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "queue-full messages",
      "limit write",
      "unanswered-call",
      "unanswered-call",
      "session-ended",
      "connection-closed",
      "reconnect-scheduled",
    ]);
    expect(told.find(({ type }) => type === "connection-closed")).toMatchObject({
      initiator: "limit",
    });
    await close(connection);
    expect(time.pending).toBe(0);
  });
});

describe("the options of close", () => {
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, "10"])(
    "refuses a drain of %s",
    async (drain) => {
      const { listener } = csms();
      expect(() => untyped(close, listener, { drain })).toThrow(TypeError);
      await close(listener);
    },
  );

  it("gives the same promise to every call, whose options are those of the first", async () => {
    const { time, listener, flush, request } = csms();
    const live = request("/CP1");
    await flush();
    live.receive([2, "in-1", "Heartbeat", {}]);
    await flush();
    const first = close(listener, { drain: 1000 });
    expect(close(listener, { drain: 0 })).toBe(first);
    expect(live.log).toStrictEqual([]);
    await time.advance(1000);
    await first;
    expect(live.log).toStrictEqual(["close 1001"]);
  });
});
