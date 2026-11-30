// A station that reconnects to a CSMS of this SDK over real sockets on the
// loopback (ADR 0012, ADR 0016, T101, T102, T105): the listener stops and
// starts again on the same port, the station connects again with a new
// connection id, and the CALL in flight at the stop reaches no new session.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { call, createCsms, createStation, onEvent } from "../src/index.js";
import type { EndpointEvent, Middleware } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import { retryBackOff } from "../src/transports/websocket/backoff.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";
import { offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const noPing = { pingIntervalMs: 0 };
type Station = ReturnType<typeof createStation<readonly [typeof offer16]>>;

/** The next event of `type` of `station` that `matches`, within 2 s. */
function next<T extends EndpointEvent["type"]>(
  station: Station,
  type: T,
  matches: (event: Extract<EndpointEvent, { type: T }>) => boolean = () => true,
): Promise<Extract<EndpointEvent, { type: T }>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`No ${type} within 2 s`));
    }, 2000);
    const off = onEvent(station, type, (event) => {
      if (!matches(event)) return;
      clearTimeout(timer);
      off();
      resolve(event);
    });
  });
}

/** A CSMS that keeps the CALLs of each session, and answers none of its first session. */
function csmsOf() {
  const sessions: unknown[] = [];
  const received: { readonly session: number; readonly messageId: string }[] = [];
  const keep: Middleware = (context, proceed) => {
    if (!sessions.includes(context.session)) sessions.push(context.session);
    const session = sessions.indexOf(context.session);
    received.push({ session, messageId: context.messageId });
    // The first session never answers: its CALL stays in flight.
    return session === 0 ? new Promise(() => {}) : proceed();
  };
  return { csms: createCsms({ offers: [offer16], middleware: [keep] }), sessions, received };
}

describe("a station with reconnect, whose CSMS stops and starts again", () => {
  it("connects again with a new connection, which carries no call of the old one", async () => {
    const { http, server, url } = await loopback();
    // While no listener takes the upgrades, the CSMS refuses them at once: an
    // attempt then fails on the network, and the first connection keeps the
    // default handshake budget (10 s), beyond a stall of the event loop (#254).
    let refused = 0;
    http.on("upgrade", (_request, socket) => {
      if (http.listenerCount("upgrade") > 1) return;
      refused += 1;
      socket.destroy();
    });
    const { csms, sessions, received } = csmsOf();
    const first = listenWebSocket(csms, { server, limits: noPing });
    later(() => close(first));

    const station: Station = createStation({ offers: [offer16] });
    const scheduled: number[] = [];
    onEvent(station, "reconnect-scheduled", (event) => void scheduled.push(event.attempt));
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: wsClient(WebSocket),
        // The default handshake budget: the attempts while the CSMS is stopped
        // are refused, and fail on the network rather than on a timeout.
        limits: noPing,
        reconnect: { backoff: retryBackOff({ waitMinimum: 20, randomRange: 0, repeatTimes: 2 }) },
      }),
    );
    later(() => close(connection));
    const { connectionId: lostId, session: lost } = connection;

    const inFlight = untyped(call, lost, "Heartbeat", {}) as Promise<unknown>;
    await until(() => received.length === 1, 2000);
    const lostCall = received[0]?.messageId;

    const ended = next(station, "connection-closed");
    // An attempt while the CSMS is stopped fails, and the next one is scheduled.
    const failed = next(station, "reconnect-scheduled", ({ attempt }) => attempt === 2);
    await close(first);
    expect(await ended).toMatchObject({ connectionId: lostId });
    expect(await inFlight).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    await failed;
    expect(refused).toBeGreaterThan(0);

    const opened = next(station, "connection-opened");
    const second = listenWebSocket(csms, {
      server: wsServerAdapter(WebSocketServer, http),
      limits: noPing,
    });
    later(() => close(second));
    const { connectionId } = await opened;
    // The connector takes the connection once its attempt resolved, after the event.
    await until(() => connection.state === "connected", 2000);
    expect(connection.connectionId).toBe(connectionId);
    expect(connectionId).not.toBe(lostId);
    expect(connection.session).not.toBe(lost);

    // A call of the new session reaches the CSMS after anything written before it.
    void untyped(call, connection.session, "Heartbeat", {});
    await until(() => received.length === 2, 2000);
    expect(sessions).toHaveLength(2);
    expect(received.filter(({ session }) => session === 1)).toHaveLength(1);
    expect(received[1]?.messageId).not.toBe(lostCall);

    const attempts = scheduled.length;
    await close(connection);
    expect(connection.state).toBe("closed");
    // Beyond the longest delay of the backoff: no attempt follows the close.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(scheduled).toHaveLength(attempts);
    expect(connection.state).toBe("closed");
  });
});
