// Real sockets on the loopback for the WebSocket tests: an HTTP server on
// 127.0.0.1, port 0, and a raw upgrade request. Everything opened here is
// closed by `closeAll`, which each test file calls in `afterEach`.
import { createHash, randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import { createServer as createTcpServer } from "node:net";
import type { AddressInfo, Socket as TcpSocket } from "node:net";
import type { Duplex } from "node:stream";

import { WebSocketServer } from "ws";

import { onEvent } from "../src/index.js";
import type { Endpoint, EndpointEvent, Offers } from "../src/index.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import type { WsServerClass } from "../src/transports/websocket/adapters/ws-server.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import type { ServerAdapter } from "../src/transports/websocket/core/server.js";
import type { Socket } from "../src/transports/websocket/core/socket.js";

const cleanups: (() => Promise<void> | void)[] = [];

/** Closes, in reverse order, what was opened since the last call. */
export async function closeAll(): Promise<void> {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
}

/** Runs `cleanup` in the next {@link closeAll}. */
export function later(cleanup: () => Promise<void> | void): void {
  cleanups.push(cleanup);
}

/** Waits until `check` holds, polling every 5 ms, within `timeoutMs`. */
export async function until(check: () => boolean, timeoutMs = 1000): Promise<void> {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > timeoutMs / 5) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** An HTTP server listening on the loopback, with its `ws` adapter. */
export async function loopback(Wss: WsServerClass = WebSocketServer) {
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
  return { http, server: wsServerAdapter(Wss, http), url: `ws://127.0.0.1:${port}` };
}

/**
 * A `WebSocketServer` class to give {@link loopback}: it keeps each server the
 * adapter builds, to read its real `clients`, and counts the server-side
 * sockets whose `close` came.
 */
export function recordedServer() {
  const servers: WebSocketServer[] = [];
  let closed = 0;
  class Recorded extends WebSocketServer {
    constructor(...args: ConstructorParameters<typeof WebSocketServer>) {
      super(...args);
      servers.push(this);
    }

    override handleUpgrade(
      ...[request, socket, head, done]: Parameters<WebSocketServer["handleUpgrade"]>
    ): void {
      super.handleUpgrade(request, socket, head, (ws, upgraded) => {
        ws.on("close", () => void (closed += 1));
        done(ws, upgraded);
      });
    }
  }
  return {
    Wss: Recorded,
    servers,
    /** The sockets the servers track, open or closing. */
    clients: (): number => servers.reduce((count, server) => count + server.clients.size, 0),
    closed: (): number => closed,
  };
}

/** The TCP connections `http` holds, upgraded ones included. */
export const connections = (http: Server): Promise<number> =>
  new Promise((resolve, reject) =>
    http.getConnections((error, count) => (error ? reject(error) : resolve(count))),
  );

/**
 * A peer on the loopback that never reads: a TCP server that answers the
 * upgrade by hand, with no extension and the first subprotocol the client
 * offered, then pauses the socket. What the client sends piles up in the
 * kernel buffers, then in the client. `sockets` are those it accepted.
 */
export async function stalledPeer() {
  const sockets: TcpSocket[] = [];
  const server = createTcpServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => {});
    let head = "";
    const read = (data: Buffer): void => {
      head += data.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      socket.off("data", read);
      socket.pause();
      const header = (name: string): string =>
        new RegExp(`^${name}:[ \\t]*(.*?)[ \\t]*$`, "im").exec(head.slice(0, end))?.[1] ?? "";
      const accept = createHash("sha1")
        .update(`${header("Sec-WebSocket-Key")}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      const protocol = header("Sec-WebSocket-Protocol").split(",")[0]?.trim() ?? "";
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n` +
          (protocol === "" ? "" : `Sec-WebSocket-Protocol: ${protocol}\r\n`) +
          "\r\n",
      );
    };
    socket.on("data", read);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  later(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { sockets, url: `ws://127.0.0.1:${port}` };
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

/**
 * A station on a raw socket that completes the upgrade, then never reads:
 * what a server sends it piles up in the kernel buffers, then in the server.
 * It can still write, as {@link maskedText} frames; an error on its socket
 * is ignored.
 */
export async function stalledStation(
  url: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Duplex> {
  const station = await rawSocket(url, path, headers);
  // A write after the server ended the connection fails with EPIPE or
  // ECONNRESET: the test reads the end from the SDK's events, not from here.
  station.on("error", () => {});
  station.pause();
  return station;
}

/** A text frame from a station: masked, with a zero key, under 126 bytes. */
export function maskedText(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  if (payload.length > 125) throw new RangeError("A masked text of this helper takes 125 bytes");
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length, 0, 0, 0, 0]), payload]);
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

/**
 * What the runtime tells a socket's core listener, as `text:<length>`,
 * `oversized`, `error` and `pong`: proves which side refused a frame, ws or
 * the bridge.
 */
function spied(socket: Socket, seen: string[]): void {
  const listen = socket.listen.bind(socket);
  socket.listen = (next) =>
    listen({
      text: (data) => {
        seen.push(`text:${data.length}`);
        next.text(data);
      },
      oversized: () => {
        seen.push("oversized");
        next.oversized();
      },
      binary: () => next.binary(),
      close: (code, clean) => next.close(code, clean),
      // The code a runtime gives with a failed connection is passed on: a spy
      // that dropped it would change what the bridge ends with.
      error: (closing) => {
        seen.push(closing === undefined ? "error" : `error:${closing}`);
        next.error(closing);
      },
      pong: () => {
        seen.push("pong");
        next.pong();
      },
    });
}

/** `server`, which gives `accepted` each socket it accepts, before the listener takes it. */
export function tapServer(
  server: ServerAdapter,
  accepted: (socket: Socket) => void,
): ServerAdapter {
  return {
    listen: (upgrade, limits) =>
      server.listen(
        (request) =>
          upgrade({
            connection: request.connection,
            protocols: request.protocols,
            accept: (protocol, done) =>
              request.accept(protocol, (socket) => {
                if (socket !== undefined) accepted(socket);
                done(socket);
              }),
            refuse: (status) => request.refuse(status),
            abort: () => request.abort(),
          }),
        limits,
      ),
  };
}

/** `server`, whose accepted sockets tell `seen` what reaches their listener. */
export function spyServer(server: ServerAdapter, seen: string[]): ServerAdapter {
  return tapServer(server, (socket) => spied(socket, seen));
}

/** `client`, whose open sockets tell `seen` what reaches their listener. */
export function spyClient(client: ClientAdapter, seen: string[]): ClientAdapter {
  return {
    open: (url, protocols, limits, done) =>
      client.open(url, protocols, limits, (outcome) => {
        if (outcome.kind === "open") spied(outcome.socket, seen);
        done(outcome);
      }),
  };
}

/** The next event of `type` of `endpoint` that `matches`, within 2 s. */
export function nextEvent<T extends EndpointEvent["type"]>(
  endpoint: Endpoint<"station" | "csms", Offers>,
  type: T,
  matches: (event: Extract<EndpointEvent, { type: T }>) => boolean = () => true,
): Promise<Extract<EndpointEvent, { type: T }>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`No ${type} within 2 s`));
    }, 2000);
    const off = onEvent(endpoint, type, (event) => {
      if (!matches(event)) return;
      clearTimeout(timer);
      off();
      resolve(event);
    });
  });
}

/** The connection an event of an endpoint names, if any. */
export const connectionOf = (event: EndpointEvent): string | undefined =>
  "connectionId" in event ? event.connectionId : undefined;

/** The types of the events of `told` on connection `connectionId`, in order. */
export const ofConnection = (told: readonly EndpointEvent[], connectionId: string | undefined) =>
  told.filter((event) => connectionOf(event) === connectionId).map(({ type }) => type);

/** The connection ids `told` opened, in order. */
export const opened = (told: readonly EndpointEvent[]): string[] =>
  told.flatMap((event) => (event.type === "connection-opened" ? [event.connectionId] : []));
