// Run by `bun` from `websocket-bun-server.test.ts`: the keepalive of a station on
// `globalClient`, Bun's own `WebSocket`, against a CSMS written by hand on a TCP
// socket, which answers each ping or none (#463). Prints one JSON object.
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";

import { createStation, onEvent } from "../src/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { setPingInterval } from "../src/transports/websocket/ping-interval.js";
import { until } from "./websocket-loopback.js";
import { offer16, unwrap } from "./session-peer.js";

const PING = 0x89;
const CLOSE = 0x88;
const intervalMs = 40;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A station connected to a CSMS that answers its pings, or not. */
async function connected(answers: boolean) {
  let pings = 0;
  let dropped = false;
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("close", () => (dropped = true));
    socket.once("data", (request) => {
      const key = /^sec-websocket-key: (.*)$/im.exec(request.toString())![1]!.trim();
      const accept = createHash("sha1")
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ocpp1.6\r\n\r\n`,
      );
      // The station writes no CALL: each chunk is one control frame.
      socket.on("data", ([first]) => {
        if (first === PING) {
          pings += 1;
          if (answers) socket.write(Buffer.from([0x8a, 0x00]));
        } else if (first === CLOSE) socket.end(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const station = createStation({ offers: [offer16] });
  const ends: string[] = [];
  onEvent(station, "connection-closed", ({ initiator, code, clean }) => {
    ends.push(`${initiator}:${code}:${clean}`);
  });
  const connection = unwrap(
    await connectWebSocket(station, {
      url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ocpp`,
      identity: "CP1",
      client: globalClient(),
      limits: { pingIntervalMs: intervalMs, pongTimeoutMs: 500 },
    }),
  );
  return { connection, ends, server, pings: () => pings, dropped: () => dropped };
}

const alive = await connected(true);
await until(() => alive.pings() >= 3);
setPingInterval(alive.connection, 0);
// One may be on its way.
await pause(intervalMs);
const stopped = alive.pings();
await pause(intervalMs * 5);
const silent = alive.pings() === stopped;
setPingInterval(alive.connection, intervalMs);
await until(() => alive.pings() > stopped);
const { state } = alive.connection;
await close(alive.connection);
alive.server.close();

const dead = await connected(false);
await until(() => dead.ends.length > 0);
await until(dead.dropped);
dead.server.close();

process.stdout.write(
  JSON.stringify({ answered: { silent, state, ends: alive.ends }, unanswered: dead.ends }),
);
