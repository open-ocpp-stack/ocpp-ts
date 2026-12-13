// A station and a CSMS of this SDK over real sockets on the loopback (ADR
// 0016): connectWebSocket through each client, listenWebSocket through the ws
// server adapter. The listener gives no handle on its sessions (#25 report):
// the CSMS takes each one from the context of its middleware.
import { connect } from "node:net";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { call, createCsms, createStation, onCall, onEvent, onSend, send } from "../src/index.js";
import type { EndpointEvent, Middleware } from "../src/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";
import { offer12, offer15, offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

type Offer = typeof offer12 | typeof offer15 | typeof offer16 | typeof offer201 | typeof offer21;
const noPing = { pingIntervalMs: 0 };
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "10" }] };

/** A CSMS listening on the loopback, which answers a Heartbeat and takes the SENDs. */
async function listening(offer: Offer) {
  const told: string[] = [];
  const received: unknown[] = [];
  let session: unknown;
  const bind: Middleware = (context, next) => {
    if (session === undefined) {
      session = context.session;
      untyped(onCall, session, "Heartbeat", () => {
        told.push("Heartbeat");
        return heartbeat;
      });
      if (offer.version === "2.1") {
        untyped(onSend, session, "NotifyPeriodicEventStream", (sent: unknown) => {
          received.push(sent);
        });
      }
    }
    return next();
  };
  const csms = createCsms({ offers: [offer], middleware: [bind] });
  const rejected: EndpointEvent[] = [];
  // Before the listener: no event is missed.
  onEvent(csms, "handshake-rejected", (event) => void rejected.push(event));
  onEvent(csms, "session-opened", () => void told.push("session-opened"));
  const { server, url, http } = await loopback();
  later(() => close(listener));
  const listener = listenWebSocket(csms, { server, limits: noPing });
  return { url, http, told, received, rejected, session: () => session };
}

/** Each client, and what it gives when the server selects no subprotocol. */
const clients: readonly (readonly [string, () => ClientAdapter, unknown])[] = [
  ["wsClient", () => wsClient(WebSocket), { kind: "subprotocol-absent" }],
  // The WebSocket of Node (undici) fails it itself, and tells nothing.
  ["globalClient", () => globalClient(), { kind: "network" }],
];

const connecting = (offers: readonly [Offer, ...Offer[]], url: string, client: ClientAdapter) =>
  connectWebSocket(createStation({ offers }), {
    url: `${url}/ocpp`,
    identity: "CP1",
    client,
    limits: noPing,
  });

describe.each(clients)("a station through %s", (_name, client, absent) => {
  it.each([offer12, offer15, offer16, offer201, offer21])(
    "carries the calls of both sides in $version",
    async (offer) => {
      const csms = await listening(offer);
      const connection = unwrap(await connecting([offer], csms.url, client()));
      later(() => close(connection));
      const { session } = connection;
      expect(session.version).toBe(offer.version);
      untyped(onCall, session, "ClearCache", () => ({ status: "Accepted" }));

      expect(await untyped(call, session, "Heartbeat", {})).toStrictEqual({
        ok: true,
        value: heartbeat,
      });
      expect(await untyped(call, csms.session(), "ClearCache", {})).toStrictEqual({
        ok: true,
        value: { status: "Accepted" },
      });
      if (offer.version === "2.1") {
        expect(await untyped(send, session, "NotifyPeriodicEventStream", stream)).toMatchObject({
          ok: true,
        });
        await until(() => csms.received.length > 0);
        expect(csms.received).toStrictEqual([stream]);
      }
      expect(csms.told).toStrictEqual(["session-opened", "Heartbeat"]);
    },
  );

  it("gets no session from a CSMS that offers none of its versions", async () => {
    const csms = await listening(offer201);
    const result = await connecting([offer16], csms.url, client());
    expect(result).toStrictEqual({ ok: false, error: absent });
    expect(csms.rejected).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "subprotocol-mismatch" } },
    ]);
    expect(csms.told).toStrictEqual([]);
  });
});

describe.each(clients)("a station through %s that closes its connector", (_name, client) => {
  it("closes with 1000 cleanly, and the CSMS reads the 1000 it sent", async () => {
    const csms = createCsms({ offers: [offer16] });
    const received: EndpointEvent[] = [];
    onEvent(csms, "connection-closed", (event) => void received.push(event));
    const { server, url } = await loopback();
    const listener = listenWebSocket(csms, { server, limits: noPing });
    later(() => close(listener));
    const station = createStation({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    onEvent(station, "connection-closed", (event) => void told.push(event));
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: client(),
        limits: noPing,
      }),
    );

    await close(connection);
    await until(() => received.length > 0);
    expect(connection.state).toBe("closed");
    expect(told).toMatchObject([
      { type: "connection-closed", code: 1000, clean: true, initiator: "local" },
    ]);
    expect(received).toMatchObject([
      { type: "connection-closed", code: 1000, clean: true, initiator: "peer" },
    ]);
  });
});

describe("a server that selects a subprotocol the station did not offer", () => {
  it.each<readonly [string, () => ClientAdapter, unknown]>([
    [
      "wsClient",
      () => wsClient(WebSocket),
      { kind: "subprotocol-mismatch", offered: ["ocpp1.6"], selected: "ocpp2.1" },
    ],
    // The WHATWG WebSocket fails it itself, and tells nothing.
    ["globalClient", () => globalClient(), { kind: "network" }],
  ])("gives no session through %s", async (_name, client, failure) => {
    const { http, url } = await loopback();
    const server = new WebSocketServer({ server: http, handleProtocols: () => "ocpp2.1" });
    later(() => {
      // ws waits for its clients before it closes.
      for (const client of server.clients) client.terminate();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const station = createStation({ offers: [offer16] });
    const opened: EndpointEvent[] = [];
    onEvent(station, "session-opened", (event) => void opened.push(event));
    expect(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: client(),
        limits: noPing,
      }),
    ).toStrictEqual({ ok: false, error: failure });
    expect(opened).toStrictEqual([]);
  });
});

describe("a frame that comes with the handshake", () => {
  it("is delivered after session-opened", async () => {
    const csms = await listening(offer16);
    const { port } = csms.http.address() as AddressInfo;
    const socket = connect(port, "127.0.0.1");
    later(() => void socket.destroy());
    const answers: Buffer[] = [];
    socket.on("data", (data: Buffer) => answers.push(data));
    // A text frame masked with a key of zeros, so its payload reads as is.
    const text = Buffer.from('[2,"m1","Heartbeat",{}]');
    const frame = Buffer.concat([Buffer.from([0x81, 0x80 | text.length, 0, 0, 0, 0]), text]);
    const upgrade = [
      "GET /ocpp/CP1 HTTP/1.1",
      "Host: 127.0.0.1",
      "Connection: Upgrade",
      "Upgrade: websocket",
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Version: 13",
      "Sec-WebSocket-Protocol: ocpp1.6",
      "",
      "",
    ].join("\r\n");
    // One write: ws finds the frame in the head of the upgrade, which it reads
    // after the session opened. That the bridge holds a frame told during the
    // open is websocket-bridge.test.ts's ("is kept until the session subscribes").
    socket.write(Buffer.concat([Buffer.from(upgrade), frame]));
    await until(() => csms.told.length === 2);
    expect(csms.told).toStrictEqual(["session-opened", "Heartbeat"]);
    await until(() => Buffer.concat(answers).includes('[3,"m1"'));
  });
});

describe("the connection a CSMS is given", () => {
  /** A CSMS on the loopback, whose listener gives each connection to `onConnection`. */
  async function accepting(onConnection: (connection: unknown) => unknown) {
    const csms = createCsms({ offers: [offer16] });
    const told: string[] = [];
    onEvent(csms, "session-opened", ({ connectionId }) => void told.push(`opened ${connectionId}`));
    const { server, url } = await loopback();
    const listener = listenWebSocket(csms, {
      server,
      limits: noPing,
      onConnection: (connection) => {
        told.push(`given ${connection.connectionId}`);
        return onConnection(connection);
      },
    });
    later(() => close(listener));
    return { url, told };
  }

  /** A station that answers ClearCache from its first CALL on. */
  const answering = (identity: string, url: string) => {
    const clear: Middleware = (context, next) => {
      untyped(onCall, context.session, "ClearCache", () => ({ status: "Accepted" }));
      return next();
    };
    const station = createStation({ offers: [offer16], middleware: [clear] });
    return connectWebSocket(station, {
      url: `${url}/ocpp`,
      identity,
      client: wsClient(WebSocket),
      limits: noPing,
    });
  };

  it("lets the CSMS call a station that has sent nothing yet", async () => {
    const given: { connectionId: string; identity: string; session: unknown }[] = [];
    const calls: Promise<unknown>[] = [];
    const csms = await accepting((connection) => {
      const handle = connection as (typeof given)[number];
      given.push(handle);
      calls.push(untyped(call, handle.session, "ClearCache", {}) as Promise<unknown>);
    });
    const connection = unwrap(await answering("CP1", csms.url));
    later(() => close(connection));
    await until(() => calls.length === 1);
    expect(await calls[0]).toStrictEqual({ ok: true, value: { status: "Accepted" } });
    const [handle] = given;
    expect(handle).toMatchObject({ identity: "CP1" });
    expect(Object.keys(handle ?? {}).toSorted()).toStrictEqual([
      "connectionId",
      "identity",
      "session",
    ]);
    expect(Object.isFrozen(handle)).toBe(true);
    // Once per connection, after its session-opened.
    expect(csms.told).toStrictEqual([
      `opened ${handle?.connectionId}`,
      `given ${handle?.connectionId}`,
    ]);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("Faulty");
      },
    ],
    ["rejects", () => Promise.reject(new Error("Faulty"))],
  ])("keeps the listener and its connections when it %s", async (_name, faulty) => {
    const csms = await accepting(faulty);
    const first = unwrap(await answering("CP1", csms.url));
    later(() => close(first));
    const second = unwrap(await answering("CP2", csms.url));
    later(() => close(second));
    await until(() => csms.told.length === 4);
    // The CSMS has no Heartbeat handler: its CALLERROR comes over a live connection.
    for (const { session } of [first, second]) {
      expect(await untyped(call, session, "Heartbeat", {})).toMatchObject({
        ok: false,
        error: { kind: "remote" },
      });
    }
  });
});
