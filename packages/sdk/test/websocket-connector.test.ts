// The station connector behind `connectWebSocket` (ADR 0016): the handle and its
// state, the connection it gives, and a second connect of the same identity,
// refused while the first one is not closed. Over a fake client adapter.
import { describe, expect, it } from "vite-plus/test";

import { createCsms, createStation, onEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { attemptConnection } from "../src/transports/websocket/attempt.js";
import { close } from "../src/transports/websocket/close.js";
import type { ServerAdapter } from "../src/transports/websocket/core/server.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16 } from "./session-peer.js";
import { clientSocket, fakeClient } from "./websocket-fake-client.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function connected(endpoint = createStation({ offers: [offer16] }), identity = "CP1") {
  const { client, opened } = fakeClient();
  const connecting = connectWebSocket(endpoint, { url: "ws://h", identity, client });
  const { socket, ends } = clientSocket();
  opened[0]?.done({ kind: "open", socket });
  const result = await connecting;
  if (!result.ok) throw new Error("Not connected");
  return { endpoint, connection: result.value, ends };
}

describe("the handle of a station connector", () => {
  it("is connected, then closed once its close resolved", async () => {
    const { connection } = await connected();
    expect(connection.state).toBe("connected");
    const closing = close(connection);
    expect(close(connection)).toBe(closing);
    await closing;
    expect(connection.state).toBe("closed");
  });

  it("gives the connection id and the session of its connection, even once closed", async () => {
    const { endpoint, connection } = await connected();
    const ids: string[] = [];
    onEvent(endpoint, "connection-closed", (event) => void ids.push(event.connectionId));
    const { connectionId, session } = connection;
    expect(session.version).toBe("1.6");
    await close(connection);
    expect(ids).toStrictEqual([connectionId]);
    expect(connection.connectionId).toBe(connectionId);
    expect(connection.session).toBe(session);
  });

  it("has no property anyone sets", async () => {
    const { connection } = await connected();
    expect(Object.isFrozen(connection)).toBe(true);
    for (const key of ["state", "connectionId", "session"]) {
      expect(() => Object.assign(connection, { [key]: "x" })).toThrow(TypeError);
    }
    expect(connection.state).toBe("connected");
  });

  it("is closed once the peer closed its connection", async () => {
    const { connection, ends } = await connected();
    ends(1000, true);
    await settle();
    expect(connection.state).toBe("closed");
  });
});

describe("a second connect of the same identity", () => {
  it("is refused while the first one connects, before any I/O", async () => {
    const endpoint = createStation({ offers: [offer16] });
    const { client, opened } = fakeClient();
    const first = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    const second = await connectWebSocket(endpoint, { url: "ws://other", identity: "CP1", client });
    expect(second).toStrictEqual({
      ok: false,
      error: { kind: "invalid-state", state: "connecting" },
    });
    expect(opened).toHaveLength(1);
    opened[0]?.done({ kind: "open", socket: clientSocket().socket });
    const result = await first;
    expect(result.ok).toBe(true);
    if (result.ok) await close(result.value);
  });

  it("is refused while the first one is connected, and allowed once it closed", async () => {
    const { endpoint, connection } = await connected();
    const { client, opened } = fakeClient();
    const again = () => connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    expect(await again()).toStrictEqual({
      ok: false,
      error: { kind: "invalid-state", state: "connected" },
    });
    expect(opened).toHaveLength(0);
    await close(connection);
    const third = again();
    expect(opened).toHaveLength(1);
    opened[0]?.done({ kind: "network" });
    expect(await third).toStrictEqual({ ok: false, error: { kind: "network" } });
  });

  it("is allowed once the first attempt failed", async () => {
    const endpoint = createStation({ offers: [offer16] });
    const { client, opened } = fakeClient();
    const first = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    opened[0]?.done({ kind: "http-status", status: 404 });
    expect(await first).toStrictEqual({ ok: false, error: { kind: "http-status", status: 404 } });
    const second = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    expect(opened).toHaveLength(2);
    opened[1]?.done({ kind: "open", socket: clientSocket().socket });
    const result = await second;
    expect(result.ok).toBe(true);
    if (result.ok) await close(result.value);
  });

  it("is allowed for another identity, or another station", async () => {
    const { endpoint, connection } = await connected();
    const other = await connected(endpoint, "CP2");
    const elsewhere = await connected(createStation({ offers: [offer16] }), "CP1");
    for (const { connection: each } of [other, elsewhere]) {
      expect(each.state).toBe("connected");
      expect(each.connectionId).not.toBe(connection.connectionId);
    }
    await Promise.all(
      [connection, other.connection, elsewhere.connection].map((each) => close(each)),
    );
  });
});

describe("the state of a listener", () => {
  it("is listening, closing while its close runs, then closed", async () => {
    const server: ServerAdapter = { listen: () => () => {} };
    const listener = listenWebSocket(createCsms({ offers: [offer16] }), { server });
    expect(listener.state).toBe("listening");
    const closing = close(listener);
    expect(listener.state).toBe("closing");
    expect(close(listener)).toBe(closing);
    await closing;
    expect(listener.state).toBe("closed");
    expect(Object.isFrozen(listener)).toBe(true);
    expect(() => Object.assign(listener, { state: "listening" })).toThrow(TypeError);
  });
});

describe("the state of a connection", () => {
  it("is open, closing once closed by this side, then closed once ended", async () => {
    const endpoint = endpointInternals(createStation({ offers: [offer16] }), "station");
    const { client, opened } = fakeClient();
    const attempting = attemptConnection(endpoint, {
      client,
      target: "ws://h/CP1",
      offers: endpoint.offers,
      protocols: ["ocpp1.6"],
      identity: "CP1",
      socketLimits: {},
      handshakeTimeoutMs: 1000,
    });
    opened[0]?.done({ kind: "open", socket: clientSocket().socket });
    const result = await attempting;
    if (!result.ok) throw new Error("Not connected");
    const connection = result.value;
    expect(connection.state).toBe("open");
    connection.close();
    expect(connection.state).toBe("closing");
    connection.close();
    await connection.ended;
    expect(connection.state).toBe("closed");
  });
});
