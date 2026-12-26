// The client adapters over real sockets on the loopback (ADR 0016): what the
// socket of each runtime tells the core, what it sends, and how a handshake
// ends when the URL is refused or the station gives up.
import { createHash } from "node:crypto";
import { createServer as createTcpServer } from "node:net";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createStation, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { networkReasonOf, wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { createVirtualTime } from "../src/testing/index.js";
import { bridgeSocket } from "../src/transports/websocket/core/bridge.js";
import type { SocketEnd } from "../src/transports/websocket/core/bridge.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import { compressionOf } from "../src/transports/websocket/core/socket.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { closeAll, later, loopback } from "./websocket-loopback.js";
import { offer16, unwrap } from "./session-peer.js";

afterEach(closeAll);

const clients: [string, () => ClientAdapter][] = [
  ["ws", () => wsClient(WebSocket)],
  ["globalClient", () => globalClient()],
];

const limits = { maxFrameBytes: 1_048_576 };

const until = async (check: () => boolean): Promise<void> => {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 400) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** A `ws` server on the loopback that selects ocpp1.6. */
async function server() {
  const { http, url } = await loopback();
  const wss = new WebSocketServer({
    server: http,
    perMessageDeflate: false,
    handleProtocols: () => "ocpp1.6",
  });
  later(() => new Promise<void>((resolve) => wss.close(() => resolve())));
  return { wss, url };
}

/** Opens `client` on `url`, and records what its socket tells. */
async function opened(client: ClientAdapter, url: string) {
  const outcome = await new Promise<ClientOutcome>((resolve) =>
    client.open(url, ["ocpp1.6"], limits, resolve),
  );
  if (outcome.kind !== "open") throw new Error(`Not opened: ${outcome.kind}`);
  const { socket } = outcome;
  later(() => socket.close(1000));
  const told: string[] = [];
  socket.listen({
    text: (data) => void told.push(`text:${data}`),
    binary: () => void told.push("binary"),
    oversized: () => void told.push("oversized"),
    close: (code, clean) => void told.push(`close:${code}:${clean}`),
    error: (closing) => void told.push(closing === undefined ? "error" : `error:${closing}`),
    pong: () => void told.push("pong"),
  });
  return { socket, told };
}

describe.each(clients)("the socket of the %s client adapter", (_name, make) => {
  it("tells a binary frame without its content", async () => {
    const { wss, url } = await server();
    wss.on("connection", (ws) => setTimeout(() => ws.send(Buffer.from([1, 2, 3])), 20));
    const { told } = await opened(make(), url);
    await until(() => told.length > 0);
    expect(told).toStrictEqual(["binary"]);
  });

  it("tells an error, then an end without a close frame, on a frame the runtime refuses", async () => {
    const { http, url } = await loopback();
    http.on("upgrade", (request, socket: Duplex) => {
      const key = request.headers["sec-websocket-key"] ?? "";
      const accept = createHash("sha1")
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ocpp1.6\r\n\r\n`,
      );
      // Opcode 3 is reserved: the runtime fails the connection.
      setTimeout(() => socket.write(Buffer.from([0x83, 0x00])), 20);
      socket.on("data", () => socket.destroy());
      socket.on("error", () => {});
    });
    const { told } = await opened(make(), url);
    await until(() => told.some((event) => event.startsWith("close")));
    // ws names the code it sent (#285); a WHATWG WebSocket's error carries none.
    expect(told).toStrictEqual([_name === "ws" ? "error:1002" : "error", "close:1006:false"]);
  });

  it("sends a text, and tells the bytes not written yet", async () => {
    const { wss, url } = await server();
    const received: string[] = [];
    wss.on("connection", (ws) => ws.on("message", (data) => received.push(String(data))));
    const { socket } = await opened(make(), url);
    expect(socket.bufferedAmount).toBe(0);
    socket.send("hello");
    const large = "x".repeat(8 * 1_048_576);
    socket.send(large);
    expect(socket.bufferedAmount).toBeGreaterThan(0);
    await until(() => received.length === 2);
    expect(received[0]).toBe("hello");
    expect(received[1]?.length).toBe(large.length);
    await until(() => socket.bufferedAmount === 0);
  });
});

describe("the socket of the ws client adapter", () => {
  it("pings, and tells the pong", async () => {
    const { wss, url } = await server();
    const pinged: number[] = [];
    wss.on("connection", (ws) => ws.on("ping", () => pinged.push(1)));
    const { socket, told } = await opened(wsClient(WebSocket), url);
    socket.ping?.();
    await until(() => told.length > 0);
    expect(pinged).toStrictEqual([1]);
    expect(told).toStrictEqual(["pong"]);
  });
});

describe("the compression of the globalClient adapter", () => {
  it("reports what globalClient's runtime negotiated", async () => {
    const { http, url } = await loopback();
    const wss = new WebSocketServer({
      server: http,
      perMessageDeflate: { serverNoContextTakeover: true },
      handleProtocols: () => "ocpp1.6",
    });
    later(() => new Promise<void>((resolve) => wss.close(() => resolve())));
    const { socket } = await opened(globalClient(), url);
    expect(compressionOf(socket.extensions)).toStrictEqual({ compression: "permessage-deflate" });
  });

  it("reports none when the server negotiated none", async () => {
    const { url } = await server();
    const { socket } = await opened(globalClient(), url);
    expect(compressionOf(socket.extensions)).toStrictEqual({ compression: "none" });
  });

  it("reports unknown from a runtime whose WebSocket has no extensions", async () => {
    /** A WHATWG `WebSocket` that opens at once, without `extensions`. */
    class Bare extends EventTarget {
      readonly readyState = 1;
      readonly bufferedAmount = 0;
      readonly protocol = "ocpp1.6";
      binaryType = "blob";
      constructor() {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }
      send(): void {}
      close(): void {}
    }
    vi.stubGlobal("WebSocket", Bare);
    later(() => void vi.unstubAllGlobals());
    const outcome = await new Promise<ClientOutcome>((resolve) =>
      globalClient().open("ws://127.0.0.1/CP1", ["ocpp1.6"], limits, resolve),
    );
    if (outcome.kind !== "open") throw new Error(`Not opened: ${outcome.kind}`);
    expect(outcome.socket.extensions).toBeUndefined();
    expect(compressionOf(outcome.socket.extensions)).toStrictEqual({ compression: "unknown" });
  });
});

describe("the pings of the globalClient adapter", () => {
  /** A WHATWG `WebSocket` that opens at once. */
  class Plain extends EventTarget {
    readonly readyState = 1;
    readonly bufferedAmount = 0;
    readonly protocol = "ocpp1.6";
    binaryType = "blob";
    constructor() {
      super();
      setTimeout(() => this.dispatchEvent(new Event("open")), 0);
    }
    send(): void {}
    close(): void {}
  }
  /** As that of Bun: a pong answers each ping, and `terminate` tells the end. */
  class OfBun extends Plain {
    ping = (): void => void this.dispatchEvent(new Event("pong"));
    terminate = () =>
      void this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, wasClean: false }));
  }
  /** A class that took the place of Bun's: it pings, and cannot terminate. */
  class PingOnly extends OfBun {
    override terminate = undefined as never;
  }
  /** The other way round. */
  class TerminateOnly extends OfBun {
    override ping = undefined as never;
  }
  const stub = (globals: Record<string, unknown>): void => {
    for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
    later(() => void vi.unstubAllGlobals());
  };

  it("are those of the WebSocket of Bun, which is terminated too", async () => {
    stub({ Bun: {}, WebSocket: OfBun });
    const { socket, told } = await opened(globalClient(), "ws://127.0.0.1");
    socket.ping?.();
    socket.terminate?.();
    expect(told).toStrictEqual(["pong", "close:1006:false"]);
  });

  it("are kept without a terminate that the socket lacks", async () => {
    stub({ Bun: {}, WebSocket: PingOnly });
    const { socket, told } = await opened(globalClient(), "ws://127.0.0.1");
    expect(socket.terminate).toBeUndefined();
    socket.ping?.();
    expect(told).toStrictEqual(["pong"]);
  });

  it("end a connection by close, without a pong nor a terminate", async () => {
    const closes: (number | undefined)[] = [];
    class Mute extends PingOnly {
      override ping = () => {};
      override close(code?: number): void {
        closes.push(code);
      }
    }
    stub({ Bun: {}, WebSocket: Mute });
    const outcome = await new Promise<ClientOutcome>((resolve) =>
      globalClient().open("ws://127.0.0.1", ["ocpp1.6"], limits, resolve),
    );
    if (outcome.kind !== "open") throw new Error(`Not opened: ${outcome.kind}`);
    const time = createVirtualTime();
    const ends: SocketEnd[] = [];
    const transport = bridgeSocket(outcome.socket, {
      scheduler: time.scheduler,
      limits: { pingIntervalMs: 100, pongTimeoutMs: 30 },
      closeBoundMs: 50,
      ended: (end) => void ends.push(end),
    });
    transport.subscribe({ message: () => {}, closed: () => {} });
    await time.advance(130);
    // Without the 1001 of the core, which a WHATWG `WebSocket` refuses.
    expect(closes).toStrictEqual([undefined]);
    await time.advance(50);
    await until(() => ends.length > 0);
    expect(ends).toStrictEqual([{ code: 1006, clean: false, initiator: "network" }]);
  });

  it("are absent from a socket under Bun that only terminates", async () => {
    stub({ Bun: {}, WebSocket: TerminateOnly });
    const { socket, told } = await opened(globalClient(), "ws://127.0.0.1");
    expect(socket.ping).toBeUndefined();
    socket.terminate?.();
    expect(told).toStrictEqual(["close:1006:false"]);
  });

  it.each([
    ["another runtime", { Bun: undefined, WebSocket: OfBun }],
    ["another class under Bun", { Bun: {}, WebSocket: Plain }],
  ])("are absent on %s", async (_, globals) => {
    stub(globals);
    const { socket } = await opened(globalClient(), "ws://127.0.0.1");
    expect(socket.ping).toBeUndefined();
    expect(socket.terminate).toBeUndefined();
  });
});

describe("why the ws client adapter could not connect", () => {
  /** A port of the loopback that no one listens to: the one that a server just left. */
  async function freePort(): Promise<number> {
    const server = createTcpServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return port;
  }

  it("is told by the code of the runtime, and never with its address", async () => {
    const cut = createTcpServer((socket) => socket.once("data", () => socket.destroy()));
    await new Promise<void>((resolve) => cut.listen(0, "127.0.0.1", resolve));
    later(() => void cut.close());
    const client = wsClient(WebSocket);
    const attempt = (url: string) =>
      new Promise<ClientOutcome>((resolve) => client.open(url, ["ocpp1.6"], limits, resolve));
    expect(await attempt(`ws://127.0.0.1:${await freePort()}/`)).toStrictEqual({
      kind: "network",
      reason: "refused",
    });
    expect(await attempt(`ws://127.0.0.1:${(cut.address() as AddressInfo).port}/`)).toStrictEqual({
      kind: "network",
      reason: "reset",
    });
  });

  it.each([
    ["ECONNREFUSED", "refused"],
    ["ENOTFOUND", "name-not-resolved"],
    ["EAI_AGAIN", "name-not-resolved"],
    ["EHOSTUNREACH", "unreachable"],
    ["ENETUNREACH", "unreachable"],
    ["ETIMEDOUT", "unreachable"],
    ["ECONNRESET", "reset"],
    ["EPIPE", "reset"],
    ["EMFILE", undefined],
    [undefined, undefined],
  ])("reads the code %s as %s", (code, reason) => {
    expect(networkReasonOf(code)).toBe(reason);
  });
});

describe.each(clients)("a handshake of the %s client adapter", (_name, make) => {
  it("fails as network on a URL the runtime refuses, unless aborted at once", async () => {
    const outcomes: ClientOutcome[] = [];
    const client = make();
    client.open("foo://127.0.0.1/CP1", ["ocpp1.6"], limits, (outcome) => outcomes.push(outcome));
    const abort = client.open("foo://127.0.0.1/CP2", ["ocpp1.6"], limits, (outcome) =>
      outcomes.push(outcome),
    );
    abort();
    expect(outcomes).toStrictEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(outcomes).toStrictEqual([{ kind: "network" }]);
  });

  it("tells nothing once aborted while pending, and drops the connection", async () => {
    const { http, url } = await loopback();
    const held: Duplex[] = [];
    let dropped = false;
    // Never answers the upgrade.
    http.on("upgrade", (_request, socket: Duplex) => {
      held.push(socket);
      later(() => void socket.destroy());
      socket.on("error", () => {});
      socket.on("end", () => (dropped = true));
      // Reads, to see the end of the connection.
      socket.resume();
    });
    const outcomes: ClientOutcome[] = [];
    const abort = make().open(`${url}/CP1`, ["ocpp1.6"], limits, (outcome) =>
      outcomes.push(outcome),
    );
    await until(() => held.length > 0);
    abort();
    await until(() => dropped);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(outcomes).toStrictEqual([]);
  });
});

describe("a station through globalClient, sent a text beyond maxFrameBytes", () => {
  it("ends the connection with limit frame-bytes, its runtime sending the peer no close code", async () => {
    const maxFrameBytes = 1024;
    const { wss, url } = await server();
    // What the peer receives: the code of the station's close frame.
    const received: number[] = [];
    wss.on("connection", (ws) => {
      ws.on("close", (code) => void received.push(code));
      // ASCII: one byte a character.
      ws.send("x".repeat(maxFrameBytes + 1));
    });
    const station = createStation({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    for (const type of ["limit", "session-ended", "connection-closed"] as const) {
      onEvent(station, type, (event) => void told.push(event));
    }
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: globalClient(),
        limits: { pingIntervalMs: 0, maxFrameBytes },
      }),
    );
    later(() => close(connection));
    await until(() => received.length > 0 && told.some(({ type }) => type === "connection-closed"));
    expect(told.map(({ type }) => type)).toStrictEqual([
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[0]).toMatchObject({ bound: "frame-bytes", identity: "CP1" });
    expect(told[1]).toMatchObject({ initiator: "limit" });
    // The station tells the code it chose; its runtime sends none: a WHATWG
    // `WebSocket` lets a script close with 1000 or 3000-4999 only.
    expect(told[2]).toMatchObject({ code: 1009, clean: true, initiator: "limit" });
    expect(received).toStrictEqual([1005]);
    expect(connection.state).toBe("closed");
  });
});

describe("a station through globalClient, closing with a code its runtime refuses", () => {
  it("ends the connection with limit binary-frame on a binary frame, the peer receiving no close code", async () => {
    const { wss, url } = await server();
    const received: number[] = [];
    wss.on("connection", (ws) => {
      ws.on("close", (code) => void received.push(code));
      ws.send(Buffer.from([1, 2, 3]));
    });
    const station = createStation({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    for (const type of ["limit", "connection-closed"] as const) {
      onEvent(station, type, (event) => void told.push(event));
    }
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client: globalClient(),
        limits: { pingIntervalMs: 0 },
      }),
    );
    later(() => close(connection));
    await until(() => received.length > 0 && told.some(({ type }) => type === "connection-closed"));
    expect(told[0]).toMatchObject({ type: "limit", bound: "binary-frame", identity: "CP1" });
    // The station tells the code it chose; a WHATWG `WebSocket` lets a script
    // close with 1000 or 3000-4999 only, so its runtime sends none.
    expect(told[1]).toMatchObject({ code: 1003, clean: true, initiator: "limit" });
    expect(received).toStrictEqual([1005]);
  });

  it("closes without a code when the ids port throws, which 1011 stands for", async () => {
    const { wss, url } = await server();
    const received: number[] = [];
    wss.on("connection", (ws) => void ws.on("close", (code) => void received.push(code)));
    const error = new Error("Faulty ids");
    const station = createStation({
      offers: [offer16],
      ids: {
        next: () => {
          throw error;
        },
      },
    });
    const told: EndpointEvent[] = [];
    onEvent(station, "connection-closed", (event) => void told.push(event));
    await expect(
      connectWebSocket(station, { url: `${url}/ocpp`, identity: "CP1", client: globalClient() }),
    ).rejects.toBe(error);
    await until(() => received.length > 0);
    expect(received).toStrictEqual([1005]);
    // No connection was told, so none is closed.
    expect(told).toStrictEqual([]);
  });
});
