// A listener that closes with a drain over real sockets on the loopback (#27):
// the CALL of a station in flight gets its reply, then the station sees the
// close of the CSMS, 1001. The ws server adapter and the ws client, on
// 127.0.0.1 port 0.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent, Middleware } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { deferred } from "./rpc-integration-pair.js";
import {
  closeAll,
  connections,
  later,
  loopback,
  recordedServer,
  until,
} from "./websocket-loopback.js";
import { offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const noPing = { pingIntervalMs: 0 };
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };

describe("a listener closing with a drain over the loopback", () => {
  it("answers the CALL in flight, then closes the connection with 1001", async () => {
    const handling = deferred();
    const gate = deferred();
    let bound = false;
    const bind: Middleware = (context, next) => {
      if (!bound) {
        bound = true;
        untyped(onCall, context.session, "Heartbeat", async () => {
          handling.resolve(undefined);
          await gate.promise;
          return heartbeat;
        });
      }
      return next();
    };
    const csms = createCsms({ offers: [offer16], middleware: [bind] });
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
        client: wsClient(WebSocket),
        limits: noPing,
      }),
    );
    later(() => close(connection));

    const replied = untyped(call, connection.session, "Heartbeat", {}) as Promise<unknown>;
    await handling.promise;
    const closing = close(listener, { drain: 5000 });
    expect(listener.state).toBe("closing");
    setTimeout(() => gate.resolve(undefined), 50);
    expect(await replied).toStrictEqual({ ok: true, value: heartbeat });
    await closing;
    expect(listener.state).toBe("closed");
    // The CSMS side ends with its socket; the ws client of the station may
    // tell its close a little later. Closing the station before then would
    // end it with 1000, locally, and race the 1001 under test.
    await vi.waitFor(() => expect(told).not.toHaveLength(0), { timeout: 2000 });
    await close(connection);
    expect(told).toMatchObject([{ type: "connection-closed", code: 1001, initiator: "peer" }]);
  });

  it("leaves no ws socket and no TCP connection on the server once closed", async () => {
    const recorded = recordedServer();
    const csms = createCsms({ offers: [offer16] });
    const { server, url, http } = await loopback(recorded.Wss);
    const listener = listenWebSocket(csms, { server, limits: noPing });
    later(() => close(listener));
    const connection = unwrap(
      await connectWebSocket(createStation({ offers: [offer16] }), {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: wsClient(WebSocket),
        limits: noPing,
      }),
    );
    later(() => close(connection));
    const before = { clients: recorded.clients(), connections: await connections(http) };

    await close(listener, { drain: 1000 });
    // The close of the server-side socket, which follows that of its TCP connection.
    await until(() => recorded.closed() === 1, 2000);
    expect(before).toStrictEqual({ clients: 1, connections: 1 });
    expect(recorded.clients()).toBe(0);
    expect(await connections(http)).toBe(0);
  });
});
