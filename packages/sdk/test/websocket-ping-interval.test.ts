// The interval of the pings of a station, changed while its connector lives (#464):
// on the connection open now, and on those a reconnection opens after it.
import { describe, expect, it } from "vite-plus/test";

import { createStation, onEvent } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { setPingInterval } from "../src/transports/websocket/ping-interval.js";
import { clientSocket, fakeClient } from "./websocket-fake-client.js";
import { offer16, unwrap } from "./session-peer.js";

/** A connector whose sockets count their pings, and never get a pong. */
async function connected(pingIntervalMs?: number) {
  const time = createVirtualTime();
  const station = createStation({ offers: [offer16], ...time });
  const { client, opened } = fakeClient();
  const open = (index: number) => {
    const made = clientSocket();
    const counted = { ...made, pings: 0 };
    const ping = () => void (counted.pings += 1);
    opened[index]?.done({ kind: "open", socket: { ...made.socket, ping } });
    return counted;
  };
  const connecting = connectWebSocket(station, {
    url: "ws://h",
    identity: "CP1",
    client,
    limits: { pongTimeoutMs: 1_000_000, ...(pingIntervalMs !== undefined && { pingIntervalMs }) },
    reconnect: { backoff: () => 1000 },
  });
  const first = open(0);
  return { time, station, open, first, connection: unwrap(await connecting) };
}

describe("setPingInterval", () => {
  it("pings at the new interval from now on, without reconnecting", async () => {
    const { time, connection, first } = await connected(100);
    const { connectionId } = connection;
    await time.advance(150);
    expect(first.pings).toBe(1);
    setPingInterval(connection, 30);
    await time.advance(29);
    expect(first.pings).toBe(1);
    await time.advance(1);
    expect(first.pings).toBe(2);
    await time.advance(60);
    expect(first.pings).toBe(4);
    expect(connection).toMatchObject({ state: "connected", connectionId });
    expect(first.closes).toEqual([]);
  });

  it("sends no more pings at 0, and pings again at another one", async () => {
    const { time, connection, first } = await connected(100);
    setPingInterval(connection, 0);
    await time.advance(1000);
    expect(first.pings).toBe(0);
    setPingInterval(connection, 50);
    await time.advance(100);
    expect(first.pings).toBe(2);
  });

  it("holds for the connections that a reconnection opens", async () => {
    const { time, connection, first, open } = await connected(100);
    setPingInterval(connection, 30);
    first.ends(1006, false);
    await time.advance(1000);
    const second = open(1);
    await time.advance(30);
    expect(second.pings).toBe(1);
    // While it waits to connect again, then while it connects.
    second.ends(1006, false);
    await time.advance(0);
    expect(connection.state).toBe("reconnect-wait");
    setPingInterval(connection, 20);
    await time.advance(1000);
    expect(connection.state).toBe("connecting");
    setPingInterval(connection, 10);
    const third = open(2);
    await time.advance(20);
    expect(third.pings).toBe(2);
    expect(second.pings).toBe(1);
  });

  it("holds for a connection from its connection-opened event", async () => {
    const { time, station, connection, first, open } = await connected(100);
    onEvent(station, "connection-opened", () => setPingInterval(connection, 10));
    first.ends(1006, false);
    await time.advance(1000);
    const second = open(1);
    await time.advance(10);
    expect(second.pings).toBe(1);
  });

  it("does nothing once the connector is closed, and leaves no timer", async () => {
    const { time, connection, first } = await connected();
    const closing = close(connection);
    setPingInterval(connection, 10);
    await time.advance(100);
    await closing;
    setPingInterval(connection, 10);
    await time.advance(100);
    expect(first.pings).toBe(0);
    expect(time.pending).toBe(0);
  });

  it("refuses what is no interval, and what is no connection", async () => {
    const { connection } = await connected();
    for (const ms of [-1, Number.NaN, Number.POSITIVE_INFINITY, undefined as never]) {
      expect(() => setPingInterval(connection, ms)).toThrow(TypeError);
    }
    expect(() => setPingInterval({} as never, 10)).toThrow(TypeError);
  });
});
