// Run by `bun` from `websocket-bun-server.test.ts`: `maxBufferedBytes` over a
// real socket of Bun (#283), against a peer that never reads. Prints one JSON
// object, `{ timeline }`, the events in the order they came:
// - `station <maxBufferedBytes>`: a CSMS behind `Bun.serve`, and a station
//   written by hand on a raw socket, which sends DataTransfer CALLs and reads
//   none of the replies of 512 KiB. `drop` is a reply Bun's `send` dropped
//   (0), seen on Bun's own socket, before the core.
// - `client`: a station through `globalClient` (Bun's `WebSocket`), against a
//   peer that answers the upgrade and never reads. `taken` counts the texts
//   the session took before the first refusal, `refused` names it.
// `connection-closed` carries its `initiator`, `code` and `clean`, and
// `cleanup` marks where the scenario starts closing what is left: a
// `connection-closed` after it came from that cleanup, not from the bound.
// What the kernel buffers take differs between systems: only the order of the
// events is printed, never a byte count. A connection that never ends
// prints its timeline all the same, with `cleanup` and no
// `connection-closed` before it.

import type { SendPayloadOf } from "../src/model/index.js";
import { createCsms, createStation, onCall, onEvent, send } from "../src/index.js";
import type { Endpoint, Offers } from "../src/index.js";
import { bunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import type {
  BunServerAdapter,
  BunServerWebSocket,
} from "../src/transports/websocket/adapters/bun-server.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, maskedText, stalledPeer, stalledStation, until } from "./websocket-loopback.js";
import { offer16, offer21, unwrap } from "./session-peer.js";

/** The part of `Bun` this script uses: the SDK has no Bun types. */
interface BunRuntime {
  serve(options: {
    readonly port: 0;
    readonly hostname: string;
    readonly fetch: BunServerAdapter["fetch"];
    readonly websocket: BunServerAdapter["websocket"];
  }): {
    readonly port: number;
    /** The WebSockets this server holds open, as Bun counts them. */
    readonly pendingWebSockets: number;
    stop(force: boolean): void;
  };
}

const { Bun } = globalThis as unknown as { Bun: BunRuntime };
const MiB = 1024 * 1024;
/** A reply: under the 1 MiB a session queue takes for a text alone. */
const reply = MiB / 2;
/** Well past what the loopback kernel buffers and the largest bound take. */
const most = 96 * MiB;
const timeline: string[] = [];

/** Pushes the `limit`, `session-ended` and `connection-closed` of `endpoint` on the timeline. */
function record(endpoint: Endpoint<"station" | "csms", Offers>): void {
  onEvent(endpoint, "limit", (event) => void timeline.push(`limit:${event.bound}`));
  onEvent(endpoint, "session-ended", () => void timeline.push("session-ended"));
  onEvent(endpoint, "connection-closed", ({ initiator, code, clean }) => {
    timeline.push(`connection-closed:${initiator}:${code}:${clean}`);
  });
}

const closed = (): boolean => timeline.some((entry) => entry.startsWith("connection-closed"));

/**
 * The bounded connection of a CSMS with a station that never reads, and what
 * Bun counts of open WebSockets once it told the close of the socket.
 */
async function behindStalledStation(
  maxBufferedBytes: number | undefined,
): Promise<{ pendingWebSockets: number | undefined }> {
  let bunClosed = false;
  let pendingWebSockets: number | undefined;
  const csms = createCsms({ offers: [offer16] });
  record(csms);
  const adapter = bunServerAdapter();
  const listener = listenWebSocket(csms, {
    server: adapter,
    limits: { pingIntervalMs: 0, ...(maxBufferedBytes !== undefined && { maxBufferedBytes }) },
    onConnection: ({ session }) =>
      onCall(session, "DataTransfer", () => ({ status: "Accepted", data: "x".repeat(reply) })),
  });
  const served = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: adapter.fetch,
    websocket: {
      ...adapter.websocket,
      // What Bun's `send` answers, before the core reads it: 0 is a drop.
      open(ws: BunServerWebSocket) {
        const sendBun = ws.send.bind(ws);
        ws.send = (text) => {
          const result = sendBun(text);
          if (result === 0) timeline.push("drop");
          return result;
        };
        adapter.websocket.open(ws);
      },
      // The server-side close, which Bun tells once it let the socket go.
      close(ws, code, reason) {
        bunClosed = true;
        adapter.websocket.close(ws, code, reason);
      },
    },
  });
  try {
    const station = await stalledStation(`ws://127.0.0.1:${served.port}`, "/ocpp/CP1", {
      "Sec-WebSocket-Protocol": "ocpp1.6",
    });
    // One CALL every few milliseconds, as a station would send, until the
    // connection ends or the replies far exceed every buffer.
    for (let index = 0; index * reply < most && !closed(); index += 1) {
      station.write(maskedText(`[2,"${index}","DataTransfer",{"vendorId":"v"}]`));
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await until(closed, 5000).catch(() => {});
    if (closed()) {
      await until(() => bunClosed, 5000).catch(() => {});
      if (bunClosed) pendingWebSockets = served.pendingWebSockets;
    }
  } finally {
    timeline.push("cleanup");
    await close(listener);
    served.stop(true);
  }
  return { pendingWebSockets };
}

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

async function stalledCsms(): Promise<{ taken: number; refused: string | undefined }> {
  const peer = await stalledPeer();
  const station = createStation({ offers: [offer21] });
  record(station);
  const connection = unwrap(
    await connectWebSocket(station, {
      url: `${peer.url}/ocpp`,
      identity: "CP1",
      client: globalClient(),
      limits: { pingIntervalMs: 0, handshakeTimeoutMs: 200, maxBufferedBytes: 64 * 1024 },
    }),
  );
  let taken = 0;
  let refused: string | undefined;
  try {
    while (taken * 25_000 < most / 3 && refused === undefined) {
      const result = await send(connection.session, "NotifyPeriodicEventStream", stream);
      if (result.ok) taken += 1;
      else {
        const { cause } = result.error as { cause?: { name?: string; message?: string } };
        refused = `${cause?.name}: ${cause?.message}`;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    await until(closed, 5000).catch(() => {});
  } finally {
    timeline.push("cleanup");
    await close(connection);
  }
  return { taken, refused };
}

try {
  const [mode, bound] = process.argv.slice(2);
  if (mode === "station") {
    const { pendingWebSockets } = await behindStalledStation(
      bound === undefined ? undefined : Number(bound),
    );
    process.stdout.write(JSON.stringify({ timeline, pendingWebSockets }));
  } else if (mode === "client") {
    const { taken, refused } = await stalledCsms();
    process.stdout.write(JSON.stringify({ timeline, taken, refused }));
  } else {
    throw new Error(`Unknown mode: ${mode}`);
  }
} finally {
  await closeAll();
}
