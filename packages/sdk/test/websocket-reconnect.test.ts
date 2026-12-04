// The reconnection of a station connector (ADR 0016, J201 §5.4): once its
// connection is lost, it waits the delay of its backoff, then makes a new
// attempt, with a new connection id and session, until one opens or `close`
// ends it. Over a fake client adapter on virtual time.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { call, createStation } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import type * as Engine from "../src/rpc/engine.js";
import type { IdGenerator } from "../src/rpc/ports.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { retryBackOff } from "../src/transports/websocket/backoff.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import { offer16 } from "./session-peer.js";
import {
  clientSocket,
  connectedConnector,
  fakeClient,
  reconnectingConnector,
} from "./websocket-fake-client.js";

// No shipped transport throws on opening: the engine of a session does here
// while `failing.error` is set, as in `websocket-connect.test.ts`.
const failing = vi.hoisted(() => ({ error: undefined as Error | undefined }));
vi.mock("../src/rpc/engine.js", async (importOriginal) => {
  const original = await importOriginal<typeof Engine>();
  return {
    ...original,
    createEngine(options: Parameters<typeof original.createEngine>[0]) {
      if (failing.error !== undefined) throw failing.error;
      return original.createEngine(options);
    },
  };
});
afterEach(() => {
  failing.error = undefined;
});

describe("a connector with reconnect, once its connection is lost", () => {
  it.each([
    ["the peer closed it", 1000, true],
    ["the network lost it", 1006, false],
  ])("waits, then connects again when %s", async (_, code, clean) => {
    const { time, opened, open, flush, scheduled, connection, socket } = await connectedConnector();
    const { connectionId, session } = connection;
    socket.ends(code, clean);
    await flush();
    expect(connection.state).toBe("reconnect-wait");
    expect(scheduled()).toMatchObject([
      { type: "reconnect-scheduled", attempt: 1, delay: 1000, identity: "CP1" },
    ]);
    // The handle gives the ended connection until another one opens.
    expect(connection.connectionId).toBe(connectionId);
    expect(connection.session).toBe(session);
    await time.advance(999);
    expect(opened).toHaveLength(1);
    await time.advance(1);
    expect(opened).toHaveLength(2);
    expect(connection.state).toBe("connecting");
    open(1);
    await flush();
    expect(connection.state).toBe("connected");
    expect(connection.connectionId).not.toBe(connectionId);
    expect(connection.session).not.toBe(session);
    await close(connection);
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
  });

  // The session of the new connection exists from `session-opened` on.
  it("gives the new connection to the listeners of its opening events", async () => {
    const { station, time, open, flush, connection, socket } = await connectedConnector();
    const { connectionId, session } = connection;
    const seen: { type: string; id: string; current: boolean; state: string }[] = [];
    endpointInternals(station, "station").events.on((event) => {
      if (event.type !== "connection-opened" && event.type !== "session-opened") return;
      seen.push({
        type: event.type,
        id: connection.connectionId,
        current: connection.session !== session,
        state: connection.state,
      });
    });
    socket.ends(1000, true);
    await flush();
    await time.advance(1000);
    open(1);
    await flush();
    const id = connection.connectionId;
    expect(id).not.toBe(connectionId);
    expect(seen).toStrictEqual([
      { type: "connection-opened", id, current: false, state: "connected" },
      { type: "session-opened", id, current: true, state: "connected" },
    ]);
    await close(connection);
  });

  it("closes from the connection-opened of the new connection", async () => {
    const { station, time, told, open, flush, connection, socket } = await connectedConnector();
    let closing: Promise<void> | undefined;
    socket.ends(1000, true);
    await flush();
    endpointInternals(station, "station").events.on((event) => {
      if (event.type === "connection-opened" && closing === undefined) closing = close(connection);
    });
    await time.advance(1000);
    const next = open(1);
    await flush();
    expect(next.closes).toStrictEqual([1000]);
    next.ends(1000, true);
    await closing;
    expect(connection.state).toBe("closed");
    expect(told.at(-1)).toMatchObject({ type: "connection-closed", code: 1000 });
    expect(time.pending).toBe(0);
  });

  it("tells reconnect-scheduled after the connection-closed of the lost connection", async () => {
    const { told, flush, connection, socket } = await connectedConnector();
    socket.ends(1000, true);
    await flush();
    expect(told.map(({ type }) => type).slice(-3)).toStrictEqual([
      "session-ended",
      "connection-closed",
      "reconnect-scheduled",
    ]);
    await close(connection);
  });

  it("waits longer after each failed attempt, and from 1 again once connected", async () => {
    const { time, opened, open, flush, scheduled, connection, socket } = await connectedConnector();
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    opened[1]?.done({ kind: "network" });
    await flush();
    expect(connection.state).toBe("reconnect-wait");
    await time.advance(2000);
    opened[2]?.done({ kind: "http-status", status: 503 });
    await flush();
    await time.advance(3000);
    opened[3]?.done({ kind: "network" });
    await flush();
    await time.advance(4000);
    const next = open(4);
    await flush();
    expect(connection.state).toBe("connected");
    next.ends(1006, false);
    await flush();
    expect(
      scheduled().map((event) => [event.type === "reconnect-scheduled" && event.attempt]),
    ).toStrictEqual([[1], [2], [3], [4], [1]]);
    await close(connection);
    expect(time.pending).toBe(0);
  });

  it("times a reconnection handshake out as any other", async () => {
    const { time, opened, flush, scheduled, connection, socket } = await connectedConnector();
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    await time.advance(10_000);
    expect(opened[1]?.aborted).toBe(true);
    expect(connection.state).toBe("reconnect-wait");
    expect(scheduled()).toHaveLength(2);
    await close(connection);
  });

  // The new session failed to open, so the endpoint never registered it: the
  // handle keeps the previous session and connection id (#264).
  it("keeps the previous session and connection id when the new session fails to open", async () => {
    const { station, open, flush, opens, scheduled, connection, socket } = await connectedConnector(
      { backoff: () => 0 },
    );
    const { connectionId, session } = connection;
    const seen: { type: string; id: string; session: typeof session }[] = [];
    endpointInternals(station, "station").events.on((event) => {
      if (event.type !== "connection-opened" && event.type !== "session-opened") return;
      seen.push({ type: event.type, id: connection.connectionId, session: connection.session });
    });
    const error = new Error("Faulty");
    failing.error = error;
    socket.ends(1006, false);
    await flush();
    await flush();
    open(1);
    await flush();
    await expect(close(connection)).rejects.toBe(error);
    expect(connection.state).toBe("closed");
    // The rejection closed the connector: no other attempt after the first.
    expect(scheduled()).toHaveLength(1);
    // While it opened, the listeners read the failed connection id, and the
    // failed session from its session-opened on.
    const failed = opens()[1];
    expect(failed).toBeDefined();
    expect(failed).not.toBe(connectionId);
    expect(seen.map(({ type, id, session: read }) => [type, id, read === session])).toStrictEqual([
      ["connection-opened", failed, true],
      ["session-opened", failed, false],
    ]);
    expect(connection.connectionId).toBe(connectionId);
    expect(connection.session).toBe(session);
    expect(await call(connection.session, "Heartbeat", {})).toMatchObject({
      ok: false,
      error: { kind: "closed" },
    });
  });
});

describe("a connector with reconnect, closed", () => {
  it("while connected, schedules nothing", async () => {
    const { time, flush, scheduled, connection, socket } = await connectedConnector();
    await close(connection);
    await flush();
    expect(socket.closes).toStrictEqual([1000]);
    expect(connection.state).toBe("closed");
    expect(scheduled()).toStrictEqual([]);
    expect(time.pending).toBe(0);
  });

  it("while it waits, cancels the attempt and frees the identity", async () => {
    const { time, opened, connect, flush, connection, socket } = await connectedConnector();
    socket.ends(1000, true);
    await flush();
    await close(connection);
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
    await time.advance(60_000);
    expect(opened).toHaveLength(1);
    const again = connect();
    expect(opened).toHaveLength(2);
    opened[1]?.done({ kind: "network" });
    expect(await again).toStrictEqual({ ok: false, error: { kind: "network" } });
  });

  it("while it reconnects, aborts the attempt and closes a late socket", async () => {
    const { time, told, opened, open, connect, flush, scheduled, connection, socket } =
      await connectedConnector();
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    expect(connection.state).toBe("connecting");
    await close(connection);
    expect(opened[1]?.aborted).toBe(true);
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
    const late = open(1);
    expect(late.closes).toStrictEqual([1000]);
    expect(told.filter(({ type }) => type === "connection-opened")).toHaveLength(1);
    await time.advance(60_000);
    expect(opened).toHaveLength(2);
    expect(scheduled()).toHaveLength(1);
    const again = connect();
    expect(opened).toHaveLength(3);
    opened[2]?.done({ kind: "network" });
    await again;
  });

  // Its session exists from `session-opened` on, before the session API knows it.
  it("from session-opened of the new connection with a drain, closes it with 1000", async () => {
    const { station, time, open, flush, connection, socket } = await connectedConnector();
    let closing: Promise<void> | undefined;
    endpointInternals(station, "station").events.on((event) => {
      if (event.type === "session-opened" && closing === undefined) {
        closing = close(connection, { drain: 5000 });
      }
    });
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    const next = open(1);
    await flush();
    expect(next.closes).toStrictEqual([1000]);
    await closing;
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
  });

  it("right as its attempt opened, closes that connection", async () => {
    const { time, open, flush, connection, socket } = await connectedConnector();
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    const next = open(1);
    await close(connection);
    expect(next.closes).toStrictEqual([1000]);
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
  });

  // The handshake has settled: the abort finds no listener, and the attempt
  // opens a connection that the connector did not take.
  it("from the ids of its attempt, closes the connection the attempt opened", async () => {
    const seeded = createSeededIds(5);
    let closeFrom: (() => void) | undefined;
    const ids: IdGenerator = {
      next() {
        const now = closeFrom;
        closeFrom = undefined;
        now?.();
        return seeded.next();
      },
    };
    const { time, open, flush, opens, connection, socket } = await connectedConnector({ ids });
    const { connectionId } = connection;
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    let closing: Promise<void> | undefined;
    closeFrom = () => void (closing = close(connection));
    const next = open(1);
    expect(closing).toBeDefined();
    await closing;
    expect(next.closes).toStrictEqual([1000]);
    expect(opens()).toHaveLength(2);
    expect(connection.state).toBe("closed");
    expect(connection.connectionId).toBe(opens()[1]);
    expect(connection.connectionId).not.toBe(connectionId);
    expect(time.pending).toBe(0);
  });
});

describe("a connector with reconnect, whose first attempt fails", () => {
  it("resolves the failure, and makes no other attempt", async () => {
    const { time, opened, connect, scheduled } = reconnectingConnector();
    const connecting = connect();
    opened[0]?.done({ kind: "http-status", status: 404 });
    expect(await connecting).toStrictEqual({
      ok: false,
      error: { kind: "http-status", status: 404 },
    });
    expect(time.pending).toBe(0);
    await time.advance(60_000);
    expect(opened).toHaveLength(1);
    expect(scheduled()).toStrictEqual([]);
  });
});

describe("a backoff that fails", () => {
  const failing = new Error("backoff failed");
  it.each<[string, (attempt: number) => number, Error | typeof TypeError]>([
    [
      "throws",
      () => {
        throw failing;
      },
      failing,
    ],
    ["gives a negative delay", () => -1, TypeError],
    ["gives NaN", () => Number.NaN, TypeError],
    ["gives an infinite delay", () => Infinity, TypeError],
    ["gives no number", () => "1000" as unknown as number, TypeError],
    [
      "draws a random part outside [0, 1)",
      retryBackOff({ waitMinimum: 1000, randomRange: 400, repeatTimes: 0, random: () => 1 }),
      TypeError,
    ],
  ])("%s: closes the connector, whose close rejects with it", async (_, backoff, expected) => {
    const { time, opened, connect, flush, scheduled, connection, socket } =
      await connectedConnector({
        backoff,
      });
    socket.ends(1006, false);
    await flush();
    expect(connection.state).toBe("closed");
    expect(scheduled()).toStrictEqual([]);
    expect(time.pending).toBe(0);
    if (expected instanceof Error) await expect(close(connection)).rejects.toBe(expected);
    else await expect(close(connection)).rejects.toThrow(expected);
    const again = connect();
    expect(opened).toHaveLength(2);
    opened[1]?.done({ kind: "network" });
    await again;
  });

  // Vitest fails a test on an unhandled rejection: none may come from the loss.
  it("closes the connector, whose close rejects with it, when the scheduler throws", async () => {
    const failing = new Error("scheduler failed");
    let fail = false;
    const { time, opened, connect, flush, scheduled, connection, socket } =
      await connectedConnector({
        scheduler: (scheduler) => ({
          schedule(delay, task) {
            if (fail) throw failing;
            return scheduler.schedule(delay, task);
          },
        }),
      });
    fail = true;
    socket.ends(1006, false);
    await flush();
    fail = false;
    expect(connection.state).toBe("closed");
    expect(scheduled()).toStrictEqual([]);
    expect(time.pending).toBe(0);
    await expect(close(connection)).rejects.toBe(failing);
    const again = connect();
    expect(opened).toHaveLength(2);
    opened[1]?.done({ kind: "network" });
    await again;
  });

  it("is refused before any I/O when it is not a function", () => {
    const { opened } = reconnectingConnector();
    const station = createStation({ offers: [offer16] });
    const options = { url: "ws://h", identity: "CP1", reconnect: { backoff: 1000 } };
    // @ts-expect-error A backoff is a function of the attempt.
    expect(() => connectWebSocket(station, options)).toThrow(TypeError);
    expect(opened).toHaveLength(0);
  });
});

describe("the connection ids of a connector", () => {
  it("differ over three reconnections, with seeded ids", async () => {
    const { time, open, flush, opens, connection, socket } = await connectedConnector({
      ids: createSeededIds(7),
    });
    let current = socket;
    for (let index = 1; index <= 3; index += 1) {
      current.ends(1006, false);
      await flush();
      await time.advance(1000);
      current = open(index);
      await flush();
    }
    expect(opens()).toHaveLength(4);
    expect(new Set(opens()).size).toBe(4);
    await close(connection);
  });

  it("are drawn again when the ids repeat one of a past connection", async () => {
    const given = ["a", "a", "b"];
    const ids: IdGenerator = { next: () => given.shift() ?? "z" };
    const { time, open, flush, opens, connection, socket } = await connectedConnector({ ids });
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    open(1);
    await flush();
    expect(opens()).toStrictEqual(["a", "b"]);
    expect(connection.connectionId).toBe("b");
    await close(connection);
  });

  // Only the previous connection is held, so that a connector that runs for
  // years does not keep the id of every connection it ever had.
  it("may repeat the id of a connection older than the previous one", async () => {
    const given = ["a", "b", "b", "a"];
    const ids: IdGenerator = { next: () => given.shift() ?? "z" };
    const { time, open, flush, opens, connection, socket } = await connectedConnector({ ids });
    let current = socket;
    for (let index = 1; index <= 2; index += 1) {
      current.ends(1006, false);
      await flush();
      await time.advance(1000);
      current = open(index);
      await flush();
    }
    expect(opens()).toStrictEqual(["a", "b", "a"]);
    expect(connection.connectionId).toBe("a");
    await close(connection);
  });

  it("close the connector, whose close rejects, when the ids fail", async () => {
    const failing = new Error("ids failed");
    let fail = false;
    const seeded = createSeededIds(3);
    const ids: IdGenerator = {
      next() {
        if (fail) throw failing;
        return seeded.next();
      },
    };
    const { time, open, flush, connection, socket } = await connectedConnector({ ids });
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    fail = true;
    const next = open(1);
    await flush();
    expect(next.closes).toStrictEqual([1011]);
    expect(connection.state).toBe("closed");
    expect(time.pending).toBe(0);
    await expect(close(connection)).rejects.toBe(failing);
  });

  it("reject the first connect, and free the identity, when the ids fail", async () => {
    const failing = new Error("ids failed");
    let fail = true;
    const seeded = createSeededIds(3);
    const ids: IdGenerator = {
      next() {
        if (fail) throw failing;
        return seeded.next();
      },
    };
    const { time, opened, connect, open } = reconnectingConnector({ ids });
    const first = connect();
    const socket = open(0);
    await expect(first).rejects.toBe(failing);
    expect(socket.closes).toStrictEqual([1011]);
    expect(time.pending).toBe(0);
    fail = false;
    const second = connect();
    expect(opened).toHaveLength(2);
    open(1);
    const result = await second;
    expect(result.ok).toBe(true);
    if (result.ok) await close(result.value);
  });
});

describe("a connector with reconnect and a security profile", () => {
  it("asks its providers at each attempt, and waits again when one fails", async () => {
    const time = createVirtualTime();
    const station = createStation({ offers: [offer16], ...time });
    const told: EndpointEvent[] = [];
    endpointInternals(station, "station").events.on((event) => told.push(event));
    const fake = fakeClient();
    const headers: (Readonly<Record<string, string>> | undefined)[] = [];
    const client: ClientAdapter = {
      capabilities: { headers: true },
      open(url, protocols, limits, done, options) {
        headers.push(options?.headers);
        return fake.client.open(url, protocols, limits, done);
      },
    };
    let calls = 0;
    const password = (): string => {
      calls += 1;
      if (calls === 2) throw new Error("vault unavailable");
      return "0123456789abcdef0123456789abcdef";
    };
    const connecting = connectWebSocket(station, {
      url: "ws://h",
      identity: "CP1",
      client,
      security: { profile: 1, password },
      reconnect: { backoff: (attempt) => attempt * 1000 },
    });
    await time.advance(0);
    const first = clientSocket();
    fake.opened[0]?.done({ kind: "open", socket: first.socket });
    const result = await connecting;
    if (!result.ok) throw new Error("Not connected");
    first.ends(1006, false);
    await time.advance(1000);
    // The provider of the second attempt failed: no handshake, a new wait.
    expect(calls).toBe(2);
    expect(fake.opened).toHaveLength(1);
    expect(result.value.state).toBe("reconnect-wait");
    await time.advance(2000);
    expect(calls).toBe(3);
    expect(fake.opened).toHaveLength(2);
    fake.opened[1]?.done({ kind: "open", socket: clientSocket().socket });
    await time.advance(0);
    expect(result.value.state).toBe("connected");
    expect(told.filter(({ type }) => type === "reconnect-scheduled")).toMatchObject([
      { attempt: 1, delay: 1000 },
      { attempt: 2, delay: 2000 },
    ]);
    expect(headers).toHaveLength(2);
    for (const sent of headers) expect(sent?.["Authorization"]).toMatch(/^Basic /);
    expect(JSON.stringify(told)).not.toContain("vault");
    await close(result.value);
  });
});
