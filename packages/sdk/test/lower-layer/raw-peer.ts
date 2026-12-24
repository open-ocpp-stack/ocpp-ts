// A WebSocket peer on a bare TCP socket (#285): it does the RFC 6455 opening
// handshake by hand, then writes whatever bytes a test gives it and records
// what the other side writes back, frame by frame, and when its TCP stream
// ends. Nothing here is a runtime's WebSocket, so nothing refuses a frame
// before it is on the wire. It imports `node:*` alone: nothing of the SDK.
import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";

import { readFrames } from "./frames.js";
import type { ReadFrame } from "./frames.js";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** The `Sec-WebSocket-Accept` of a key (RFC 6455 §4.2.2). */
const acceptOf = (key: string): string =>
  createHash("sha1")
    .update(key + GUID)
    .digest("base64");

/** One upgraded connection, past its handshake. */
export interface RawConnection {
  /** Writes bytes as they are. */
  write(bytes: Buffer): void;
  /** The frames the other side wrote, in order. */
  readonly frames: ReadFrame[];
  /** Whether the other side ended its TCP stream, or the stream closed. */
  readonly ended: () => boolean;
  /** Resolves once the stream has closed. */
  readonly closed: Promise<void>;
  /** Ends the stream at once. */
  destroy(): void;
}

function record(socket: Socket, head: Buffer): RawConnection {
  const frames: ReadFrame[] = [];
  let pending: Buffer = Buffer.alloc(0);
  let ended = false;
  const read = (chunk: Buffer): void => {
    const { frames: more, rest } = readFrames(Buffer.concat([pending, chunk]));
    frames.push(...more);
    pending = rest;
  };
  read(head);
  socket.on("data", read);
  // What the other side does after a fault is what is tested: a reset is an end too.
  socket.on("error", () => {});
  socket.on("end", () => (ended = true));
  const closed = new Promise<void>((resolve) =>
    socket.on("close", () => {
      ended = true;
      resolve();
    }),
  );
  return {
    write: (bytes) => void socket.write(bytes),
    frames,
    ended: () => ended,
    closed,
    destroy: () => void socket.destroy(),
  };
}

/** Reads up to the blank line of an HTTP head, and gives it and what follows. */
function readHead(socket: Socket): Promise<{ head: string; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let seen: Buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      seen = Buffer.concat([seen, chunk]);
      const end = seen.indexOf("\r\n\r\n");
      if (end < 0) return;
      socket.off("data", onData);
      socket.off("error", reject);
      resolve({ head: seen.subarray(0, end).toString("latin1"), rest: seen.subarray(end + 4) });
    };
    socket.on("data", onData);
    socket.once("error", reject);
  });
}

const headerOf = (head: string, name: string): string | undefined =>
  head
    .split("\r\n")
    .slice(1)
    .map((line) => /^([^:]+):\s*(.*)$/.exec(line))
    .find((match) => match?.[1]?.toLowerCase() === name.toLowerCase())?.[2];

/**
 * A raw WebSocket server: it answers each upgrade with 101, selecting the
 * first subprotocol offered, and gives the connection. A station connects to it.
 */
export async function rawServer(): Promise<{
  readonly url: string;
  readonly accepted: () => Promise<RawConnection>;
  readonly close: () => Promise<void>;
}> {
  const waiting: ((connection: RawConnection) => void)[] = [];
  const ready: RawConnection[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    void readHead(socket).then(
      ({ head, rest }) => {
        const key = headerOf(head, "Sec-WebSocket-Key") ?? "";
        const protocol = headerOf(head, "Sec-WebSocket-Protocol")?.split(",")[0]?.trim();
        socket.write(
          "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            `Sec-WebSocket-Accept: ${acceptOf(key)}\r\n` +
            (protocol ? `Sec-WebSocket-Protocol: ${protocol}\r\n` : "") +
            "\r\n",
        );
        const connection = record(socket, rest);
        const next = waiting.shift();
        if (next) next(connection);
        else ready.push(connection);
      },
      () => socket.destroy(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}`,
    accepted: () => {
      const connection = ready.shift();
      if (connection) return Promise.resolve(connection);
      return new Promise((resolve) => waiting.push(resolve));
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/**
 * A raw WebSocket client: it sends the upgrade of `url` with `protocol`, and
 * gives the connection once a 101 came. It rejects on any other answer.
 */
export function rawClient(url: string, protocol: string): Promise<RawConnection> {
  const { hostname, port, pathname } = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      const key = randomBytes(16).toString("base64");
      socket.write(
        `GET ${pathname} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nUpgrade: websocket\r\n` +
          `Connection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n` +
          `Sec-WebSocket-Protocol: ${protocol}\r\n\r\n`,
      );
      readHead(socket).then(({ head, rest }) => {
        if (
          !head.startsWith("HTTP/1.1 101 ") ||
          headerOf(head, "Sec-WebSocket-Accept") !== acceptOf(key)
        ) {
          socket.destroy();
          return reject(new Error("Not upgraded: " + head.split("\r\n")[0]));
        }
        resolve(record(socket, rest));
      }, reject);
    });
    socket.once("error", reject);
  });
}
