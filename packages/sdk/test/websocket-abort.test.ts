// A station connect aborted by its signal (ADR 0016): before the call, during
// the handshake, after it, over a fake client adapter on virtual time, then
// over real sockets on the loopback against a server that never answers.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { createStation } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ClientSocket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { closeAll, later } from "./websocket-loopback.js";
import { offer16 } from "./session-peer.js";

afterEach(closeAll);

interface Opened {
  readonly done: (outcome: ClientOutcome) => void;
  aborted: boolean;
}

/** An adapter whose handshakes a test settles. */
function fakeClient() {
  const opened: Opened[] = [];
  const client: ClientAdapter = {
    open(_url, _protocols, _limits, done) {
      const entry: Opened = { done, aborted: false };
      opened.push(entry);
      return () => void (entry.aborted = true);
    },
  };
  return { client, opened };
}

/** A socket the server opened with 1.6; its peer answers a close. */
function clientSocket() {
  let peer: SocketListener | undefined;
  const closes: number[] = [];
  const socket: ClientSocket = {
    readyState: 1,
    protocol: "ocpp1.6",
    send: () => {},
    close(code) {
      closes.push(code);
      queueMicrotask(() => peer?.close(code, true));
    },
    listen: (listener) => void (peer = listener),
  };
  return { socket, closes };
}

/** A signal that counts the abort listeners it holds. */
function countedSignal() {
  const controller = new AbortController();
  const { signal } = controller;
  let listeners = 0;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  Object.assign(signal, {
    addEventListener(...args: Parameters<typeof add>) {
      listeners += 1;
      add(...args);
    },
    removeEventListener(...args: Parameters<typeof remove>) {
      listeners -= 1;
      remove(...args);
    },
  });
  return { controller, signal, listeners: () => listeners };
}

function setup() {
  const time = createVirtualTime();
  const station = createStation({ offers: [offer16], ...time });
  const told: EndpointEvent[] = [];
  endpointInternals(station, "station").events.on((event) => told.push(event));
  const { client, opened } = fakeClient();
  const connect = (signal?: AbortSignal) =>
    connectWebSocket(station, {
      url: "ws://h",
      identity: "CP1",
      client,
      ...(signal !== undefined && { signal }),
    });
  return { time, told, opened, connect };
}

const aborted = { ok: false, error: { kind: "aborted" } };

describe("a signal aborted before connectWebSocket", () => {
  it("resolves aborted with no I/O, and leaves the identity free", async () => {
    const { time, told, opened, connect } = setup();
    expect(await connect(AbortSignal.abort())).toStrictEqual(aborted);
    expect(opened).toHaveLength(0);
    expect(time.pending).toBe(0);
    expect(told).toStrictEqual([]);
    const next = connect();
    expect(opened).toHaveLength(1);
    opened[0]?.done({ kind: "open", socket: clientSocket().socket });
    const result = await next;
    expect(result.ok).toBe(true);
    if (result.ok) await close(result.value);
    expect(time.pending).toBe(0);
  });
});

describe("a signal aborted during the handshake", () => {
  it("aborts the client and its timer, resolves aborted, and opens no session", async () => {
    const { time, told, opened, connect } = setup();
    const { controller, signal, listeners } = countedSignal();
    const connecting = connect(signal);
    expect(listeners()).toBe(1);
    expect(time.pending).toBe(1);
    controller.abort();
    expect(await connecting).toStrictEqual(aborted);
    expect(opened[0]?.aborted).toBe(true);
    expect(time.pending).toBe(0);
    expect(listeners()).toBe(0);
    expect(told).toStrictEqual([]);
  });

  it("closes a socket the runtime opens anyway afterwards", async () => {
    const { told, opened, connect } = setup();
    const controller = new AbortController();
    const connecting = connect(controller.signal);
    controller.abort();
    expect(await connecting).toStrictEqual(aborted);
    const { socket, closes } = clientSocket();
    opened[0]?.done({ kind: "open", socket });
    expect(closes).toStrictEqual([1000]);
    expect(told).toStrictEqual([]);
  });

  it("frees the identity once resolved", async () => {
    const { opened, connect } = setup();
    const controller = new AbortController();
    const connecting = connect(controller.signal);
    controller.abort();
    await connecting;
    const next = connect();
    expect(opened).toHaveLength(2);
    opened[1]?.done({ kind: "network" });
    expect(await next).toStrictEqual({ ok: false, error: { kind: "network" } });
  });
});

describe("a signal aborted once the handshake settled", () => {
  it("changes nothing of the connection, and holds no listener", async () => {
    const { time, told, opened, connect } = setup();
    const { controller, signal, listeners } = countedSignal();
    const connecting = connect(signal);
    const { socket, closes } = clientSocket();
    opened[0]?.done({ kind: "open", socket });
    const result = await connecting;
    if (!result.ok) throw new Error("Not connected");
    expect(listeners()).toBe(0);
    controller.abort();
    expect(result.value.state).toBe("connected");
    expect(closes).toStrictEqual([]);
    expect(told.map(({ type }) => type)).toStrictEqual(["connection-opened", "session-opened"]);
    await close(result.value);
    expect(time.pending).toBe(0);
  });

  it("holds no listener after a failed handshake", async () => {
    const { opened, connect } = setup();
    const { signal, listeners } = countedSignal();
    const connecting = connect(signal);
    opened[0]?.done({ kind: "http-status", status: 404 });
    await connecting;
    expect(listeners()).toBe(0);
  });

  it("holds no listener after a handshake timeout", async () => {
    const { time, connect } = setup();
    const { signal, listeners } = countedSignal();
    const connecting = connect(signal);
    await time.advance(10_000);
    expect(await connecting).toStrictEqual({ ok: false, error: { kind: "timeout" } });
    expect(listeners()).toBe(0);
  });
});

describe("an abort over the loopback", () => {
  it("closes the socket of a server whose upgrade never answers", async () => {
    const held: Duplex[] = [];
    let serverClosed = false;
    const http = createServer();
    http.on("upgrade", (_request, socket: Duplex) => {
      held.push(socket);
      // Read, never answered. An HTTP server allows half-open sockets: the
      // station closing its side is the end of the stream, or a reset.
      socket.resume();
      socket.on("error", () => {});
      for (const event of ["end", "close"]) socket.on(event, () => (serverClosed = true));
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    later(
      () =>
        new Promise<void>((resolve) => {
          for (const socket of held) socket.destroy();
          http.close(() => resolve());
        }),
    );
    const { port } = http.address() as AddressInfo;
    const station = createStation({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    endpointInternals(station, "station").events.on((event) => told.push(event));
    const controller = new AbortController();
    const connecting = connectWebSocket(station, {
      url: `ws://127.0.0.1:${port}`,
      identity: "CP1",
      client: wsClient(WebSocket),
      signal: controller.signal,
    });
    for (let tries = 0; held.length === 0; tries += 1) {
      if (tries > 200) throw new Error("No upgrade");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    controller.abort();
    expect(await connecting).toStrictEqual(aborted);
    for (let tries = 0; !serverClosed; tries += 1) {
      if (tries > 200) throw new Error("Server socket still open");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(told).toStrictEqual([]);
  });
});
