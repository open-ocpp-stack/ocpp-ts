// The lower-layer fault adapter of #285 qualified on its own, against
// receivers that are not the SDK: `ws` for RFC 6455 framing and `node:tls` for
// TLS records. Each fault must be refused by them for the reason it claims,
// and each valid framing delivered, before a test of the SDK may rely on it
// (T36: "Qualify lower-layer test adapters independently").
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connect as connectTls, createServer as createTlsServer } from "node:tls";
import type { TLSSocket } from "node:tls";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import {
  KEY,
  OPCODE,
  closeCodeOf,
  closePayload,
  encodeFrame,
  readFrames,
} from "./lower-layer/frames.js";
import { framingFaults, validFramings } from "./lower-layer/framing-faults.js";
import type { Direction, FramingCase } from "./lower-layer/framing-faults.js";
import { rawClient, rawServer } from "./lower-layer/raw-peer.js";
import type { RawConnection } from "./lower-layer/raw-peer.js";
import { RECORD, recordFaultRelay } from "./lower-layer/tls-records.js";
import { wsFailures, wsOversized } from "../src/transports/websocket/adapters/ws-socket.js";
import type { RecordFault } from "./lower-layer/tls-records.js";
import { tlsFixtures } from "./tls-fixtures.js";
import { closeAll, later, until } from "./websocket-loopback.js";

afterEach(closeAll);

/** The CALL every case carries: its id holds a character of two bytes. */
const CALL = '[2,"\u00e91","Heartbeat",{}]';

describe("frames", () => {
  it("writes each header bit as given, and reads back what it wrote", () => {
    const bytes = encodeFrame({ opcode: 0x3, fin: false, rsv: 0b101, mask: KEY, payload: "ab" });
    expect([...bytes.subarray(0, 2)]).toStrictEqual([0x53, 0x82]);
    expect(readFrames(bytes)).toStrictEqual({
      frames: [{ fin: false, rsv: 0b101, opcode: 0x3, masked: true, payload: Buffer.from("ab") }],
      rest: Buffer.alloc(0),
    });
  });

  it("writes the length in the form asked, minimal or not", () => {
    const payload = Buffer.alloc(200);
    expect([...encodeFrame({ opcode: 1, payload }).subarray(1, 4)]).toStrictEqual([126, 0, 200]);
    expect([
      ...encodeFrame({ opcode: 1, payload: "a", length: "16" }).subarray(1, 4),
    ]).toStrictEqual([126, 0, 1]);
    const long = encodeFrame({ opcode: 1, length: "64", declaredLength: 1n << 63n });
    expect([...long.subarray(1, 10)]).toStrictEqual([127, 0x80, 0, 0, 0, 0, 0, 0, 0]);
    const big = encodeFrame({ opcode: 1, payload: Buffer.alloc(0x10000) });
    expect(readFrames(big).frames[0]?.payload.length).toBe(0x10000);
  });

  it("keeps an incomplete frame for later, and reads a close code or its absence", () => {
    const bytes = encodeFrame({ opcode: OPCODE.close, payload: closePayload(1002, "r") });
    expect(readFrames(bytes.subarray(0, 3))).toStrictEqual({
      frames: [],
      rest: bytes.subarray(0, 3),
    });
    expect(closeCodeOf(readFrames(bytes).frames[0]!)).toBe(1002);
    expect(closeCodeOf(readFrames(encodeFrame({ opcode: OPCODE.close })).frames[0]!)).toBe(1005);
  });
});

/** What a `ws` receiver did with the bytes of one case. */
interface Received {
  readonly messages: string[];
  readonly errors: string[];
  readonly raw: RawConnection;
}

/** A `ws` server that receives what a raw client writes. */
async function wsServerReceives(bytes: Buffer): Promise<Received> {
  const http = createHttpServer();
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const server = new WebSocketServer({ server: http, perMessageDeflate: false });
  later(
    () =>
      new Promise<void>((resolve) => {
        for (const client of server.clients) client.terminate();
        server.close(() => http.close(() => resolve()));
      }),
  );
  const messages: string[] = [];
  const errors: string[] = [];
  server.on("connection", (ws) => {
    ws.on("message", (data) => messages.push(data.toString()));
    ws.on("error", (error: Error & { code?: string }) => errors.push(error.code ?? "?"));
  });
  const { port } = http.address() as AddressInfo;
  const raw = await rawClient(`ws://127.0.0.1:${port}/`, "ocpp1.6");
  later(() => raw.destroy());
  raw.write(bytes);
  return { messages, errors, raw };
}

/** A `ws` client that receives what a raw server writes. */
async function wsClientReceives(bytes: Buffer): Promise<Received> {
  const server = await rawServer();
  later(() => server.close());
  const ws = new WebSocket(server.url, ["ocpp1.6"], { perMessageDeflate: false });
  later(() => ws.terminate());
  const messages: string[] = [];
  const errors: string[] = [];
  ws.on("message", (data) => messages.push(data.toString()));
  ws.on("error", (error: Error & { code?: string }) => errors.push(error.code ?? "?"));
  const raw = await server.accepted();
  await once(ws, "open");
  raw.write(bytes);
  return { messages, errors, raw };
}

const receivers: readonly (readonly [Direction, (bytes: Buffer) => Promise<Received>])[] = [
  ["toServer", wsServerReceives],
  ["toClient", wsClientReceives],
];

/** The close frames a receiver wrote, as their codes. */
const closes = (raw: RawConnection): number[] =>
  raw.frames.filter((frame) => frame.opcode === OPCODE.close).map(closeCodeOf);

describe.each(receivers)("a framing fault %s", (direction, receive) => {
  it.each(framingFaults.map((c) => [c.name, c] as const))(
    "is refused by ws, closing with its code: %s",
    async (_name, fault: FramingCase) => {
      if (fault.verdict.kind !== "fail") throw new Error("A fault fails");
      const received = await receive(fault.bytes(direction, CALL));
      await until(() => received.raw.ended());
      expect(closes(received.raw)).toStrictEqual([fault.verdict.code]);
      expect(received.messages).toStrictEqual([]);
      expect(received.errors).toHaveLength(1);
    },
  );

  it.each(validFramings.map((c) => [c.name, c] as const))(
    "is not this valid framing, which ws delivers as one message: %s",
    async (_name, valid: FramingCase) => {
      const received = await receive(valid.bytes(direction, CALL));
      await until(() => received.messages.length > 0);
      // A ping is answered with a pong; nothing else is written.
      expect(
        received.raw.frames.map((frame) => frame.opcode).filter((op) => op !== OPCODE.pong),
      ).toStrictEqual([]);
      expect(received.messages).toStrictEqual([CALL]);
      expect(received.errors).toStrictEqual([]);
      expect(received.raw.ended()).toBe(false);
    },
  );
});

// The regression gate of the ws adapter's allowlist (#285): the errors ws
// gives for the matrix are exactly those the adapter names, each with the code
// of its fault. A ws that renames one, or adds one, fails here, not a connection.
it("draws from ws exactly the errors the ws adapter names, each with the code of its fault", async () => {
  const seen = new Map<string, Set<number>>();
  for (const [direction, receive] of receivers) {
    for (const fault of framingFaults) {
      if (fault.verdict.kind !== "fail") throw new Error("A fault fails");
      const received = await receive(fault.bytes(direction, CALL));
      await until(() => received.raw.ended());
      for (const code of received.errors) {
        seen.set(code, (seen.get(code) ?? new Set()).add(fault.verdict.code));
      }
    }
  }
  const named = new Map<string, Set<number>>([
    ...Object.entries(wsFailures).map(([code, closing]) => [code, new Set([closing])] as const),
    ...[...wsOversized]
      .filter((code) => seen.has(code))
      .map((code) => [code, new Set([1009])] as const),
  ]);
  expect(seen).toStrictEqual(named);
}, 30_000);

it("refuses a CALL without a character of two bytes for the split framing", () => {
  const split = validFramings.find((c) => c.name.startsWith("a UTF-8 character split"))!;
  expect(() => split.bytes("toServer", '[2,"1","Heartbeat",{}]')).toThrow(RangeError);
});

describe("a TLS record fault", () => {
  const fixtures = tlsFixtures();

  /** A `node:tls` echo server, and a client through a relay that applies `fault`. */
  async function relayed(select: Parameters<typeof recordFaultRelay>[1], fault: RecordFault) {
    const server = createTlsServer({ ...fixtures.server }, (socket) => {
      socket.on("error", () => {});
      socket.on("data", (data) => socket.write(data));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    later(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const relay = await recordFaultRelay(server.address() as AddressInfo, select, fault);
    later(relay.close);
    const client: TLSSocket = connectTls({
      port: relay.port,
      host: "127.0.0.1",
      ca: fixtures.ca,
      servername: "localhost",
    });
    later(() => void client.destroy());
    const outcome = new Promise<string>((resolve) => {
      client.on("secureConnect", () => client.write("ping"));
      client.on("data", (data) => resolve("echo:" + data.toString()));
      client.on("error", (error: Error & { code?: string }) =>
        resolve("error:" + (error.code ?? "?")),
      );
      client.on("close", () => resolve("closed"));
    });
    return { outcome: await outcome, applied: relay.applied() };
  }

  const appData = (record: { type: number; direction: string }): boolean =>
    record.type === RECORD.applicationData && record.direction === "toServer";

  it("passes every record it does not select, byte for byte", async () => {
    expect(await relayed(() => false, { kind: "flip" })).toStrictEqual({
      outcome: "echo:ping",
      applied: undefined,
    });
  });

  it("fails the integrity check of an encrypted record whose bit it flips", async () => {
    const { outcome, applied } = await relayed(appData, { kind: "flip" });
    expect(applied?.type).toBe(RECORD.applicationData);
    // The server refuses the record and alerts the client (RFC 8446 §5.2, bad_record_mac).
    expect(outcome).toBe("error:ERR_SSL_SSL/TLS_ALERT_BAD_RECORD_MAC");
  });

  // Node names a stream that ends before the handshake does ECONNRESET too.
  it.each<readonly [string, RecordFault, string]>([
    ["truncates the ServerHello", { kind: "truncate", bytes: 3 }, "error:ECONNRESET"],
    ["resets the stream at the ServerHello", { kind: "reset" }, "error:ECONNRESET"],
    [
      "replaces the ServerHello with plaintext HTTP",
      { kind: "replace", bytes: Buffer.from("HTTP/1.1 400 Bad Request\r\n\r\n") },
      "error:ERR_SSL_WRONG_VERSION_NUMBER",
    ],
  ])("fails the handshake when it %s", async (_name, fault, expected) => {
    const { outcome, applied } = await relayed(
      (record) => record.direction === "toClient" && record.index === 0,
      fault,
    );
    expect(applied?.type).toBe(RECORD.handshake);
    expect(outcome).toBe(expected);
  });
});
