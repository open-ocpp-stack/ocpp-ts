// Real sockets on the loopback for the WebSocket tests: an HTTP server on
// 127.0.0.1, port 0, and a raw upgrade request. Everything opened here is
// closed by `closeAll`, which each test file calls in `afterEach`.
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

import { WebSocketServer } from "ws";

import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";

const cleanups: (() => Promise<void> | void)[] = [];

/** Closes, in reverse order, what was opened since the last call. */
export async function closeAll(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

/** Runs `cleanup` in the next {@link closeAll}. */
export function later(cleanup: () => Promise<void> | void): void {
  cleanups.push(cleanup);
}

/** An HTTP server listening on the loopback, with its `ws` adapter. */
export async function loopback() {
  const http: Server = createServer();
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  later(
    () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  );
  const { port } = http.address() as AddressInfo;
  return { http, server: wsServerAdapter(WebSocketServer, http), url: `ws://127.0.0.1:${port}` };
}

/** What a server answered to a raw upgrade request. */
export interface RawAnswer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
}

/** Upgrades by hand, and gives the raw socket, to write frames as they are. */
export function rawSocket(
  url: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const sent = request(`${url.replace(/^ws/, "http")}${path}`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
        ...headers,
      },
    });
    sent.on("upgrade", (_response, socket) => {
      later(() => void socket.destroy());
      resolve(socket);
    });
    sent.on("response", () => reject(new Error("Not upgraded")));
    sent.on("error", reject);
    sent.end();
  });
}

/** Sends an upgrade request by hand, to read the answer as it is. */
export function rawUpgrade(
  url: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<RawAnswer> {
  return new Promise((resolve, reject) => {
    const sent = request(`${url.replace(/^ws/, "http")}${path}`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
        ...headers,
      },
    });
    sent.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve({ status: response.statusCode ?? 0, headers: response.headers });
    });
    sent.on("response", (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, headers: response.headers });
    });
    sent.on("error", reject);
    sent.end();
  });
}
