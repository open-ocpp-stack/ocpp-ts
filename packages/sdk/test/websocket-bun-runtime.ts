// Run by `bun` from `websocket-bun-server.test.ts`: a CSMS behind `Bun.serve`
// on the loopback, and what a station reads on the raw HTTP answers, written
// and read by hand on a `node:net` socket. Prints one JSON object.
import { createHash } from "node:crypto";
import { connect, createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";

import { createCsms, createStation, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { bunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import type { BunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16 } from "./session-peer.js";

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
// A second CSMS whose listener refuses compression: Bun reads whole frames.
const plainCsms = createCsms({ offers: [offer16] });
const plainTold: EndpointEvent[] = [];
endpointInternals(plainCsms, "csms").events.on((event) => plainTold.push(event));
const plainAdapter = bunServerAdapter();
const plainListener = listenWebSocket(plainCsms, {
  server: plainAdapter,
  compression: false,
  limits: { pingIntervalMs: 0, maxFrameBytes },
});
let plainDelivered = 0;
const plainServed = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: plainAdapter.fetch,
  websocket: {
    ...plainAdapter.websocket,
    message(ws, message) {
      plainDelivered += 1;
      plainAdapter.websocket.message(ws, message);
    },
  },
});
// A third CSMS at security profile 1, whose `authorize` refuses every station.
const securedAdapter = bunServerAdapter();
const securedListener = listenWebSocket(createCsms({ offers: [offer16] }), {
  server: securedAdapter,
  security: { profile: 1 },
  authorize: () => ({ ok: false }),
  limits: { pingIntervalMs: 0 },
});
const securedServed = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: securedAdapter.fetch,
  websocket: securedAdapter.websocket,
});
const sockets: { destroy(): void }[] = [];

/** An event as a line: its type, then its bound or its close. */
const summary = (event: EndpointEvent): string =>
  event.type === "limit"
    ? `limit:${event.bound}`
    : event.type === "handshake-rejected"
      ? `handshake-rejected:${event.failure.kind}${"bound" in event.failure ? `:${event.failure.bound}` : ""}`
      : event.type === "connection-closed"
        ? `connection-closed:${event.initiator}:${event.code}:${event.clean}`
        : event.type;

/** A CSMS behind a `Bun.serve` of its own, with `limits`: its events and its listener. */
function serving(limits: {
  readonly maxConnections?: number;
  readonly maxPendingHandshakes?: number;
}) {
  const own = createCsms({ offers: [offer16] });
  const log: EndpointEvent[] = [];
  endpointInternals(own, "csms").events.on((event) => log.push(event));
  const ownAdapter = bunServerAdapter();
  const ownListener = listenWebSocket(own, {
    server: ownAdapter,
    limits: { pingIntervalMs: 0, ...limits },
  });
  const bun = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: ownAdapter.fetch,
    websocket: ownAdapter.websocket,
  });
  return { log, listener: ownListener, bun };
}

/**
 * A station on globalClient connected to a Bun CSMS whose listener closes with
 * a drain: the close each side tells, and what Bun counts of open WebSockets
 * before and after.
 */
async function goingAway() {
  const { log, listener: going, bun } = serving({});
  try {
    const station = createStation({ offers: [offer16] });
    const closed: EndpointEvent[] = [];
    onEvent(station, "connection-closed", (event) => void closed.push(event));
    const connected = await connectWebSocket(station, {
      url: `ws://127.0.0.1:${bun.port}/ocpp`,
      identity: "CP15",
      client: globalClient(),
      limits: { pingIntervalMs: 0 },
    });
    if (!connected.ok) throw new Error("Not connected");
    await until(() => log.some(({ type }) => type === "session-opened"));
    const before = bun.pendingWebSockets;
    await close(going, { drain: 1000 });
    const after = bun.pendingWebSockets;
    await until(() => closed.length > 0);
    return {
      station: closed.map(summary),
      csms: log.filter(({ type }) => type === "connection-closed").map(summary),
      state: connected.value.state,
      pendingWebSockets: { before, after },
    };
  } finally {
    await close(going);
    bun.stop(true);
  }
}

/**
 * Two listeners at their limit: `maxConnections: 1` with one station
 * connected, and `maxPendingHandshakes: 0`. The raw answers, and the events
 * each CSMS told.
 */
async function saturated() {
  const full = serving({ maxConnections: 1 });
  const none = serving({ maxPendingHandshakes: 0 });
  const from = sockets.length;
  try {
    const first = await handshake("/ocpp/CP16", "ocpp1.6", full.bun.port);
    await until(() => full.log.some(({ type }) => type === "session-opened"));
    const beyond = await handshake("/ocpp/CP17", "ocpp1.6", full.bun.port);
    const refused = await handshake("/ocpp/CP18", "ocpp1.6", none.bun.port);
    return {
      connections: {
        statuses: [first.status, beyond.status],
        events: full.log.map(summary),
      },
      handshakes: { status: refused.status, events: none.log.map(summary) },
    };
  } finally {
    // The raw station never answers the close: without it, close waits for its bound.
    for (const socket of sockets.slice(from)) socket.destroy();
    await close(full.listener);
    await close(none.listener);
    full.bun.stop(true);
    none.bun.stop(true);
  }
}

/** The part of `Bun.serve` a raw WebSocket server uses, without the SDK. */
interface RawBun {
  serve(options: {
    readonly port: 0;
    readonly hostname: string;
    readonly fetch: (
      request: Request,
      server: { upgrade(request: Request, options: { headers: HeadersInit }): boolean },
    ) => Response | undefined;
    readonly websocket: {
      open(ws: { send(text: string): number }): void;
      message(): void;
      close(ws: unknown, code: number): void;
    };
  }): { readonly port: number; stop(force: boolean): void };
}

/**
 * A station on globalClient, Bun's `WebSocket`, sent one text beyond its
 * `maxFrameBytes` by a raw `Bun.serve` peer: the station's events, and the
 * code of the close frame the peer received.
 */
async function oversizedToStation() {
  const received: number[] = [];
  const peer = (Bun as unknown as RawBun).serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) =>
      server.upgrade(request, { headers: { "Sec-WebSocket-Protocol": "ocpp1.6" } })
        ? undefined
        : new Response(null, { status: 400 }),
    websocket: {
      // ASCII: one byte a character.
      open: (ws) => void ws.send("x".repeat(maxFrameBytes + 1)),
      message: () => {},
      close: (_ws, code) => void received.push(code),
    },
  });
  try {
    const station = createStation({ offers: [offer16] });
    const events: EndpointEvent[] = [];
    for (const type of ["limit", "session-ended", "connection-closed"] as const) {
      onEvent(station, type, (event) => void events.push(event));
    }
    const connected = await connectWebSocket(station, {
      url: `ws://127.0.0.1:${peer.port}/ocpp`,
      identity: "CP14",
      client: globalClient(),
      limits: { pingIntervalMs: 0, maxFrameBytes },
    });
    if (!connected.ok) throw new Error("Not connected");
    await until(
      () => received.length > 0 && events.some(({ type }) => type === "connection-closed"),
    );
    return {
      events: events.map(summary),
      received,
      state: connected.value.state,
    };
  } finally {
    peer.stop(true);
  }
}

/**
 * A station on globalClient, Bun's `WebSocket`, offering ocpp1.6 to a peer
 * written by hand on `node:net` that answers 101 with `protocol`, or with no
 * subprotocol (`Bun.serve` answers with the one offered when its `upgrade`
 * gives none): what `connectWebSocket` returns, the events the station told, and
 * what the peer read after its answer, a close frame's code or "end".
 */
async function stationSubprotocol(protocol?: string) {
  const received: (number | "end")[] = [];
  const peers: Socket[] = [];
  const peer = createServer((socket) => {
    peers.push(socket);
    let request = "";
    let answered = false;
    socket.on("error", () => {});
    socket.on("end", () => void received.push("end"));
    socket.on("data", (data: Buffer) => {
      if (answered) {
        // A client frame is masked: its payload starts after the 4 mask bytes.
        if ((data[0]! & 0x0f) === 0x8 && (data[1]! & 0x7f) >= 2) {
          received.push(((data[6]! ^ data[2]!) << 8) | (data[7]! ^ data[3]!));
        }
        return;
      }
      request += data.toString("latin1");
      const key = /sec-websocket-key: *(\S+)/i.exec(request)?.[1];
      if (!request.includes("\r\n\r\n") || key === undefined) return;
      answered = true;
      const accept = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n` +
          (protocol === undefined ? "" : `Sec-WebSocket-Protocol: ${protocol}\r\n`) +
          "\r\n",
      );
    });
  });
  await new Promise<void>((resolve) => peer.listen(0, "127.0.0.1", resolve));
  const { port } = peer.address() as AddressInfo;
  try {
    const station = createStation({ offers: [offer16] });
    const events: EndpointEvent[] = [];
    for (const type of [
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
    ] as const) {
      onEvent(station, type, (event) => void events.push(event));
    }
    const connected = await connectWebSocket(station, {
      url: `ws://127.0.0.1:${port}/ocpp`,
      identity: "CP19",
      client: globalClient(),
      limits: { pingIntervalMs: 0 },
    });
    // Leaves Bun the time to tell the peer of a close, if any comes.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return {
      result: connected.ok ? "connected" : connected.error,
      events: events.map(summary),
      received,
    };
  } finally {
    for (const socket of peers) socket.destroy();
    await new Promise((resolve) => peer.close(resolve));
  }
}

/** The status line and headers of the answer to a request written by hand. */
function raw(
  path: string,
  headers: Readonly<Record<string, string>>,
  port = served.port,
): Promise<{ status: number; headers: Map<string, string> }> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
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
const handshake = async (path: string, protocols?: string, port = served.port) => {
  const answer = await raw(
    path,
    {
      ...upgrade,
      ...(protocols !== undefined && { "Sec-WebSocket-Protocol": protocols }),
    },
    port,
  );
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
  return sent(path, size, served.port, told, () => delivered);
}

/** The same on the listener that refuses compression. */
async function plainFrame(path: string, size: number) {
  return sent(path, size, plainServed.port, plainTold, () => plainDelivered);
}

async function sent(
  path: string,
  size: number,
  port: number,
  log: readonly EndpointEvent[],
  count: () => number,
) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, ["ocpp1.6"]);
  const closed = new Promise<number>((resolve) =>
    ws.addEventListener("close", (e) => resolve(e.code)),
  );
  await new Promise((resolve) => ws.addEventListener("open", resolve));
  // Bun's client offers permessage-deflate, and compresses what it sends.
  const compressed = ws.extensions.includes("permessage-deflate");
  const from = log.length;
  const before = count();
  ws.send(" ".repeat(size));
  const code = await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 200))]);
  ws.close();
  await closed;
  const events = log.slice(from).map(({ type }) => type);
  return { compressed, code, delivered: count() - before, events };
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
    unauthorized: await (async () => {
      const answer = await raw(
        "/ocpp/AL1000",
        {
          ...upgrade,
          "Sec-WebSocket-Protocol": "ocpp1.6",
          // "AL1000:" then the key "secret": `authorize` refuses it.
          Authorization: `Basic ${btoa("AL1000:secret")}`,
        },
        securedServed.port,
      );
      return {
        status: answer.status,
        challenge: answer.headers.get("www-authenticate") ?? null,
      };
    })(),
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
    // `compression: false`: no extension in the answer, and an oversized
    // frame refused by Bun at its header, uncompressed.
    uncompressed: {
      selected: await handshake("/ocpp/CP10", "ocpp1.6", plainServed.port),
      beyondLimit: await plainFrame("/ocpp/CP11", maxFrameBytes + 1),
    },
    // What connection-opened reports: Bun tells no extension it negotiated.
    compression: await (async () => {
      await raw("/ocpp/CP12", {
        ...upgrade,
        "Sec-WebSocket-Protocol": "ocpp1.6",
        "Sec-WebSocket-Extensions": "x-unknown",
      });
      const of = (log: readonly EndpointEvent[], identity: string) => async () => {
        const opened = () =>
          log.find((event) => event.type === "connection-opened" && event.identity === identity);
        await until(() => opened() !== undefined);
        const event = opened();
        return event?.type === "connection-opened" ? event.compression : undefined;
      };
      return {
        offered: await of(told, "CP1")(),
        notOffered: await of(told, "CP12")(),
        off: await of(plainTold, "CP10")(),
      };
    })(),
    // What a station on globalClient reads from Bun's WebSocket once open, on
    // a Bun CSMS of its own: what Bun counts of open WebSockets is its alone.
    station: await (async () => {
      const { log, listener: own, bun } = serving({});
      try {
        const station = createStation({ offers: [offer16] });
        const opened: EndpointEvent[] = [];
        onEvent(station, "connection-opened", (event) => void opened.push(event));
        const closed: EndpointEvent[] = [];
        onEvent(station, "connection-closed", (event) => void closed.push(event));
        const connected = await connectWebSocket(station, {
          url: `ws://127.0.0.1:${bun.port}/ocpp`,
          identity: "CP13",
          client: globalClient(),
          limits: { pingIntervalMs: 0 },
        });
        if (!connected.ok) throw new Error("Not connected");
        await until(() => log.some(({ type }) => type === "session-opened"));
        const before = bun.pendingWebSockets;
        await close(connected.value);
        // What the Bun CSMS told of the close of the station.
        const received = () => log.filter(({ type }) => type === "connection-closed");
        await until(() => received().length > 0);
        const after = bun.pendingWebSockets;
        const [event] = opened;
        return event?.type === "connection-opened"
          ? {
              compression: event.compression,
              closed: closed.map(summary),
              received: received().map(summary),
              pendingWebSockets: { before, after },
            }
          : undefined;
      } finally {
        await close(own);
        bun.stop(true);
      }
    })(),
    stationBeyondLimit: await oversizedToStation(),
    stationSubprotocol: {
      absent: await stationSubprotocol(),
      foreign: await stationSubprotocol("ocpp2.0.1"),
    },
    goingAway: await goingAway(),
    saturated: await saturated(),
  };
  await until(() => told.some(({ type }) => type === "session-opened"));
  // The identities that got a session, and the handshakes refused: none of CP2 and CP3.
  const opened = told.flatMap((event) => (event.type === "session-opened" ? [event.identity] : []));
  const rejected = told.flatMap((event) =>
    event.type === "handshake-rejected" ? [event.failure.kind] : [],
  );
  process.stdout.write(JSON.stringify({ ...result, opened, rejected }));
} finally {
  for (const socket of sockets) socket.destroy();
  await close(listener);
  await close(plainListener);
  await close(securedListener);
  served.stop(true);
  plainServed.stop(true);
  securedServed.stop(true);
}
