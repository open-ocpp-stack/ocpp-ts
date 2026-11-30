// What a reconnection does with the liveness check and with the calls of the
// lost connection (ADR 0012, ADR 0016, T105): a pong that does not come ends
// the connection as the network, which a connector with `reconnect` connects
// again; the calls of the ended session settle there and are never written on
// the next connection. Over a fake client adapter on virtual time.
import { describe, expect, it } from "vite-plus/test";

import { call, createStation, send } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ClientSocket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { WebSocketClientLimits } from "../src/transports/websocket/connect.js";
import { offer16, offer21, untyped } from "./session-peer.js";

type Offer = typeof offer16 | typeof offer21;
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "10" }] };

/**
 * A socket the server opened, whose peer never answers a ping, and which keeps
 * every text it was given. With `held`, its writes never complete.
 */
function silentSocket(protocol: string, held: boolean) {
  let peer: SocketListener | undefined;
  const sent: string[] = [];
  const events: string[] = [];
  const socket: ClientSocket = {
    readyState: 1,
    protocol,
    send: (text) => void sent.push(text),
    ...(held && {
      sendWithCompletion: (text: string) => void sent.push(text),
    }),
    close(code) {
      events.push(`close ${code}`);
      queueMicrotask(() => peer?.close(code, true));
    },
    ping: () => void events.push("ping"),
    terminate() {
      events.push("terminate");
      queueMicrotask(() => peer?.close(1006, false));
    },
    listen: (listener) => void (peer = listener),
  };
  return { socket, sent, events, ends: (code: number, clean: boolean) => peer?.close(code, clean) };
}

function setup(
  options: {
    readonly offer?: Offer;
    readonly reconnect?: boolean;
    readonly held?: boolean;
    readonly limits?: WebSocketClientLimits;
  } = {},
) {
  const { offer = offer16, reconnect = true, held = false } = options;
  const time = createVirtualTime();
  const station = createStation({ offers: [offer], ...time });
  const told: EndpointEvent[] = [];
  endpointInternals(station, "station").events.on((event) => told.push(event));
  const opened: ((outcome: ClientOutcome) => void)[] = [];
  const client: ClientAdapter = {
    open(_url, _protocols, _limits, done) {
      opened.push(done);
      return () => {};
    },
  };
  const connect = () =>
    connectWebSocket(station, {
      url: "ws://h",
      identity: "CP1",
      client,
      limits: { pingIntervalMs: 1000, pongTimeoutMs: 500, ...options.limits },
      ...(reconnect && { reconnect: { backoff: (attempt: number) => attempt * 2000 } }),
    });
  const protocol = offer.version === "1.6" ? "ocpp1.6" : `ocpp${offer.version}`;
  /** Opens the handshake `index` with a new socket. */
  const open = (index: number) => {
    const made = silentSocket(protocol, held);
    opened[index]?.({ kind: "open", socket: made.socket });
    return made;
  };
  const flush = () => time.advance(0);
  return { time, told, opened, connect, open, flush };
}

async function connected(options: Parameters<typeof setup>[0] = {}) {
  const context = setup(options);
  const connecting = context.connect();
  const socket = context.open(0);
  const result = await connecting;
  if (!result.ok) throw new Error("Not connected");
  return { ...context, connection: result.value, socket };
}

/** The lifecycle events, as type and initiator. */
const lifecycle = (told: readonly EndpointEvent[]) =>
  told.flatMap((event) => {
    if (event.type === "session-ended" || event.type === "connection-closed") {
      return [`${event.type} ${event.initiator} ${event.connectionId}`];
    }
    if (event.type === "reconnect-scheduled") return [`${event.type} ${event.attempt}`];
    if (event.type === "connection-opened") return [`${event.type} ${event.connectionId}`];
    return [];
  });

describe("a pong that does not come", () => {
  it("ends the connection as the network, which a connector with reconnect opens again", async () => {
    const { time, told, opened, open, flush, connection, socket } = await connected();
    const { connectionId: first, session } = connection;
    await time.advance(1000);
    expect(socket.events).toStrictEqual(["ping"]);
    await time.advance(499);
    expect(connection.state).toBe("connected");
    await time.advance(1);
    await flush();
    expect(socket.events).toStrictEqual(["ping", "terminate"]);
    expect(connection.state).toBe("reconnect-wait");
    await time.advance(2000);
    expect(opened).toHaveLength(2);
    open(1);
    await flush();
    expect(connection.state).toBe("connected");
    const second = connection.connectionId;
    expect(second).not.toBe(first);
    expect(connection.session).not.toBe(session);
    expect(lifecycle(told)).toStrictEqual([
      `connection-opened ${first}`,
      `session-ended network ${first}`,
      `connection-closed network ${first}`,
      "reconnect-scheduled 1",
      `connection-opened ${second}`,
    ]);
    await close(connection);
    expect(time.pending).toBe(0);
  });

  it("closes a connector without reconnect", async () => {
    const { time, told, opened, flush, connection, socket } = await connected({
      reconnect: false,
    });
    await time.advance(1500);
    await flush();
    expect(socket.events).toStrictEqual(["ping", "terminate"]);
    expect(connection.state).toBe("closed");
    expect(lifecycle(told).slice(1)).toStrictEqual([
      `session-ended network ${connection.connectionId}`,
      `connection-closed network ${connection.connectionId}`,
    ]);
    expect(time.pending).toBe(0);
    await time.advance(60_000);
    expect(opened).toHaveLength(1);
    await close(connection);
  });
});

describe("the calls of a lost connection", () => {
  it("settle on the ended session, and none is written on the next connection", async () => {
    const { time, open, flush, connection, socket } = await connected();
    const old = connection.session;
    const written = untyped(call, old, "Heartbeat", {}) as Promise<unknown>;
    const queued = untyped(call, old, "Heartbeat", {}) as Promise<unknown>;
    await flush();
    expect(socket.sent).toHaveLength(1);
    socket.ends(1006, false);
    await flush();
    expect(await written).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    expect(await queued).toMatchObject({ ok: false, error: { kind: "closed" } });
    await time.advance(2000);
    const next = open(1);
    await flush();
    expect(connection.state).toBe("connected");
    expect(next.sent).toStrictEqual([]);
    // The session kept from the handle stays the ended one.
    expect(connection.session).not.toBe(old);
    expect(await untyped(call, old, "Heartbeat", {})).toMatchObject({
      ok: false,
      error: { kind: "closed" },
    });
    await flush();
    expect(next.sent).toStrictEqual([]);
    // The new session writes its own call, alone.
    void untyped(call, connection.session, "Heartbeat", {});
    await flush();
    expect(next.sent).toHaveLength(1);
    expect(JSON.parse(next.sent[0] ?? "")).toMatchObject([2, expect.any(String), "Heartbeat", {}]);
    expect(socket.sent).toHaveLength(1);
    await close(connection);
  });

  it("settle a SEND whose write did not complete, never written again", async () => {
    const { time, open, flush, connection, socket } = await connected({
      offer: offer21,
      held: true,
    });
    const old = connection.session;
    const sending = untyped(send, old, "NotifyPeriodicEventStream", stream) as Promise<unknown>;
    await flush();
    expect(socket.sent).toHaveLength(1);
    socket.ends(1006, false);
    await flush();
    expect(await sending).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    await time.advance(2000);
    const next = open(1);
    await flush();
    expect(connection.state).toBe("connected");
    expect(await untyped(send, old, "NotifyPeriodicEventStream", stream)).toMatchObject({
      ok: false,
      error: { kind: "closed" },
    });
    await flush();
    expect(next.sent).toStrictEqual([]);
    expect(socket.sent).toHaveLength(1);
    await close(connection);
  });
});

describe("a write that never ends", () => {
  it("terminates the connection of a station at writeTimeoutMs", async () => {
    const { time, told, flush, connection, socket } = await connected({
      offer: offer21,
      held: true,
      reconnect: false,
      limits: { pingIntervalMs: 0, writeTimeoutMs: 100 },
    });
    const sending = untyped(send, connection.session, "NotifyPeriodicEventStream", stream);
    await flush();
    await time.advance(99);
    expect(socket.events).toStrictEqual([]);
    await time.advance(1);
    await flush();
    expect(socket.events).toStrictEqual(["terminate"]);
    expect(await sending).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    const after = told.filter(({ type }) => type === "limit" || type === "connection-closed");
    expect(after[0]).toMatchObject({ type: "limit", bound: "write", identity: "CP1" });
    expect(after[1]).toMatchObject({ code: 1006, initiator: "limit" });
  });
});
