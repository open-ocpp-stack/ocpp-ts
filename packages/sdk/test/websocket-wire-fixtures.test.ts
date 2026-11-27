// Both directions of a WebSocket connection carry the frames a memory link
// carries for the same exchange (#25, acceptance criterion 3): the text frames
// each side writes are recorded on both transports and compared with one
// fixture per version. Each endpoint takes its ids from a counter, so they are fixed.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall, onSend, send } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import type { ServerAdapter } from "../src/transports/websocket/core/server.js";
import type { Socket } from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback } from "./websocket-loopback.js";
import { countingIds, offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

type Offer = typeof offer16 | typeof offer201 | typeof offer21;
type Side = "station" | "csms";
type Wire = readonly [from: Side, raw: string];

const noPing = { pingIntervalMs: 0 };
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "10" }] };

/** What each side writes: a CALL each way, then, in 2.1, a SEND of the station. */
const calls: readonly Wire[] = [
  ["station", '[2,"2","Heartbeat",{}]'],
  ["csms", '[3,"2",{"currentTime":"2026-01-01T00:00:00.000Z"}]'],
  ["csms", '[2,"2","ClearCache",{}]'],
  ["station", '[3,"2",{"status":"Accepted"}]'],
];
const fixtures: readonly (readonly [Offer, readonly Wire[]])[] = [
  [offer16, calls],
  [offer201, calls],
  [
    offer21,
    [
      ...calls,
      [
        "station",
        '[6,"3","NotifyPeriodicEventStream",{"id":0,"pending":0,"basetime":"2026-01-01T00:00:00Z","data":[{"t":0,"v":"10"}]}]',
      ],
    ],
  ],
];

const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 200) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** Endpoints that answer the exchange, and the SENDs the CSMS took. */
function endpoints(offer: Offer) {
  const received: unknown[] = [];
  let csmsSession: unknown;
  // The listener gives no handle on its sessions: the middleware takes it.
  const bind: Middleware = (context, next) => {
    if (csmsSession === undefined) {
      csmsSession = context.session;
      untyped(onCall, csmsSession, "Heartbeat", () => heartbeat);
      if (offer.version === "2.1") {
        untyped(onSend, csmsSession, "NotifyPeriodicEventStream", (sent: unknown) => {
          received.push(sent);
        });
      }
    }
    return next();
  };
  return {
    station: createStation({ offers: [offer], ids: countingIds() }),
    csms: createCsms({ offers: [offer], ids: countingIds(), middleware: [bind] }),
    received,
    csmsSession: () => csmsSession,
  };
}

/** Runs the exchange from the station's session, one message at a time. */
async function exchange(
  offer: Offer,
  station: unknown,
  csms: () => unknown,
  received: readonly unknown[],
): Promise<void> {
  untyped(onCall, station, "ClearCache", () => ({ status: "Accepted" }));
  expect(await untyped(call, station, "Heartbeat", {})).toStrictEqual({
    ok: true,
    value: heartbeat,
  });
  expect(await untyped(call, csms(), "ClearCache", {})).toStrictEqual({
    ok: true,
    value: { status: "Accepted" },
  });
  if (offer.version === "2.1") {
    expect(await untyped(send, station, "NotifyPeriodicEventStream", stream)).toMatchObject({
      ok: true,
    });
    await until(() => received.length > 0);
  }
}

/** Records each text frame `socket` is asked to write. */
function recorded(socket: Socket, from: Side, wire: Wire[]): void {
  const write = socket.send.bind(socket);
  socket.send = (text) => {
    wire.push([from, text]);
    write(text);
  };
  const complete = socket.sendWithCompletion?.bind(socket);
  if (complete !== undefined) {
    socket.sendWithCompletion = (text, done) => {
      wire.push([from, text]);
      complete(text, done);
    };
  }
}

function recordingServer(server: ServerAdapter, wire: Wire[]): ServerAdapter {
  return {
    listen: (upgrade, limits) =>
      server.listen(
        (request) =>
          upgrade({
            connection: request.connection,
            protocols: request.protocols,
            accept: (protocol, done) =>
              request.accept(protocol, (socket) => {
                if (socket !== undefined) recorded(socket, "csms", wire);
                done(socket);
              }),
            refuse: (status) => request.refuse(status),
            abort: () => request.abort(),
          }),
        limits,
      ),
  };
}

function recordingClient(client: ClientAdapter, wire: Wire[]): ClientAdapter {
  return {
    open: (url, protocols, limits, done) =>
      client.open(url, protocols, limits, (outcome) => {
        if (outcome.kind === "open") recorded(outcome.socket, "station", wire);
        done(outcome);
      }),
  };
}

describe.each(fixtures)("the wire of $version", (offer, fixture) => {
  it("is the fixture over a memory link", async () => {
    const wire: Wire[] = [];
    const link = createMemoryLink({
      intercept: ({ from, raw }) => {
        wire.push([from, raw]);
        return { kind: "deliver" };
      },
    });
    const sides = endpoints(offer);
    const sessions = unwrap(connectMemory(sides.station, sides.csms, { link }));
    await exchange(offer, sessions.station, () => sessions.csms, sides.received);
    expect(wire).toStrictEqual(fixture);
  });

  it("is the fixture over a WebSocket on the loopback", async () => {
    const wire: Wire[] = [];
    const sides = endpoints(offer);
    const { server, url } = await loopback();
    const listener = listenWebSocket(sides.csms, {
      server: recordingServer(server, wire),
      limits: noPing,
    });
    later(() => close(listener));
    const connection = unwrap(
      await connectWebSocket(sides.station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: recordingClient(wsClient(WebSocket), wire),
        limits: noPing,
      }),
    );
    later(() => close(connection));
    await exchange(offer, connection.session, sides.csmsSession, sides.received);
    expect(wire).toStrictEqual(fixture);
  });
});
