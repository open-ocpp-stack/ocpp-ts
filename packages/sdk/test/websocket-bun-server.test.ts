// The `Bun.serve` server adapter (ADR 0016), over a fake Bun server and fake
// sockets under Node; `websocket-bun-runtime.ts` runs it under Bun itself.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { createCsms } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { bunServerAdapter } from "../src/transports/websocket/adapters/bun-server.js";
import type {
  BunServer,
  BunServerWebSocket,
} from "../src/transports/websocket/adapters/bun-server.js";
import { close } from "../src/transports/websocket/close.js";
import { BASIC_CHALLENGE } from "../src/transports/websocket/core/basic-auth.js";
import type { UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type { AcceptedSocket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16 } from "./session-peer.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A request to upgrade, as Bun hands it to `fetch`. */
function upgradeRequest(path: string, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1:8080" + path, {
    headers: { Connection: "Upgrade", Upgrade: "websocket", ...headers },
  });
}

interface Upgraded {
  readonly headers: Readonly<Record<string, string>>;
  readonly data: unknown;
}

/** A Bun server that records its upgrades, or refuses them when `fails`. */
function fakeServer(fails = false) {
  const upgrades: Upgraded[] = [];
  const server: BunServer = {
    upgrade(_request, options) {
      upgrades.push(options);
      return !fails;
    },
    requestIP: () => ({ address: "127.0.0.1" }),
  };
  return { server, upgrades };
}

interface FakeBunSocket extends BunServerWebSocket {
  readonly sent: string[];
  readonly closes: (number | undefined)[];
  pings: number;
  terminated: boolean;
}

/** A Bun socket; `closed` is told each `close`, as a peer that answers would be. */
function fakeSocket(
  data: unknown,
  sends = 10,
  closed?: (ws: FakeBunSocket, code: number | undefined) => void,
): FakeBunSocket {
  const fake: FakeBunSocket = {
    data,
    readyState: 1,
    sent: [],
    closes: [],
    pings: 0,
    terminated: false,
    send(text) {
      fake.sent.push(text);
      return sends;
    },
    close(code) {
      fake.closes.push(code);
      closed?.(fake, code);
    },
    ping: () => void (fake.pings += 1),
    terminate: () => void (fake.terminated = true),
    getBufferedAmount: () => 7,
  };
  return fake;
}

/** The adapter listening with `upgrade`, which records the requests. */
function listening(maxFrameBytes = 1024) {
  const adapter = bunServerAdapter();
  const requests: UpgradeRequest[] = [];
  const stop = adapter.listen((request) => requests.push(request), { maxFrameBytes });
  cleanups.push(stop);
  return { adapter, requests, stop };
}

/** A listener that records the events of the requests it is given. */
function recorder(): SocketListener & { readonly seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    text: (data) => void seen.push("text " + data),
    binary: () => void seen.push("binary"),
    oversized: () => void seen.push("oversized"),
    close: (code, clean) => void seen.push(`close ${code} ${clean}`),
    error: (closing) => void seen.push(closing === undefined ? "error" : `error ${closing}`),
    pong: () => void seen.push("pong"),
  };
}

describe("the Bun server adapter", () => {
  it("configures Bun so that the core alone negotiates, bounds frames and keeps alive", () => {
    const adapter = bunServerAdapter();
    expect(() => adapter.websocket.maxPayloadLength).toThrow(TypeError);
    expect(() => adapter.websocket.perMessageDeflate).toThrow(TypeError);
    cleanups.push(adapter.listen(() => {}, { maxFrameBytes: 2048 }));
    expect(adapter.websocket).toMatchObject({
      maxPayloadLength: 2048,
      perMessageDeflate: false,
      idleTimeout: 0,
      sendPings: false,
    });
  });

  it("passes Bun a backpressureLimit above the listener's bound, read once before Bun.serve", () => {
    const adapter = bunServerAdapter();
    expect(() => adapter.websocket.backpressureLimit).toThrow(TypeError);
    const listener = listenWebSocket(createCsms({ offers: [offer16] }), {
      server: adapter,
      limits: { pingIntervalMs: 0 },
    });
    // The default bound of 4 MiB, plus the 1 KiB margin.
    expect(adapter.websocket.backpressureLimit).toBe(4 * 1024 * 1024 + 1024);
    cleanups.push(() => close(listener));

    // Above Bun's own 16 MiB default.
    const above = bunServerAdapter();
    const bound = 24 * 1024 * 1024;
    const wide = listenWebSocket(createCsms({ offers: [offer16] }), {
      server: above,
      limits: { pingIntervalMs: 0, maxBufferedBytes: bound },
    });
    cleanups.push(() => close(wide));
    expect(above.websocket.backpressureLimit).toBe(bound + 1024);
  });

  it("keeps Bun's 16 MiB backpressureLimit when listen gives no bound", () => {
    const adapter = bunServerAdapter();
    cleanups.push(adapter.listen(() => {}, { maxFrameBytes: 2048 }));
    expect(adapter.websocket.backpressureLimit).toBe(16 * 1024 * 1024);
  });

  it("keeps closeOnBackpressureLimit false", () => {
    const adapter = bunServerAdapter();
    expect(adapter.websocket.closeOnBackpressureLimit).toBe(false);
  });

  it("throws the backpressureLimit before the listener has listened, and once it stopped", () => {
    const adapter = bunServerAdapter();
    expect(() => adapter.websocket.backpressureLimit).toThrow(TypeError);
    const stop = adapter.listen(() => {}, { maxFrameBytes: 2048, maxBufferedBytes: 4096 });
    expect(adapter.websocket.backpressureLimit).toBe(4096 + 1024);
    stop();
    expect(() => adapter.websocket.backpressureLimit).toThrow(TypeError);
  });

  it("accepts permessage-deflate when the listener asks for it", () => {
    const adapter = bunServerAdapter();
    cleanups.push(adapter.listen(() => {}, { maxFrameBytes: 2048, compression: true }));
    expect(adapter.websocket.perMessageDeflate).toBe(true);
  });

  it("hands the core the path, the headers, the address and the offered subprotocols", async () => {
    const { adapter, requests } = listening();
    const { server } = fakeServer();
    const answer = adapter.fetch(
      upgradeRequest("/ocpp/CP%201?token=secret", {
        "Sec-WebSocket-Protocol": "ocpp2.1, , ocpp1.6",
        Authorization: "Basic x",
      }),
      server,
    );
    const [request] = requests;
    expect(request?.protocols).toStrictEqual(["ocpp2.1", "ocpp1.6"]);
    expect(request?.connection).toMatchObject({
      path: "/ocpp/CP%201?token=secret",
      remoteAddress: "127.0.0.1",
      peerCertificate: undefined,
    });
    expect(request?.connection.header("authorization")).toBe("Basic x");
    expect(request?.connection.header("x-absent")).toBeUndefined();
    request?.refuse(404);
    expect((await answer)?.status).toBe(404);
  });

  it("tells the core a connection is secure when Bun serves it over TLS, and only then", () => {
    const { adapter, requests } = listening();
    const { server } = fakeServer();
    // Bun gives `fetch` an https URL under `tls`, whatever Host or X-Forwarded-Proto say.
    void adapter.fetch(upgradeRequest("/CP1"), server);
    void adapter.fetch(
      new Request("https://127.0.0.1:8443/CP2", {
        headers: { Connection: "Upgrade", Upgrade: "websocket" },
      }),
      server,
    );
    expect(requests.map((request) => request.connection.secure)).toStrictEqual([false, true]);
    for (const request of requests) request.refuse(404);
  });

  it("selects the subprotocol, or sends an empty one so that Bun writes none", async () => {
    const { adapter, requests } = listening();
    const { server, upgrades } = fakeServer();
    const selected = adapter.fetch(upgradeRequest("/CP1"), server);
    requests[0]?.accept("ocpp1.6", () => {});
    expect(await selected).toBeUndefined();
    const none = adapter.fetch(
      upgradeRequest("/CP1", { "Sec-WebSocket-Protocol": "chat" }),
      server,
    );
    requests[1]?.accept(undefined, () => {});
    expect(await none).toBeUndefined();
    expect(upgrades.map(({ headers }) => headers)).toStrictEqual([
      { "Sec-WebSocket-Protocol": "ocpp1.6" },
      { "Sec-WebSocket-Protocol": "" },
    ]);
  });

  it("answers each refusal with its status, and an abort with 503", async () => {
    const { adapter, requests } = listening();
    const { server } = fakeServer();
    const statuses: (number | undefined)[] = [];
    const challenges: (string | null | undefined)[] = [];
    for (const answer of [401, 404, 409, 503, "abort"] as const) {
      const pending = adapter.fetch(upgradeRequest("/CP1"), server);
      const request = requests.at(-1);
      if (answer === "abort") request?.abort();
      else request?.refuse(answer);
      // A second answer changes nothing.
      request?.refuse(404);
      const response = await pending;
      statuses.push(response?.status);
      challenges.push(response?.headers.get("www-authenticate"));
      expect(response?.headers.get("connection")).toBe("close");
    }
    expect(statuses).toStrictEqual([401, 404, 409, 503, 503]);
    // The Basic challenge on a 401 only, as the ws adapter writes it.
    expect(challenges).toStrictEqual([BASIC_CHALLENGE, null, null, null, null]);
  });

  it("answers 426 to a request that is no upgrade, and 503 when nothing listens", async () => {
    const { adapter, stop } = listening();
    const { server } = fakeServer();
    const plain = await adapter.fetch(new Request("http://127.0.0.1/CP1"), server);
    expect(plain?.status).toBe(426);
    expect(plain?.headers.get("upgrade")).toBe("websocket");
    stop();
    const stopped = await adapter.fetch(upgradeRequest("/CP1"), server);
    expect(stopped?.status).toBe(503);
    expect(() => adapter.websocket.maxPayloadLength).toThrow(TypeError);
  });

  it("answers 400 when Bun cannot upgrade, and tells the core it has no socket", async () => {
    const { adapter, requests } = listening();
    const { server } = fakeServer(true);
    const answer = adapter.fetch(upgradeRequest("/CP1"), server);
    const given: (AcceptedSocket | undefined)[] = [];
    requests[0]?.accept("ocpp1.6", (socket) => given.push(socket));
    expect((await answer)?.status).toBe(400);
    expect(given).toStrictEqual([undefined]);
  });

  it("gives the core a socket on open, which relays the events of Bun", async () => {
    const { adapter, requests } = listening();
    const { server, upgrades } = fakeServer();
    void adapter.fetch(upgradeRequest("/CP1"), server);
    let accepted: AcceptedSocket | undefined;
    requests[0]?.accept("ocpp1.6", (socket) => (accepted = socket));
    const ws = fakeSocket(upgrades[0]?.data);
    const { websocket } = adapter;
    websocket.open(ws);
    // Before the core listens: kept.
    websocket.message(ws, "early");
    const listener = recorder();
    if (accepted === undefined) throw new Error("No socket");
    expect(accepted.connection.path).toBe("/CP1");
    accepted.listen(listener);
    websocket.message(ws, new Uint8Array(2));
    websocket.pong(ws);
    websocket.close(ws, 1000, "");
    expect(listener.seen).toStrictEqual(["text early", "binary", "pong", "close 1000 true"]);
    expect(accepted.readyState).toBe(1);
    expect(accepted.bufferedAmount).toBe(7);
    accepted.send("[2]");
    accepted.ping?.();
    accepted.close(1002, "no");
    accepted.terminate?.();
    expect(ws).toMatchObject({ sent: ["[2]"], pings: 1, closes: [1002], terminated: true });
  });

  it("tells a frame Bun refused for its size, and a close without a close frame", async () => {
    const { adapter, requests } = listening();
    const { server, upgrades } = fakeServer();
    const listeners: ReturnType<typeof recorder>[] = [];
    for (const [code, reason] of [
      [1006, "Received too big message"],
      [1006, ""],
      // A frame Bun refused (#285): the code it sent, from its reason, then the close.
      [1006, "Received invalid opcode"],
      [1006, "Received invalid UTF-8"],
      // A reason it does not know fails no connection by name, nor one with a close frame.
      [1006, "Received something else"],
      [1002, "Received invalid opcode"],
    ] as const) {
      void adapter.fetch(upgradeRequest("/CP1"), server);
      requests.at(-1)?.accept("ocpp1.6", (socket) => {
        const listener = recorder();
        socket?.listen(listener);
        listeners.push(listener);
      });
      const ws = fakeSocket(upgrades.at(-1)?.data);
      adapter.websocket.open(ws);
      adapter.websocket.close(ws, code, reason);
    }
    expect(listeners.map(({ seen }) => seen)).toStrictEqual([
      ["oversized", "close 1006 false"],
      ["close 1006 false"],
      ["error 1002", "close 1006 false"],
      ["error 1007", "close 1006 false"],
      ["close 1006 false"],
      ["close 1002 true"],
    ]);
  });

  it("throws when Bun drops a frame it was given", async () => {
    const { adapter, requests } = listening();
    const { server, upgrades } = fakeServer();
    void adapter.fetch(upgradeRequest("/CP1"), server);
    let accepted: AcceptedSocket | undefined;
    requests[0]?.accept("ocpp1.6", (socket) => (accepted = socket));
    adapter.websocket.open(fakeSocket(upgrades[0]?.data, 0));
    expect(() => accepted?.send("[2]")).toThrow(Error);
  });

  it("gives none without an offer or with compression off, and nothing otherwise", () => {
    const extensionsOf = (compression: boolean, offer?: string): (string | undefined)[] => {
      const adapter = bunServerAdapter();
      const requests: UpgradeRequest[] = [];
      cleanups.push(
        adapter.listen((request) => requests.push(request), { maxFrameBytes: 1024, compression }),
      );
      const { server, upgrades } = fakeServer();
      const headers = offer === undefined ? {} : { "Sec-WebSocket-Extensions": offer };
      void adapter.fetch(upgradeRequest("/CP1", headers), server);
      const given: (string | undefined)[] = [];
      requests[0]?.accept("ocpp1.6", (socket) =>
        given.push(socket === undefined ? "no socket" : socket.extensions),
      );
      adapter.websocket.open(fakeSocket(upgrades[0]?.data));
      return given;
    };
    // Bun may decline an offer it cannot honour, and tells nothing of it: unknown.
    expect(extensionsOf(true, "permessage-deflate; client_max_window_bits")).toStrictEqual([
      undefined,
    ]);
    expect(extensionsOf(true, "x-webkit-deflate-frame, Permessage-Deflate")).toStrictEqual([
      undefined,
    ]);
    // Nothing to negotiate: none.
    expect(extensionsOf(true)).toStrictEqual([""]);
    expect(extensionsOf(true, "x-webkit-deflate-frame; permessage-deflate=1")).toStrictEqual([""]);
    expect(extensionsOf(false, "permessage-deflate")).toStrictEqual([""]);
  });

  it("opens a session for listenWebSocket", async () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const adapter = bunServerAdapter();
    const listener = listenWebSocket(csms, { server: adapter, limits: { pingIntervalMs: 0 } });
    cleanups.push(() => close(listener));
    expect(adapter.websocket.maxPayloadLength).toBe(1_048_576);
    const { server, upgrades } = fakeServer();
    const answer = adapter.fetch(
      upgradeRequest("/ocpp/CP1", { "Sec-WebSocket-Protocol": "ocpp1.6" }),
      server,
    );
    expect(await answer).toBeUndefined();
    const answers = (ws: FakeBunSocket, code: number | undefined): void =>
      queueMicrotask(() => adapter.websocket.close(ws, code ?? 1005, ""));
    adapter.websocket.open(fakeSocket(upgrades[0]?.data, 10, answers));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(told.map(({ type }) => type)).toStrictEqual(["connection-opened", "session-opened"]);
  });

  // Bun 1.4.5 gives no client certificate to `fetch`, `upgrade` or `open` (#216,
  // probed 2026-11-28): profile 3 must refuse, never accept a certificate unseen.
  it("refuses every station at profile 3 with tls/certificate, before authorize", async () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const asked: unknown[] = [];
    const adapter = bunServerAdapter();
    const listener = listenWebSocket(csms, {
      server: adapter,
      security: { profile: 3 },
      authorize: (request) => {
        asked.push(request);
        return { ok: true, serialNumber: "CP1" };
      },
    });
    cleanups.push(() => close(listener));
    const { server, upgrades } = fakeServer();
    const answer = await adapter.fetch(
      new Request("https://127.0.0.1:8443/ocpp/CP1", {
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": "ocpp1.6",
        },
      }),
      server,
    );
    expect(answer?.status).toBe(503);
    expect(upgrades).toStrictEqual([]);
    expect(asked).toStrictEqual([]);
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "tls", reason: "certificate" } },
    ]);
    expect(told).toHaveLength(1);
  });

  it("terminates a replacement beyond the frames it keeps while the first never closes", async () => {
    const csms = createCsms({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const adapter = bunServerAdapter();
    // Not closed after the test: its silent first socket would never end.
    listenWebSocket(csms, { server: adapter, limits: { pingIntervalMs: 0, maxKeptFrames: 3 } });
    const { server, upgrades } = fakeServer();
    const sockets: FakeBunSocket[] = [];
    for (let index = 0; index < 2; index += 1) {
      const headers = { "Sec-WebSocket-Protocol": "ocpp1.6" };
      expect(await adapter.fetch(upgradeRequest("/CP1", headers), server)).toBeUndefined();
      // Silent: neither answers a close.
      const ws = fakeSocket(upgrades.at(-1)?.data);
      sockets.push(ws);
      adapter.websocket.open(ws);
    }
    const [first, second] = sockets;
    expect(first?.closes).toStrictEqual([1000]);
    if (second === undefined) throw new Error("No second socket");
    for (let index = 0; index < 3; index += 1) adapter.websocket.message(second, "[2]");
    expect(second.terminated).toBe(false);
    adapter.websocket.message(second, "[2]");
    expect(second).toMatchObject({ terminated: true, closes: [] });
    expect(told.filter(({ type }) => type === "handshake-rejected")).toMatchObject([
      { failure: { kind: "limit", bound: "kept" }, identity: "CP1" },
    ]);
  });
});

// The wire facts that only Bun can show, from `websocket-bun-runtime.ts` run by
// `bun`, which CI installs with mise.
describe("the Bun server adapter under Bun", () => {
  // One run of the script serves every test of this block.
  let output: Record<string, unknown> | undefined;
  const run = (): Record<string, unknown> => {
    if (output !== undefined) return output;
    const script = fileURLToPath(new URL("websocket-bun-runtime.ts", import.meta.url));
    const ran = spawnSync("bun", [script], { encoding: "utf8", timeout: 20_000 });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    output = JSON.parse(ran.stdout) as Record<string, unknown>;
    return output;
  };

  it("writes what OCPP requires on the raw HTTP answers", () => {
    const { stationSubprotocol: _, ...rest } = run();
    const deflate = "permessage-deflate; client_no_context_takeover; server_no_context_takeover";
    expect(rest).toStrictEqual({
      selected: {
        status: 101,
        protocol: "ocpp1.6",
        extensions: deflate,
      },
      // Bun negotiates the extension before the core closes the connection.
      foreign: { status: 101, protocol: null, extensions: deflate },
      absent: { status: 101, protocol: null, extensions: deflate },
      identity: { status: 404 },
      duplicate: { status: 409 },
      // Profile 1, credentials refused: the challenge RFC 9110 §15.5.2 requires.
      unauthorized: { status: 401, challenge: 'Basic realm="OCPP"' },
      plain: { status: 426 },
      // Delivered whole: the bridge refuses it as no OCPP frame, and the station closes.
      atLimit: {
        compressed: true,
        delivered: 1,
        events: ["refused-frame", "session-ended", "connection-closed"],
      },
      // Refused by Bun, which bounds the message once inflated: the core never reads it.
      beyondLimit: {
        compressed: true,
        code: 1009,
        delivered: 0,
        events: ["limit", "session-ended", "connection-closed"],
      },
      paths: ["/ocpp/", "/ocpp/", "/ocpp/C%2FP9?token=a"],
      // `compression: false`: Bun answers with no extension, and refuses an
      // oversized frame at its header, before the core reads it.
      uncompressed: {
        selected: { status: 101, protocol: "ocpp1.6", extensions: null },
        beyondLimit: {
          compressed: false,
          code: 1009,
          delivered: 0,
          events: ["limit", "session-ended", "connection-closed"],
        },
      },
      // A refused subprotocol (CP2, CP3) is told as such, and opens no session.
      opened: ["CP1", "CP7", "CP8", "C/P9", "CP12"],
      rejected: [
        "subprotocol-mismatch",
        "subprotocol-absent",
        "identity",
        "duplicate-identity",
        "identity",
        "identity",
      ],
      // Bun may decline an offer and tells nothing of it: unknown when offered.
      compression: { offered: "unknown", notOffered: "none", off: "none" },
      // globalClient on Bun's WebSocket reads what Bun negotiated from `extensions`.
      // Its connector closes with 1000, which the Bun CSMS receives.
      station: {
        compression: "permessage-deflate",
        closed: ["connection-closed:local:1000:true"],
        received: ["connection-closed:peer:1000:true"],
        // Bun holds its WebSocket no more once it told the CSMS of the close.
        pendingWebSockets: { before: 1, after: 0 },
      },
      // A station on globalClient sent a text beyond maxFrameBytes: it tells
      // 1009, while Bun's `WebSocket`, which a script may close with 1000 or
      // 3000-4999 only, sends the peer a close frame without a code (1005).
      stationBeyondLimit: {
        events: ["limit:frame-bytes", "session-ended", "connection-closed:limit:1009:true"],
        received: [1005],
        state: "closed",
      },
      // A listener closing with a drain closes its connection with 1001, and
      // Bun holds no WebSocket open once `close` has resolved.
      goingAway: {
        station: ["connection-closed:peer:1001:true"],
        csms: ["connection-closed:local:1001:true"],
        state: "closed",
        pendingWebSockets: { before: 1, after: 0 },
      },
      // At maxConnections, and at maxPendingHandshakes 0: 503, and no session
      // for the refused handshake.
      saturated: {
        connections: {
          statuses: [101, 503],
          events: [
            "connection-opened",
            "session-opened",
            "limit:connections",
            "handshake-rejected:limit:connections",
          ],
        },
        handshakes: {
          status: 503,
          events: ["limit:handshakes", "handshake-rejected:limit:handshakes"],
        },
      },
    });
  });

  it("opens no session on a globalClient station whose server answers with no subprotocol or a foreign one", () => {
    // Bun's `WebSocket` fails the handshake itself, as Node's does: a
    // `network` failure, no event, and the peer reads the end of the TCP
    // connection without a close frame.
    const refused = { result: { kind: "network" }, events: [], received: ["end"] };
    expect(run().stationSubprotocol).toStrictEqual({ absent: refused, foreign: refused });
  });
});

// maxBufferedBytes over Bun's own sockets (#283), from
// `websocket-bun-pings.ts` run by `bun`: the keepalive of its own `WebSocket`.
describe("the pings of globalClient under Bun", () => {
  it("keep the connection, change of interval, and end it without a pong", () => {
    const script = fileURLToPath(new URL("websocket-bun-pings.ts", import.meta.url));
    const ran = spawnSync("bun", [script], { encoding: "utf8", timeout: 20_000 });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(JSON.parse(ran.stdout)).toStrictEqual({
      answered: { silent: true, state: "connected", ends: ["local:1000:true"] },
      // Terminated: the peer saw the end of the TCP connection too.
      unanswered: ["network:1006:false"],
    });
  }, 25_000);
});

// `websocket-bun-backpressure.ts` run by `bun`: what a peer that never reads
// makes of the SDK's bound, and whether Bun drops a frame first.
describe("maxBufferedBytes under Bun", () => {
  const script = fileURLToPath(new URL("websocket-bun-backpressure.ts", import.meta.url));
  const run = (...args: string[]): unknown => {
    const ran = spawnSync("bun", [script, ...args], { encoding: "utf8", timeout: 40_000 });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    return JSON.parse(ran.stdout);
  };
  // No `drop` anywhere: Bun's `send` never answered 0 before the core's own
  // refusal, which a drop would have kept from ever coming. The bound closed
  // the connection (initiator `limit`, 1006 and not clean: the peer reads no
  // close frame) before the scenario's `cleanup` closed anything.
  const ended = ["limit:write", "session-ended", "connection-closed:limit:1006:false", "cleanup"];

  // Once Bun told the close of the terminated socket, it holds no WebSocket open.
  it("under Bun, ends a stalled station's connection with limit write before Bun drops a frame", () => {
    expect(run("station")).toStrictEqual({ timeline: ended, pendingWebSockets: 0 });
  }, 45_000);

  it("under Bun, ends a stalled station's connection with limit write before Bun drops a frame, with a bound above Bun's 16 MB default", () => {
    expect(run("station", String(24 * 1024 * 1024))).toStrictEqual({
      timeline: ended,
      pendingWebSockets: 0,
    });
  }, 45_000);

  it("under Bun, ends globalClient's connection with limit write when the stalled CSMS's backlog passes the bound", () => {
    // Bun's client `WebSocket` counts what it holds unsent in `bufferedAmount`:
    // the bound (64 KiB) refuses a text once the kernel buffers are full.
    expect(run("client")).toStrictEqual({
      timeline: ended,
      taken: expect.any(Number),
      refused: "NotTransmittedError: The WebSocket holds too many bytes unsent",
    });
  }, 45_000);
});
