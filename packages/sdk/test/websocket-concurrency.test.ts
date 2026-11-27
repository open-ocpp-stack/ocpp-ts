// Concurrent calls on station connectors and listeners (ADR 0016), over fake
// adapters on virtual time: once each scenario is over, no timer is left.
import { describe, expect, it } from "vite-plus/test";

import { createCsms, createStation } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { close } from "../src/transports/websocket/close.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ServerAdapter, UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type {
  AcceptedSocket,
  ClientSocket,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16 } from "./session-peer.js";

/** An adapter whose handshakes a test settles. */
function fakeClient() {
  const opened: { done: (outcome: ClientOutcome) => void; aborted: boolean }[] = [];
  const client: ClientAdapter = {
    open(_url, _protocols, _limits, done) {
      const entry = { done, aborted: false };
      opened.push(entry);
      return () => void (entry.aborted = true);
    },
  };
  return { client, opened };
}

/** A socket the server opened with 1.6; its peer answers a close. */
function clientSocket(): ClientSocket {
  let peer: SocketListener | undefined;
  return {
    readyState: 1,
    protocol: "ocpp1.6",
    send: () => {},
    close: (code) => queueMicrotask(() => peer?.close(code, true)),
    listen: (listener) => void (peer = listener),
  };
}

function station() {
  const time = createVirtualTime();
  const endpoint = createStation({ offers: [offer16], ...time });
  const { client, opened } = fakeClient();
  const connect = (signal?: AbortSignal) =>
    connectWebSocket(endpoint, {
      url: "ws://h",
      identity: "CP1",
      client,
      ...(signal !== undefined && { signal }),
    });
  return { time, opened, connect };
}

/** An accepted socket whose peer answers a close. */
function acceptedSocket(path: string): AcceptedSocket {
  let peer: SocketListener | undefined;
  return {
    readyState: 1,
    connection: { path, header: () => undefined, peerCertificate: undefined },
    send: () => {},
    close: (code) => queueMicrotask(() => peer?.close(code, true)),
    listen: (listener) => void (peer = listener),
  };
}

interface HeldRequest {
  answer?: "aborted" | { accepted: string | undefined } | { refused: number };
  complete(): void;
}

/** A server adapter whose requests a test makes, their accept held. */
function fakeServer() {
  let upgrade: ((request: UpgradeRequest) => void) | undefined;
  const server: ServerAdapter = {
    listen(next) {
      upgrade = next;
      return () => {};
    },
  };
  const request = (path: string): HeldRequest => {
    let done: ((socket: AcceptedSocket | undefined) => void) | undefined;
    const held: HeldRequest = { complete: () => done?.(acceptedSocket(path)) };
    upgrade?.({
      connection: { path, header: () => undefined, peerCertificate: undefined },
      protocols: ["ocpp1.6"],
      accept(protocol, next) {
        held.answer = { accepted: protocol };
        done = next;
      },
      refuse: (status) => void (held.answer = { refused: status }),
      abort: () => void (held.answer = "aborted"),
    });
    return held;
  };
  return { server, request };
}

function csms() {
  const time = createVirtualTime();
  const endpoint = createCsms({ offers: [offer16], ...time, ids: createSeededIds(1) });
  const told: EndpointEvent[] = [];
  endpointInternals(endpoint, "csms").events.on((event) => told.push(event));
  const fake = fakeServer();
  const listener = listenWebSocket(endpoint, { server: fake.server });
  return { time, told, listener, request: fake.request };
}

describe("a station connector", () => {
  it.each([
    ["network", (done: (outcome: ClientOutcome) => void) => done({ kind: "network" })],
    [
      "http-status",
      (done: (outcome: ClientOutcome) => void) => done({ kind: "http-status", status: 503 }),
    ],
  ] as const)("opens its client once when its attempt fails (%s)", async (_kind, failing) => {
    const { time, opened, connect } = station();
    const connecting = connect();
    const first = opened[0];
    if (first === undefined) throw new Error("Not opened");
    failing(first.done);
    expect((await connecting).ok).toBe(false);
    await time.advance(3_600_000);
    expect(opened).toHaveLength(1);
    expect(time.pending).toBe(0);
  });

  it("opens its client once when its handshake times out", async () => {
    const { time, opened, connect } = station();
    const connecting = connect();
    await time.advance(3_600_000);
    expect(await connecting).toStrictEqual({ ok: false, error: { kind: "timeout" } });
    expect(opened).toHaveLength(1);
    expect(time.pending).toBe(0);
  });

  it("refuses a concurrent connect of its identity, which is free once it is aborted", async () => {
    const { time, opened, connect } = station();
    const controller = new AbortController();
    const first = connect(controller.signal);
    const second = connect();
    expect(await second).toStrictEqual({
      ok: false,
      error: { kind: "invalid-state", state: "connecting" },
    });
    controller.abort();
    expect(await first).toStrictEqual({ ok: false, error: { kind: "aborted" } });
    const third = connect();
    expect(opened).toHaveLength(2);
    opened[1]?.done({ kind: "open", socket: clientSocket() });
    const result = await third;
    if (!result.ok) throw new Error("Not connected");
    await close(result.value);
    expect(time.pending).toBe(0);
  });

  it("gives the same promise to concurrent closes", async () => {
    const { time, opened, connect } = station();
    const connecting = connect();
    opened[0]?.done({ kind: "open", socket: clientSocket() });
    const result = await connecting;
    if (!result.ok) throw new Error("Not connected");
    const closes = [close(result.value), close(result.value)];
    expect(closes[0]).toBe(closes[1]);
    await Promise.all(closes);
    expect(result.value.state).toBe("closed");
    expect(time.pending).toBe(0);
  });
});

describe("closing a listener", () => {
  it("rejects each handshake in progress as aborted, then is closing, then closed", async () => {
    const { time, told, listener, request } = csms();
    const held = [request("/CP1"), request("/CP2")];
    expect(time.pending).toBe(2);
    const closing = close(listener);
    expect(listener.state).toBe("closing");
    expect(held.map(({ answer }) => answer)).toStrictEqual(["aborted", "aborted"]);
    expect(told).toHaveLength(2);
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "aborted" }, identity: "CP1" },
      { type: "handshake-rejected", failure: { kind: "aborted" }, identity: "CP2" },
    ]);
    // Late sockets of the runtime are closed, and tell nothing more.
    for (const each of held) each.complete();
    await closing;
    expect(listener.state).toBe("closed");
    expect(told).toHaveLength(2);
    expect(time.pending).toBe(0);
  });

  it("aborts an upgrade that comes while it closes, and tells it as aborted", async () => {
    const { time, told, listener, request } = csms();
    const closing = close(listener);
    const late = request("/CP1");
    expect(late.answer).toBe("aborted");
    await closing;
    expect(listener.state).toBe("closed");
    // Before its identity is decoded: the event has none.
    expect(told).toMatchObject([{ type: "handshake-rejected", failure: { kind: "aborted" } }]);
    expect(told[0]).not.toHaveProperty("identity");
    expect(time.pending).toBe(0);
  });
});
