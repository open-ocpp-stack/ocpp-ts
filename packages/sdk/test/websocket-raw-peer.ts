// An SDK endpoint on real WebSocket sockets on the loopback, and a raw `ws` peer
// that sends it hand-written frames (#112). Silence is bounded by a sentinel:
// after the frames under test the peer sends a valid CALL, and the frames are
// read once its answer arrives, so a frame written in between would be seen first.
// Each test file that uses it calls `closeAll` of websocket-loopback in `afterEach`.
import { expect } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation, onCall } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { later, loopback, until } from "./websocket-loopback.js";
import { offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

type Offer = typeof offer16 | typeof offer201 | typeof offer21;
export type Version = Offer["version"];

const noPing = { pingIntervalMs: 0 };
const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 } as const;
export const versions: readonly Version[] = ["1.6", "2.0.1", "2.1"];
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };

/** A raw `ws` peer of an SDK endpoint, and the text frames the endpoint wrote to it. */
export interface Peer {
  readonly written: string[];
  readonly send: (raw: string) => void;
  /** A valid CALL the endpoint answers, and its answer. */
  readonly sentinel: { readonly call: string; readonly answer: string };
  readonly closed: () => boolean;
  /**
   * From now on, sends back each error frame (type 4 or 5) the endpoint writes,
   * as `answer` gives it: by default, that frame unchanged.
   */
  readonly echoErrors: (answer?: (frame: string) => readonly string[]) => void;
  /** How many error frames were sent back. */
  readonly echoed: () => number;
  /** The session of the SDK endpoint. */
  readonly session: unknown;
  /** A CALL the endpoint may send, and the payload that answers it. */
  readonly exchange: { readonly action: string; readonly response: object };
}

/** An SDK CSMS behind listenWebSocket, and a raw `ws` client as the station. */
async function sdkCsms(version: Version): Promise<Peer> {
  // The listener gives no handle on its sessions: the middleware takes it.
  let session: unknown;
  const bind: Middleware = (context, next) => {
    if (session === undefined) {
      ({ session } = context);
      untyped(onCall, context.session, "Heartbeat", () => heartbeat);
    }
    return next();
  };
  const csms = createCsms({ offers: [offers[version]], middleware: [bind] });
  const { server, url } = await loopback();
  const listener = listenWebSocket(csms, { server, limits: noPing });
  later(() => close(listener));
  const ws = new WebSocket(`${url}/ocpp/CP1`, [`ocpp${version}`], { perMessageDeflate: false });
  later(() => void ws.terminate());
  return rawPeer(
    ws,
    {
      call: '[2,"sentinel","Heartbeat",{}]',
      answer: `[3,"sentinel",${JSON.stringify(heartbeat)}]`,
    },
    () => session,
    { action: "ClearCache", response: { status: "Accepted" } },
  );
}

/** An SDK station behind connectWebSocket, and a raw `ws` server as the CSMS. */
async function sdkStation(version: Version): Promise<Peer> {
  const { http, url } = await loopback();
  const server = new WebSocketServer({
    server: http,
    perMessageDeflate: false,
    handleProtocols: () => `ocpp${version}`,
  });
  later(() => {
    // ws waits for its clients before it closes.
    for (const client of server.clients) client.terminate();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const accepted = new Promise<WebSocket>((resolve) => server.once("connection", resolve));
  const connection = unwrap(
    await connectWebSocket(createStation({ offers: [offers[version]] }), {
      url: `${url}/ocpp`,
      identity: "CP1",
      client: wsClient(WebSocket),
      limits: noPing,
    }),
  );
  later(() => close(connection));
  untyped(onCall, connection.session, "ClearCache", () => ({ status: "Accepted" }));
  return rawPeer(
    await accepted,
    {
      call: '[2,"sentinel","ClearCache",{}]',
      answer: '[3,"sentinel",{"status":"Accepted"}]',
    },
    () => connection.session,
    { action: "Heartbeat", response: heartbeat },
  );
}

async function rawPeer(
  ws: WebSocket,
  sentinel: Peer["sentinel"],
  session: () => unknown,
  exchange: Peer["exchange"],
): Promise<Peer> {
  const written: string[] = [];
  let closed = false;
  let echo: ((frame: string) => readonly string[]) | undefined;
  let echoed = 0;
  ws.on("message", (data: Buffer, binary: boolean) => {
    if (binary) return;
    const text = data.toString();
    written.push(text);
    if (echo && /^\[[45],/.test(text)) {
      echoed += 1;
      for (const frame of echo(text)) ws.send(frame);
    }
  });
  ws.on("close", () => {
    closed = true;
  });
  if (ws.readyState !== WebSocket.OPEN) {
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
  }
  return {
    written,
    send: (raw) => ws.send(raw),
    sentinel,
    closed: () => closed,
    echoErrors: (answer = (frame) => [frame]) => {
      echo = answer;
    },
    echoed: () => echoed,
    get session() {
      return session();
    },
    exchange,
  };
}

/**
 * Sends `frames`, then the sentinel CALL, and gives what the endpoint wrote
 * once the sentinel is answered, the answer left out. The session is still
 * open: the sentinel was answered and the socket did not close.
 */
export async function replay(peer: Peer, frames: readonly string[]): Promise<string[]> {
  for (const frame of frames) peer.send(frame);
  peer.send(peer.sentinel.call);
  await until(() => peer.written.includes(peer.sentinel.answer));
  expect(peer.closed()).toBe(false);
  expect(peer.written.at(-1)).toBe(peer.sentinel.answer);
  return peer.written.slice(0, -1);
}

/** The CALLERROR a version owes, with the empty description and details the session writes. */
export const callError = (id: string, code: string): string =>
  JSON.stringify([4, id, code, "", {}]);

export const sides = [
  ["CSMS behind listenWebSocket, with a raw ws station", sdkCsms],
  ["station behind connectWebSocket, with a raw ws CSMS", sdkStation],
] as const;
