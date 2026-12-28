// What a station does to open a WebSocket (ADR 0016): the URL and the
// subprotocols it offers, the identity it checks before any I/O, and how each
// outcome of a client adapter becomes a connection or a HandshakeFailure.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { call, createStation, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import type * as Engine from "../src/rpc/engine.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ClientSocket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { encodeStationIdentity } from "../src/transports/websocket/core/identity.js";
import { closeAll, later, loopback, spyClient } from "./websocket-loopback.js";
import { offer12, offer15, offer16, offer201, offer21, untyped } from "./session-peer.js";

afterEach(closeAll);

// No shipped transport throws on opening: the engine of a session does here
// while `failing.error` is set (#253). With `subscribed`, it throws once a real
// engine has subscribed to the transport, and `subscribed` has run.
const failing = vi.hoisted(() => ({
  error: undefined as Error | undefined,
  subscribed: undefined as (() => void) | undefined,
}));
vi.mock("../src/rpc/engine.js", async (importOriginal) => {
  const original = await importOriginal<typeof Engine>();
  return {
    ...original,
    createEngine(options: Parameters<typeof original.createEngine>[0]) {
      if (failing.error === undefined) return original.createEngine(options);
      if (failing.subscribed !== undefined) {
        original.createEngine(options);
        failing.subscribed();
      }
      throw failing.error;
    },
  };
});
afterEach(() => {
  failing.error = undefined;
  failing.subscribed = undefined;
});

interface Opened {
  readonly url: string;
  readonly protocols: readonly string[];
  readonly limits: Parameters<ClientAdapter["open"]>[2];
  readonly done: (outcome: ClientOutcome) => void;
  aborted: boolean;
}

/** An adapter whose handshakes a test settles. */
function fakeClient() {
  const opened: Opened[] = [];
  const client: ClientAdapter = {
    open(url, protocols, limits, done) {
      const entry: Opened = { url, protocols, limits, done, aborted: false };
      opened.push(entry);
      return () => void (entry.aborted = true);
    },
  };
  return { client, opened };
}

/** A socket the server opened, selecting `protocol`; its peer answers a close. */
function clientSocket(protocol: string) {
  let peer: SocketListener | undefined;
  const closes: number[] = [];
  const socket: ClientSocket = {
    readyState: 1,
    protocol,
    send: () => {},
    close(code) {
      closes.push(code);
      queueMicrotask(() => peer?.close(code, true));
    },
    listen: (listener) => void (peer = listener),
  };
  return { socket, closes };
}

const station = (offers = [offer16] as Parameters<typeof createStation>[0]["offers"]) =>
  createStation({ offers });

describe("connectWebSocket", () => {
  it("offers every version of the station in its order, at the URL of the identity", () => {
    const { client, opened } = fakeClient();
    void connectWebSocket(station([offer21, offer16, offer201]), {
      url: "wss://csms.example/ocpp?token=t",
      identity: "CP 1",
      client,
    });
    expect(opened).toHaveLength(0);
    void connectWebSocket(station([offer21, offer16]), {
      url: "wss://csms.example/ocpp/?token=t",
      identity: "CP1",
      client,
      limits: { maxFrameBytes: 512 },
    });
    expect(opened[0]).toMatchObject({
      url: "wss://csms.example/ocpp/CP1?token=t",
      protocols: ["ocpp2.1", "ocpp1.6"],
      limits: { maxFrameBytes: 512, maxBufferedBytes: 4 * 1024 * 1024 },
    });
    void connectWebSocket(station(), { url: "ws://csms.example", identity: "CP 1", client });
    expect(opened[1]).toMatchObject({
      url: "ws://csms.example/CP%201",
      limits: { maxFrameBytes: 1_048_576, maxBufferedBytes: 4 * 1024 * 1024 },
    });
  });

  it("refuses an identity invalid for any version offered, before any I/O", async () => {
    const { client, opened } = fakeClient();
    // Valid in 1.6, not in 2.0.1: the server may select either.
    const colon = await connectWebSocket(station([offer16, offer201]), {
      url: "ws://csms.example",
      identity: "CP:1",
      client,
    });
    expect(colon).toStrictEqual({ ok: false, error: { kind: "identity", reason: "malformed" } });
    const empty = await connectWebSocket(station(), { url: "ws://h", identity: "", client });
    expect(empty).toStrictEqual({ ok: false, error: { kind: "identity", reason: "missing" } });
    expect(opened).toHaveLength(0);
  });

  it.each([
    ["CP1", "CP1"],
    ["RDAM 123", "RDAM%20123"],
    ["a/b?c#d%41", "a%2Fb%3Fc%23d%2541"],
    ["é*+@|=_-.", "%C3%A9*%2B%40%7C%3D_-."],
    ["*+@|=_-.", "*%2B%40%7C%3D_-."],
    ["CP:1", "CP%3A1"],
    ["a".repeat(48), "a".repeat(48)],
    ["a".repeat(49), "a".repeat(49)],
    ["", ""],
    [".", ""],
    ["..", ""],
    ["CP\uD800", ""],
  ])("gives %o the verdict of encodeStationIdentity, on every offer", async (identity, segment) => {
    const lists = [
      [offer12],
      [offer15],
      [offer16],
      [offer201],
      [offer21],
      [offer16, offer201],
      [offer21, offer16],
    ];
    for (const offers of lists) {
      const { client, opened } = fakeClient();
      const versions = offers.map(({ version }) => version);
      const checked = encodeStationIdentity(identity, versions);
      const stopping = new AbortController();
      const connecting = connectWebSocket(station(offers as never), {
        url: "ws://h/ocpp",
        identity,
        client,
        signal: stopping.signal,
      });
      if (checked.ok) {
        expect(checked.value).toBe(segment);
        expect(opened.map(({ url }) => url)).toEqual([`ws://h/ocpp/${segment}`]);
        stopping.abort();
        await connecting;
      } else {
        expect(await connecting).toStrictEqual(checked);
        expect(opened).toEqual([]);
      }
    }
  });

  it("never checks an identity against no version: a station always has an offer", () => {
    expect(() => createStation({ offers: [] as never })).toThrow(TypeError);
    // A compatibility profile changes the offers of a connection, and removes none.
    const { client, opened } = fakeClient();
    const connecting = () =>
      connectWebSocket(station([offer16]), {
        url: "ws://h",
        identity: "CP1",
        client,
        compatibility: [] as never,
      });
    expect(connecting).toThrow(TypeError);
    expect(opened).toEqual([]);
  });

  it("throws on a URL that is not a WebSocket one, without the URL", () => {
    const { client } = fakeClient();
    for (const url of ["http://user:secret@h/x", "not a url secret"]) {
      expect(() => connectWebSocket(station(), { url, identity: "CP1", client })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining("secret") }),
      );
    }
  });

  it.each<Record<string, unknown>>([
    { maxFrameBytes: 0 },
    { maxFrameBytes: Number.NaN },
    { maxFrameBytes: Number.POSITIVE_INFINITY },
    { maxFrameBytes: 2 ** 31 },
    { pingIntervalMs: -1 },
    { pingIntervalMs: Number.NaN },
    { pongTimeoutMs: Number.POSITIVE_INFINITY },
    { handshakeTimeoutMs: 0 },
    { handshakeTimeoutMs: Number.NaN },
    { handshakeTimeoutMs: Number.POSITIVE_INFINITY },
    ...[0, -1, Number.NaN, Number.POSITIVE_INFINITY, "5000"].map((writeTimeoutMs) => ({
      writeTimeoutMs,
    })),
  ])("throws a TypeError on %o, before any I/O", (limits) => {
    const { client, opened } = fakeClient();
    const options = { url: "ws://h", identity: "CP1", client, limits: limits as never };
    expect(() => connectWebSocket(station(), options)).toThrow(TypeError);
    expect(() => connectWebSocket(station(), { ...options, limits: 5 as never })).toThrow(
      TypeError,
    );
    expect(opened).toHaveLength(0);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, "4096"])(
    "refuses a maxBufferedBytes of %o, not an integer from 1, before any I/O",
    (maxBufferedBytes) => {
      const { client, opened } = fakeClient();
      const limits = { maxBufferedBytes } as never;
      expect(() =>
        connectWebSocket(station(), { url: "ws://h", identity: "CP1", client, limits }),
      ).toThrow(new TypeError("maxBufferedBytes must be an integer from 1 to 2^31 - 1"));
      expect(opened).toHaveLength(0);
    },
  );

  it.each([offer12, offer15])("offers the ocpp$version token of J16 §3.1.2 (#90)", (offer) => {
    const { client, opened } = fakeClient();
    void connectWebSocket(station([offer, offer16]), { url: "ws://h", identity: "CP1", client });
    expect(opened[0]).toMatchObject({ protocols: [`ocpp${offer.version}`, "ocpp1.6"] });
  });

  it.each<readonly [ClientOutcome, unknown]>([
    [
      { kind: "http-status", status: 401 },
      { kind: "http-status", status: 401 },
    ],
    [{ kind: "network" }, { kind: "network" }],
    [
      { kind: "network", reason: "refused" },
      { kind: "network", reason: "refused" },
    ],
    // What an adapter says beyond its contract is not kept.
    [{ kind: "network", reason: "connect ECONNREFUSED 10.0.0.1" as never }, { kind: "network" }],
    [{ kind: "upgraded", selected: undefined }, { kind: "subprotocol-absent" }],
    [
      { kind: "upgraded", selected: "ocpp2.1" },
      { kind: "subprotocol-mismatch", offered: ["ocpp1.6"], selected: "ocpp2.1" },
    ],
  ])("gives %o as a failure", async (outcome, failure) => {
    const { client, opened } = fakeClient();
    const connecting = connectWebSocket(station(), { url: "ws://h", identity: "CP1", client });
    opened[0]?.done(outcome);
    expect(await connecting).toStrictEqual({ ok: false, error: failure });
  });

  it("closes a socket whose subprotocol was not offered, and opens no session", async () => {
    const told: EndpointEvent[] = [];
    const endpoint = station();
    onEvent(endpoint, "session-opened", (event) => told.push(event));
    const { client, opened } = fakeClient();
    const connecting = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    const { socket, closes } = clientSocket("");
    opened[0]?.done({ kind: "open", socket });
    expect(await connecting).toStrictEqual({ ok: false, error: { kind: "subprotocol-absent" } });
    expect(closes).toStrictEqual([1002]);
    expect(told).toStrictEqual([]);
  });

  it("aborts a handshake beyond handshakeTimeoutMs", async () => {
    const time = createVirtualTime();
    const endpoint = createStation({ offers: [offer16], ...time });
    const { client, opened } = fakeClient();
    const outcomes: unknown[] = [];
    void connectWebSocket(endpoint, {
      url: "ws://h",
      identity: "CP1",
      client,
      limits: { handshakeTimeoutMs: 500 },
    }).then((outcome) => outcomes.push(outcome));
    await time.advance(499);
    expect(opened[0]?.aborted).toBe(false);
    await time.advance(1);
    expect(outcomes).toStrictEqual([{ ok: false, error: { kind: "timeout" } }]);
    expect(opened[0]?.aborted).toBe(true);
  });

  it("fails as network when the client throws on open, and cancels its timeout", async () => {
    const time = createVirtualTime();
    const endpoint = createStation({ offers: [offer16], ...time });
    const client: ClientAdapter = {
      open() {
        throw new Error("No socket");
      },
    };
    const outcome = await connectWebSocket(endpoint, {
      url: "ws://h",
      identity: "CP1",
      client,
      limits: { handshakeTimeoutMs: 500 },
    });
    expect(outcome).toStrictEqual({ ok: false, error: { kind: "network" } });
    expect(time.pending).toBe(0);
    await expect(time.advance(500)).resolves.toBeUndefined();
  });

  it("opens a session in its connection, which close ends once with 1000", async () => {
    const endpoint = station([offer21, offer16]);
    const told: string[] = [];
    for (const type of ["connection-opened", "session-opened", "connection-closed"] as const) {
      onEvent(endpoint, type, () => void told.push(type));
    }
    const { client, opened } = fakeClient();
    const connecting = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    const { socket, closes } = clientSocket("ocpp1.6");
    opened[0]?.done({ kind: "open", socket });
    const result = await connecting;
    if (!result.ok) throw new Error("Not connected");
    const connection = result.value;
    expect(connection.session.version).toBe("1.6");
    expect(typeof connection.connectionId).toBe("string");
    expect(told).toStrictEqual(["connection-opened", "session-opened"]);
    const closing = close(connection);
    expect(close(connection)).toBe(closing);
    await closing;
    expect(closes).toStrictEqual([1000]);
    expect(told.at(-1)).toBe("connection-closed");
  });

  it("ends a session that fails to open, closes its connection with 1011, and rejects with its error (#253)", async () => {
    // Always the same id: one still live would be refused.
    const endpoint = createStation({ offers: [offer16], ids: { next: () => "c1" } });
    const told: EndpointEvent[] = [];
    endpointInternals(endpoint, "station").events.on((event) => told.push(event));
    const { client, opened } = fakeClient();
    const error = new Error("Faulty");
    failing.error = error;
    const connecting = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    const { socket, closes } = clientSocket("ocpp1.6");
    opened[0]?.done({ kind: "open", socket });
    // The same error, not a copy or a wrapper.
    await expect(connecting).rejects.toBe(error);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(closes).toStrictEqual([1011]);
    expect(told.map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[2]).toMatchObject({ initiator: "local" });
    expect(told[3]).toMatchObject({ code: 1011, clean: true, initiator: "local" });
    for (const event of told) expect(event).toMatchObject({ connectionId: "c1", identity: "CP1" });

    failing.error = undefined;
    const next = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    opened[1]?.done({ kind: "open", socket: clientSocket("ocpp1.6").socket });
    const result = await next;
    if (!result.ok) throw new Error("Not connected");
    expect(result.value.connectionId).toBe("c1");
    await close(result.value);
  });

  /** A socket of a custom adapter whose `close` throws `thrown`. */
  function throwingClose(thrown: Error): ClientSocket {
    return {
      ...clientSocket("ocpp1.6").socket,
      close() {
        throw thrown;
      },
    };
  }

  it("rejects with the error of a session that fails to open, not that of its close", async () => {
    const { client, opened } = fakeClient();
    const error = new Error("Faulty");
    failing.error = error;
    const connecting = connectWebSocket(station(), { url: "ws://h", identity: "CP1", client });
    opened[0]?.done({ kind: "open", socket: throwingClose(new Error("Close failed")) });

    await expect(connecting).rejects.toBe(error);
  });

  it("rejects with the error of the ids port, not that of the close", async () => {
    const error = new Error("No id");
    const endpoint = createStation({
      offers: [offer16],
      ids: {
        next() {
          throw error;
        },
      },
    });
    const { client, opened } = fakeClient();
    const connecting = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    opened[0]?.done({ kind: "open", socket: throwingClose(new Error("Close failed")) });

    await expect(connecting).rejects.toBe(error);
  });

  it("hands no kept frame to the engine of a session that failed once subscribed, and leaves no timer", async () => {
    const time = createVirtualTime();
    const reached: string[] = [];
    const endpoint = createStation({
      offers: [offer16],
      clock: time.clock,
      scheduler: time.scheduler,
      middleware: [(context, next) => (reached.push(context.action), next())],
    });
    const { client, opened } = fakeClient();
    const base = clientSocket("ocpp1.6");
    let peer: SocketListener | undefined;
    const sent: string[] = [];
    const socket: ClientSocket = {
      ...base.socket,
      send: (text) => void sent.push(text),
      listen(listener) {
        peer = listener;
        base.socket.listen(listener);
      },
    };
    const error = new Error("Faulty");
    failing.error = error;
    // Kept by the bridge, the engine subscribed: delivered from a later microtask.
    failing.subscribed = () => peer?.text('[2,"m1","Reset",{"type":"Soft"}]');
    const connecting = connectWebSocket(endpoint, { url: "ws://h", identity: "CP1", client });
    opened[0]?.done({ kind: "open", socket });

    await expect(connecting).rejects.toBe(error);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reached).toStrictEqual([]);
    expect(sent).toStrictEqual([]);
    expect(base.closes).toStrictEqual([1011]);
    expect(time.pending).toBe(0);
  });

  /**
   * A station whose ids are `c1`, `m1`, `c2`, `m1`, `m2`: connects as `CP1` then
   * `second`, sends a DataTransfer on each connection, and gives the ids of the
   * CALLs.
   */
  async function callIds(
    offers: Parameters<typeof createStation>[0]["offers"],
    protocol: string,
    second: string,
  ) {
    const queue = ["c1", "m1", "c2", "m1", "m2"];
    const endpoint = createStation({ offers, ids: { next: () => queue.shift() ?? "spare" } });
    const { client, opened } = fakeClient();
    const ids: string[] = [];
    for (const identity of ["CP1", second]) {
      const connecting = connectWebSocket(endpoint, { url: "ws://h", identity, client });
      const socket: ClientSocket = {
        ...clientSocket(protocol).socket,
        send: (text) => void ids.push(JSON.parse(text)[1]),
      };
      opened.at(-1)?.done({ kind: "open", socket });
      const result = await connecting;
      if (!result.ok) throw new Error("Not connected");
      void untyped(call, result.value.session, "DataTransfer", { vendorId: "v" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      await close(result.value);
    }
    return ids;
  }

  // Unlike the listener, which keys them as `identityCase` says
  // (websocket-listen.test.ts), and as the station of connectMemory.
  it.each([
    ["ocpp1.6", [offer16]],
    ["ocpp2.0.1", [offer201]],
  ] as const)(
    "keys its message-id history by the identity as given, on %s",
    async (protocol, offers) => {
      // cp1 may use m1 again: its history is not that of CP1.
      expect(await callIds(offers, protocol, "cp1")).toStrictEqual(["m1", "m1"]);
      expect(await callIds(offers, protocol, "CP1")).toStrictEqual(["m1", "m2"]);
    },
  );
});

describe("the ws client adapter", () => {
  /** The options each `ws` WebSocket was built with. */
  const built: Record<string, unknown>[] = [];
  class Recording extends WebSocket {
    constructor(url: string, protocols: string[], options: Record<string, unknown>) {
      super(url, protocols, options);
      built.push(options);
    }
  }

  it("offers no permessage-deflate, and gives ws maxPayload from maxFrameBytes", async () => {
    const { http, url } = await loopback();
    const extensions: (string | undefined)[] = [];
    http.on("upgrade", (request, socket) => {
      extensions.push(request.headers["sec-websocket-extensions"]);
      socket.destroy();
    });
    const client = wsClient(Recording);
    await connectWebSocket(station(), { url, identity: "CP1", client });
    await connectWebSocket(station(), {
      url,
      identity: "CP1",
      client,
      limits: { maxFrameBytes: 64 },
    });
    expect(built.splice(0)).toMatchObject([
      { perMessageDeflate: false, maxPayload: 1_048_576 },
      { perMessageDeflate: false, maxPayload: 64 },
    ]);
    expect(extensions).toStrictEqual([undefined, undefined]);
  });

  it("reports none for wsClient, which never offers it", async () => {
    const { http, url } = await loopback();
    // A server that would negotiate permessage-deflate if offered it.
    const server = new WebSocketServer({
      server: http,
      perMessageDeflate: true,
      handleProtocols: () => "ocpp1.6",
    });
    later(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const endpoint = createStation({ offers: [offer16] });
    const opened: EndpointEvent[] = [];
    onEvent(endpoint, "connection-opened", (event) => void opened.push(event));
    const result = await connectWebSocket(endpoint, {
      url,
      identity: "CP1",
      client: wsClient(WebSocket),
    });
    if (!result.ok) throw new Error("Not connected");
    later(() => close(result.value));
    expect(opened).toMatchObject([{ type: "connection-opened", compression: "none" }]);
  });

  it("gives the HTTP status of a refused upgrade, and nothing of the URL", async () => {
    const { http, url } = await loopback();
    http.on("upgrade", (_request, socket) => {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    });
    // Userinfo is refused before any I/O: see websocket-security.test.ts.
    const secret = `${url}/ocpp?token=secret`;
    const refused = await connectWebSocket(station(), {
      url: secret,
      identity: "CP1",
      client: wsClient(WebSocket),
    });
    expect(refused).toStrictEqual({ ok: false, error: { kind: "http-status", status: 403 } });
    const viaGlobal = await connectWebSocket(station(), {
      url: secret,
      identity: "CP1",
      client: globalClient(),
    });
    // The WHATWG WebSocket tells no HTTP status.
    expect(viaGlobal).toStrictEqual({ ok: false, error: { kind: "network" } });
    for (const failure of [refused, viaGlobal]) {
      expect(JSON.stringify(failure)).not.toMatch(/token|secret|ocpp/);
    }
  });

  it("refuses a frame beyond maxFrameBytes with 1009, before the session reads it", async () => {
    const { http, url } = await loopback();
    const server = new WebSocketServer({
      server: http,
      perMessageDeflate: false,
      handleProtocols: () => "ocpp1.6",
    });
    later(() => new Promise<void>((resolve) => server.close(() => resolve())));
    // A Reset of 300 bytes, beyond the 256 the station takes, once its handler is set.
    const reset = `[2,"m1","Reset",{"type":"Soft"}${" ".repeat(270)}]`;
    server.on("connection", (ws) => setTimeout(() => ws.send(reset), 20));
    const endpoint = createStation({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    for (const type of ["limit", "session-ended", "connection-closed"] as const) {
      onEvent(endpoint, type, (event) => void told.push(event));
    }
    const handled: string[] = [];
    // The bridge would refuse the frame too once read: only `seen` tells that ws refused it.
    const seen: string[] = [];
    const result = await connectWebSocket(endpoint, {
      url,
      identity: "CP1",
      client: spyClient(wsClient(WebSocket), seen),
      limits: { maxFrameBytes: 256 },
    });
    if (!result.ok) throw new Error("Not connected");
    later(() => close(result.value));
    onCall(result.value.session, "Reset", () => {
      handled.push("Reset");
      return { status: "Accepted" };
    });
    for (let tries = 0; told.length < 3 && tries < 200; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(told.map(({ type }) => type)).toStrictEqual([
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(told[0]).toMatchObject({ bound: "frame-bytes" });
    expect(told[2]).toMatchObject({ code: 1009, initiator: "limit" });
    expect(handled).toStrictEqual([]);
    expect(seen).toStrictEqual(["oversized"]);
  });
});
