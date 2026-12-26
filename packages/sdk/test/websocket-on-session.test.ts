// The `onSession` of a station (#438): each session it opens, reconnections included, has
// its handlers before it reads a frame.
import { createServer } from "node:http";
import { runInNewContext } from "node:vm";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createStation, onCall, onEvent } from "../src/index.js";
import { claimFrames, onInvalidCall } from "../src/rpc/testing.js";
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
/** What is no promise, and that `await` calls all the same. */
const thenable = (then: (resolve: unknown, reject: (error: Error) => void) => void): object =>
  new Proxy({}, { get: (_, key) => (key === "then" ? then : undefined) });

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

describe("over a real socket, whose onSession throws", () => {
  it.each([
    ["wsClient", () => wsClient(WebSocket)] as const,
    ["globalClient", () => globalClient()] as const,
  ])("with %s, no CALL that came first is handled", async (_, client) => {
    const received: string[] = [];
    const codes: number[] = [];
    const peer = new WebSocketServer({ noServer: true });
    const server = createServer();
    later(() => new Promise<void>((resolve) => server.close(() => resolve())));
    later(() => peer.clients.forEach((socket) => socket.terminate()));
    server.on("upgrade", (request, tcp, head) => {
      // The CALL in the segment of the handshake: the earliest that it can come.
      tcp.cork();
      peer.handleUpgrade(request, tcp, head, (socket) => {
        socket.on("message", (data) => received.push(String(data)));
        socket.on("close", (code) => codes.push(code));
        socket.send(JSON.stringify([2, "a", "Reset", { type: "Soft" }]));
      });
      tcp.uncork();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    let handled = 0;
    const connecting = connectWebSocket(createStation({ offers: [offer16] }), {
      url: `ws://127.0.0.1:${port}`,
      identity: "CP1",
      client: client(),
      onSession(session) {
        onCall(session, "Reset", () => {
          handled += 1;
          return { status: "Accepted" };
        });
        throw new Error("no");
      },
    });
    await expect(connecting).rejects.toThrow(new Error("no"));
    await until(() => codes.length === 1, 5000);
    expect({ handled, received }).toEqual({ handled: 0, received: [] });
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
    [
      "gives the promise of another realm",
      (): unknown => runInNewContext('Promise.reject(new Error("lost"))'),
      new TypeError("The onSession of a connection must not be asynchronous"),
    ],
    [
      "gives a thenable",
      () => thenable((_, reject) => reject(new Error("lost"))),
      new TypeError("The onSession of a connection must not be asynchronous"),
    ],
    [
      "gives a thenable that throws",
      () =>
        thenable(() => {
          throw new Error("lost");
        }),
      new TypeError("The onSession of a connection must not be asynchronous"),
    ],
  ])("that %s closes the connection and the connector", async (_, fail, error) => {
    // The CSMS sent a CALL with its answer to each handshake.
    const calls = ['[2,"a","Reset",{"type":"Soft"}]'];
    let handled = 0;
    const handle = (session: unknown) =>
      untyped(onCall, session, "Reset", () => {
        handled += 1;
        return accepted;
      });

    // On the first connection.
    const first = reconnectingConnector({
      first: calls,
      onSession(session) {
        handle(session);
        return fail();
      },
    });
    const connecting = first.connect();
    const refused = first.open(0);
    await expect(connecting).rejects.toThrow(error);
    await first.flush();
    expect(refused.closes).toEqual([1011]);
    expect(first.scheduled()).toEqual([]);
    expect(handled).toBe(0);
    // Its identity is free.
    void first.connect().catch(() => {});
    expect(first.opened).toHaveLength(2);

    // On a reconnection.
    let sessions = 0;
    const { time, connection, socket, open, flush, told } = await connectedConnector({
      first: calls,
      onSession(session) {
        handle(session);
        return (sessions += 1) > 1 ? fail() : undefined;
      },
    });
    await flush();
    // That of the connection whose `onSession` returned.
    expect(handled).toBe(1);
    socket.ends(1006, false);
    await flush();
    await time.advance(1000);
    const next = open(1);
    await flush();
    expect(next.closes).toEqual([1011]);
    expect(handled).toBe(1);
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
