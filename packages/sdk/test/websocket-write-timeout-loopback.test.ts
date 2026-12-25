// writeTimeoutMs over real `ws` sockets (#29): a peer that completes the
// upgrade, then never reads. The `ws` socket tells when it wrote a text
// (`sendWithCompletion`), and stops telling once the kernel buffers are full:
// the write still pending at writeTimeoutMs ends the connection with a `limit`
// event. What the kernel buffers take differs between systems: the tests
// assert the events and the bytes `ws` holds, never a count of texts.
import type { SendPayloadOf } from "../src/model/index.js";
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall, onEvent, send } from "../src/index.js";
import type { Endpoint, EndpointEvent, Offers, Result } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import {
  closeAll,
  connections,
  later,
  loopback,
  maskedText,
  recordedServer,
  stalledPeer,
  stalledStation,
  until,
} from "./websocket-loopback.js";
import { offer16, offer21, unwrap } from "./session-peer.js";

afterEach(closeAll);

const KiB = 1024;
/**
 * Long enough for a write the kernel takes to end on a loaded machine, short
 * enough to keep the test brief. `pingIntervalMs: 0`: no missed pong ends the
 * connection first.
 */
const limits = { pingIntervalMs: 0, writeTimeoutMs: 1000 } as const;
/** Well past what the loopback kernel buffers take, on macOS as on Linux. */
const most = 64 * 1024 * KiB;
/**
 * The header of a frame (RFC 6455 §5.2): 2 bytes, then an extended payload
 * length of 2 bytes from 126 to 65535 bytes of payload, of 8 bytes beyond,
 * then 4 bytes of masking key from a client only. A server's frame beyond
 * 65535 bytes: 2 + 8.
 */
const serverFraming = 10;
/** A client's frame of 126 to 65535 bytes: 2 + 2 + 4. */
const clientFraming = 8;

/** The `limit`, `session-ended` and `connection-closed` events of `endpoint`. */
function record(endpoint: Endpoint<"station" | "csms", Offers>): EndpointEvent[] {
  const told: EndpointEvent[] = [];
  for (const type of ["limit", "session-ended", "connection-closed"] as const) {
    onEvent(endpoint, type, (event) => void told.push(event));
  }
  return told;
}

const ended = (told: readonly EndpointEvent[]): boolean =>
  told.some(({ type }) => type === "connection-closed");
const limited = (told: readonly EndpointEvent[]): boolean =>
  told.some(({ type }) => type === "limit");

describe("a CSMS through wsServerAdapter, against a station that never reads", () => {
  it("terminates the connection at writeTimeoutMs, with ws holding one reply at most, and leaves no socket", async () => {
    // The `WebSocketServer` the adapter builds, to read its client's `bufferedAmount`.
    const recorded = recordedServer();
    const buffered = (): number => {
      let bytes = 0;
      for (const client of recorded.servers[0]?.clients ?? []) bytes += client.bufferedAmount;
      return bytes;
    };
    /** Each reply: 256 KiB of data, under the 1 MiB a session queue takes for a text alone. */
    const reply = 256 * KiB;
    // The CALLRESULT around it, with an id of the station up to 9 digits.
    const text = JSON.stringify([
      3,
      "123456789",
      { status: "Accepted", data: "x".repeat(reply) },
    ]).length;
    // ASCII: one byte a character, and beyond 65535 bytes, an 8-byte length.
    expect(text).toBeGreaterThan(65_535);
    const { server, url, http } = await loopback(recorded.Wss);
    const csms = createCsms({ offers: [offer16] });
    const told = record(csms);
    let atLimit: number | undefined;
    onEvent(csms, "limit", () => void (atLimit = buffered()));
    let pending: Promise<Result<unknown, unknown>> | undefined;
    const listener = listenWebSocket(csms, {
      server,
      limits,
      onConnection: ({ session }) => {
        onCall(session, "DataTransfer", () => ({ status: "Accepted", data: "x".repeat(reply) }));
        // Written at once, then waiting for a reply the station never reads.
        pending = call(session, "DataTransfer", { vendorId: "v" });
      },
    });
    later(() => close(listener));
    const station = await stalledStation(url, "/ocpp/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" });

    // One CALL a turn, as a station would send, until the bound ends the
    // connection or the replies far exceed every buffer: no write once the
    // CSMS terminated the socket. `ws` holds at most the reply being written:
    // the session hands it one text at a time.
    let calls = 0;
    let peak = 0;
    while (calls * reply < most && !limited(told)) {
      station.write(maskedText(`[2,"${calls}","DataTransfer",{"vendorId":"v"}]`));
      calls += 1;
      peak = Math.max(peak, buffered());
      await new Promise((resolve) => setImmediate(resolve));
    }
    await until(() => ended(told), 10_000);

    expect(told.map(({ type }) => type)).toStrictEqual([
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[0]).toMatchObject({ bound: "write", identity: "CP1" });
    expect(told[1]).toMatchObject({ initiator: "limit" });
    expect(told[2]).toMatchObject({ code: 1006, clean: false, initiator: "limit" });
    // Written, then waiting for its reply: the end leaves its outcome unknown.
    expect(await pending).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed" },
    });
    // A reply was stuck in `ws` when the bound ended the connection, and never more than one.
    expect(atLimit).toBeGreaterThan(0);
    expect(Math.max(peak, atLimit ?? 0)).toBeLessThanOrEqual(text + serverFraming);
    expect(listener.state).toBe("listening");
    // Terminated: the server-side socket closes, and so does its TCP connection.
    await until(() => recorded.closed() === 1, 2000);
    expect(recorded.clients()).toBe(0);
    expect(await connections(http)).toBe(0);
  }, 30_000);
});

describe("a station through wsClient, against a CSMS that never reads", () => {
  it("terminates the connection at writeTimeoutMs, with ws holding one text at most", async () => {
    // The `ws` sockets the adapter opens, to read their `bufferedAmount`.
    const sockets: WebSocket[] = [];
    class Recorded extends WebSocket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        sockets.push(this);
      }
    }
    const buffered = (): number => sockets[0]?.bufferedAmount ?? 0;
    /** About 25 KB of UTF-8 per SEND: the values within their 2500 characters. */
    const stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
      id: 0,
      pending: 0,
      basetime: "2026-01-01T00:00:00Z",
      data: [
        { t: 0, v: "x".repeat(2500) },
        ...Array.from({ length: 9 }, (_, t) => ({ t: t + 1, v: "x".repeat(2500) })),
      ],
    };
    const size = JSON.stringify([
      6,
      "00000000-0000-0000-0000-000000000000",
      "NotifyPeriodicEventStream",
      stream,
    ]).length;
    // ASCII: one byte a character, from 126 to 65535 bytes, a 2-byte length.
    expect(size).toBeGreaterThan(125);
    expect(size).toBeLessThanOrEqual(65_535);
    const peer = await stalledPeer();
    const station = createStation({ offers: [offer21] });
    const told = record(station);
    let atLimit: number | undefined;
    onEvent(station, "limit", () => void (atLimit = buffered()));
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${peer.url}/ocpp`,
        identity: "CP1",
        client: wsClient(Recorded),
        limits,
      }),
    );
    later(() => close(connection));

    // Each SEND resolves once `ws` wrote it, until the kernel buffers are
    // full: the next stays pending until writeTimeoutMs ends the connection.
    let taken = 0;
    let peak = 0;
    let failed: unknown;
    while (taken * size < most && failed === undefined) {
      const result = await send(connection.session, "NotifyPeriodicEventStream", stream);
      if (result.ok) taken += 1;
      else failed = result.error;
      peak = Math.max(peak, buffered());
    }
    await until(() => ended(told), 10_000);

    expect(taken).toBeGreaterThan(0);
    // The SEND still pending at writeTimeoutMs.
    expect(failed).toMatchObject({ kind: "outcome-unknown", reason: "transport" });
    expect(told.map(({ type }) => type)).toStrictEqual([
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[0]).toMatchObject({ bound: "write", identity: "CP1" });
    expect(told[1]).toMatchObject({ initiator: "limit" });
    expect(told[2]).toMatchObject({ code: 1006, clean: false, initiator: "limit" });
    expect(atLimit).toBeGreaterThan(0);
    expect(Math.max(peak, atLimit ?? 0)).toBeLessThanOrEqual(size + clientFraming);
    expect(connection.state).toBe("closed");
  }, 30_000);
});
