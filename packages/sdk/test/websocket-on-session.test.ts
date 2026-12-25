// The `onSession` of a station (#438): each session it opens, reconnections included, has
// its handlers before it reads a frame.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { claimFrames, createStation, onCall, onEvent, onInvalidCall } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { offer16, offer201, offer21, unwrap, untyped } from "./session-peer.js";
import { connectedConnector, fakeClient, reconnectingConnector } from "./websocket-fake-client.js";
import { closeAll, later, until } from "./websocket-loopback.js";

afterEach(closeAll);

const accepted = { status: "Accepted" };

describe("over a real socket, whose CSMS speaks first", () => {
  it.each(
    [offer16, offer201, offer21].flatMap((offer) => [
      [offer.version, "wsClient", offer, () => wsClient(WebSocket)] as const,
      [offer.version, "globalClient", offer, () => globalClient()] as const,
    ]),
  )("on %s with %s, each connection has its handlers", async (version, _, offer, client) => {
    const reset = { type: version === "1.6" ? "Soft" : "Immediate" };
    const answers: string[][] = [];
    // In the same turn as the upgrade: a CALL, an invalid one, and one to claim.
    const peer = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    later(() => new Promise<void>((resolve) => peer.close(() => resolve())));
    later(() => peer.clients.forEach((socket) => socket.terminate()));
    peer.on("connection", (socket) => {
      const own: string[] = [];
      answers.push(own);
      socket.on("message", (data) => {
        own.push(String(data));
        // The CSMS ends the first connection: the station connects again.
        if (own.length === 2 && answers.length === 1) socket.close(1001);
      });
      socket.send(JSON.stringify([2, "a", "Reset", reset]));
      socket.send(JSON.stringify([2, "b", "Reset", { type: 5 }]));
      socket.send(JSON.stringify([3, "mine", {}]));
    });
    await new Promise((resolve) => peer.once("listening", resolve));
    const { port } = peer.address() as { port: number };

    const claimed: string[] = [];
    const sessions: unknown[] = [];
    const connection = unwrap(
      await connectWebSocket(createStation({ offers: [offer] }), {
        url: `ws://127.0.0.1:${port}`,
        identity: "CP1",
        client: client(),
        limits: { pingIntervalMs: 0 },
        reconnect: { backoff: () => 10 },
        onSession(session) {
          sessions.push(session);
          untyped(onCall, session, "Reset", () => accepted);
          untyped(onInvalidCall, session, () => accepted);
          claimFrames(session, ({ raw }) => raw.includes("mine") && claimed.push(raw) > 0);
        },
      }),
    );
    later(() => close(connection));
    await until(() => answers[1]?.length === 2 && claimed.length === 2, 5000);
    const replies = ["a", "b"].map((id) => JSON.stringify([3, id, accepted]));
    expect(answers).toEqual([replies, replies]);
    expect(claimed).toEqual(['[3,"mine",{}]', '[3,"mine",{}]']);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).not.toBe(sessions[1]);
    expect(connection.session).toBe(sessions[1]);
  });
});

describe("onSession", () => {
  it("comes after session-opened, with the session of the handle", async () => {
    const order: unknown[] = [];
    const given: unknown[] = [];
    const { station, time, connection, socket, open, flush } = await connectedConnector({
      onSession: (session, of) => {
        order.push(session);
        given.push(of);
      },
    });
    expect(order).toEqual([connection.session]);
    expect(given).toEqual([{ connectionId: connection.connectionId, identity: "CP1" }]);
    endpointInternals(station, "station").events.on(({ type }) => order.push(type));
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    open(1);
    await flush();
    expect(order.slice(1)).toEqual([
      "session-ended",
      "connection-closed",
      "reconnect-scheduled",
      "connection-opened",
      "session-opened",
      connection.session,
    ]);
    expect(given[1]).toEqual({ connectionId: connection.connectionId, identity: "CP1" });
    await close(connection);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("no");
      },
      new Error("no"),
    ],
    [
      "is asynchronous",
      async () => {},
      new TypeError("The onSession of a connection must not be asynchronous"),
    ],
    [
      "rejects",
      () => Promise.reject(new Error("lost")),
      new TypeError("The onSession of a connection must not be asynchronous"),
    ],
  ])("that %s closes the connection and the connector", async (_, fail, error) => {
    // On the first connection.
    const first = reconnectingConnector({ onSession: fail });
    const connecting = first.connect();
    const refused = first.open(0);
    await expect(connecting).rejects.toThrow(error);
    await first.flush();
    expect(refused.closes).toEqual([1011]);
    expect(first.scheduled()).toEqual([]);
    // Its identity is free.
    void first.connect().catch(() => {});
    expect(first.opened).toHaveLength(2);

    // On a reconnection.
    let sessions = 0;
    const onSession = () => ((sessions += 1) > 1 ? fail() : undefined);
    const { time, connection, socket, open, flush, told } = await connectedConnector({ onSession });
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    const next = open(1);
    await flush();
    expect(next.closes).toEqual([1011]);
    expect(connection.state).toBe("closed");
    expect(told.at(-1)).toMatchObject({ type: "connection-closed", code: 1011 });
    await expect(close(connection)).rejects.toThrow(error);
    expect(time.pending).toBe(0);
  });

  it("is not called once a listener of the opening events closed the connection", async () => {
    const sessions: unknown[] = [];
    const { station, time, connection, socket, open, flush } = await connectedConnector({
      onSession: (session) => void sessions.push(session),
    });
    socket.ends(1006, false);
    await flush();
    let closing: Promise<void> | undefined;
    onEvent(station, "session-opened", () => void (closing = close(connection)));
    await time.advance(1000);
    open(1);
    await closing;
    expect(sessions).toHaveLength(1);
  });

  it("must be a function, before any I/O", () => {
    const { client, opened } = fakeClient();
    const options = { url: "ws://h", identity: "CP1", client, onSession: "no" as never };
    expect(() => connectWebSocket(createStation({ offers: [offer16] }), options)).toThrow(
      TypeError,
    );
    expect(opened).toEqual([]);
  });
});
