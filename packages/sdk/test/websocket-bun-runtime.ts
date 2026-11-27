// Run by `bun` from `websocket-bun-server.test.ts`: a CSMS behind `Bun.serve`
// on the loopback, and what a station reads on the raw HTTP answers, written
// and read by hand on a `node:net` socket. Prints one JSON object.
import { connect } from "node:net";

import { createCsms } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { bunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import type { BunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import { close } from "../src/transports/websocket/close.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16 } from "./session-peer.js";

/** The part of `Bun` this script uses: the SDK has no Bun types. */
interface BunRuntime {
  serve(options: {
    readonly port: 0;
    readonly hostname: string;
    readonly fetch: BunServerAdapter["fetch"];
    readonly websocket: BunServerAdapter["websocket"];
  }): { readonly port: number; stop(force: boolean): void };
}

const { Bun } = globalThis as unknown as { Bun: BunRuntime };
const maxFrameBytes = 1024;
const csms = createCsms({ offers: [offer16] });
const told: EndpointEvent[] = [];
endpointInternals(csms, "csms").events.on((event) => told.push(event));
const adapter = bunServerAdapter();
// The paths the core is given, to show how Bun normalises them.
const paths: string[] = [];
const listener = listenWebSocket(csms, {
  server: {
    listen: (upgrade, limits) =>
      adapter.listen((request) => {
        paths.push(request.connection.path);
        upgrade(request);
      }, limits),
  },
  duplicates: "refuse",
  limits: { pingIntervalMs: 0, maxFrameBytes },
});
const served = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: adapter.fetch,
  websocket: {
    ...adapter.websocket,
    // Counts the frames Bun delivers, to show that it refuses an oversized one itself.
    message(ws, message) {
      delivered += 1;
      adapter.websocket.message(ws, message);
    },
  },
});
let delivered = 0;
const sockets: { destroy(): void }[] = [];

/** The status line and headers of the answer to a request written by hand. */
function raw(
  path: string,
  headers: Readonly<Record<string, string>>,
): Promise<{ status: number; headers: Map<string, string> }> {
  return new Promise((resolve, reject) => {
    const socket = connect(served.port, "127.0.0.1");
    sockets.push(socket);
    let received = "";
    socket.on("error", reject);
    socket.on("data", (data) => {
      received += data.toString("latin1");
      const end = received.indexOf("\r\n\r\n");
      if (end < 0) return;
      const [status = "", ...lines] = received.slice(0, end).split("\r\n");
      const fields = new Map<string, string>();
      for (const line of lines) {
        const colon = line.indexOf(":");
        fields.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
      }
      resolve({ status: Number(status.split(" ")[1]), headers: fields });
    });
    const fields = Object.entries({ Host: "127.0.0.1", ...headers })
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join("");
    socket.write(`GET ${path} HTTP/1.1\r\n${fields}\r\n`);
  });
}

const upgrade = {
  Connection: "Upgrade",
  Upgrade: "websocket",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
  "Sec-WebSocket-Version": "13",
  "Sec-WebSocket-Extensions": "permessage-deflate; client_max_window_bits",
};
const handshake = async (path: string, protocols?: string) => {
  const answer = await raw(path, {
    ...upgrade,
    ...(protocols !== undefined && { "Sec-WebSocket-Protocol": protocols }),
  });
  return {
    status: answer.status,
    protocol: answer.headers.get("sec-websocket-protocol") ?? null,
    extensions: answer.headers.get("sec-websocket-extensions") ?? null,
  };
};
const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 400) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** Sends `size` bytes of text on a new connection, and tells what became of it. */
async function frame(path: string, size: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${served.port}${path}`, ["ocpp1.6"]);
  const closed = new Promise<number>((resolve) =>
    ws.addEventListener("close", (e) => resolve(e.code)),
  );
  await new Promise((resolve) => ws.addEventListener("open", resolve));
  // Bun's client offers permessage-deflate, and compresses what it sends.
  const compressed = ws.extensions.includes("permessage-deflate");
  const from = told.length;
  const before = delivered;
  ws.send(" ".repeat(size));
  const code = await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 200))]);
  ws.close();
  await closed;
  const events = told.slice(from).map(({ type }) => type);
  return { compressed, code, delivered: delivered - before, events };
}

try {
  const selected = await handshake("/ocpp/CP1", "chat, ocpp1.6");
  const result = {
    selected,
    foreign: await handshake("/ocpp/CP2", "chat, ocpp2.0.1"),
    absent: await handshake("/ocpp/CP3"),
    identity: { status: (await handshake("/ocpp/", "ocpp1.6")).status },
    duplicate: { status: (await handshake("/ocpp/CP1", "ocpp1.6")).status },
    plain: { status: (await raw("/ocpp/CP6", {})).status },
    atLimit: await frame("/ocpp/CP7", maxFrameBytes),
    beyondLimit: await frame("/ocpp/CP8", maxFrameBytes + 1),
    // Bun hands `fetch` a URL whose dot segments, even percent-encoded, are
    // resolved: `ws` gives the path as the station sent it.
    paths: await (async () => {
      const from = paths.length;
      for (const path of ["/ocpp/CP9/..", "/ocpp/CP9/%2e%2e", "/ocpp/C%2FP9?token=a"]) {
        await handshake(path, "ocpp1.6");
      }
      return paths.slice(from);
    })(),
  };
  await until(() => told.some(({ type }) => type === "session-opened"));
  process.stdout.write(JSON.stringify(result));
} finally {
  for (const socket of sockets) socket.destroy();
  await close(listener);
  served.stop(true);
}
