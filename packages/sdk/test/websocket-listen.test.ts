// What a CSMS does with the requests to upgrade that a server adapter gives it
// (ADR 0016): subprotocol, identity, limits, duplicates and its own close,
// over a fake adapter on virtual time.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { call, createCsms, onCall } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import type * as Engine from "../src/rpc/engine.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { close } from "../src/transports/websocket/close.js";
import type { ServerAdapter, UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type * as Socket from "../src/transports/websocket/core/socket.js";
import type { AcceptedSocket, SocketListener } from "../src/transports/websocket/core/socket.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type {
  ListenWebSocketOptions,
  WebSocketListener,
} from "../src/transports/websocket/listen.js";
import { offer12, offer15, offer16, offer201, offer21, untyped } from "./session-peer.js";

// The events every relay keeps while nothing listens to it, across this file:
// what a socket that never gets a listener would hold on to.
const relays = vi.hoisted(() => ({ kept: 0 }));
vi.mock("../src/transports/websocket/core/socket.js", async (importOriginal) => {
  const original = await importOriginal<typeof Socket>();
  return {
    ...original,
    relay() {
      const made = original.relay();
      let held = 0;
      return {
        ...made,
        tell(event: Parameters<typeof made.tell>[0]) {
          if (!made.listening()) {
            held += 1;
            relays.kept += 1;
          }
          made.tell(event);
        },
        listen(next: SocketListener) {
          relays.kept -= held;
          held = 0;
          made.listen(next);
        },
      };
    },
  };
});

// No shipped transport throws on opening: the engine of a session does here
// while `failing.error` is set (#253), once it has subscribed when `subscribed`.
const failing = vi.hoisted(() => ({ error: undefined as Error | undefined, subscribed: false }));
vi.mock("../src/rpc/engine.js", async (importOriginal) => {
  const original = await importOriginal<typeof Engine>();
  return {
    ...original,
    createEngine(options: Parameters<typeof original.createEngine>[0]) {
      if (failing.error === undefined) return original.createEngine(options);
      if (failing.subscribed)
        options.channel.subscribe({ message: () => {}, closed: () => {}, lost: () => {} });
      throw failing.error;
    },
  };
});
afterEach(() => {
  failing.error = undefined;
  failing.subscribed = false;
});

interface FakeSocket extends AcceptedSocket {
  readonly peer: SocketListener;
  readonly closes: number[];
  /** What the core sent it, in order. */
  readonly sent: string[];
  readonly terminated: boolean;
}

/**
 * A socket whose peer answers a close at once, unless `silent`; `inListen`
 * tells its first listener what it says synchronously, within `listen`.
 */
function socket(
  path: string,
  silent = false,
  inListen?: (peer: SocketListener) => void,
): FakeSocket {
  let peer: SocketListener | undefined;
  const closes: number[] = [];
  const sent: string[] = [];
  let terminated = false;
  return {
    readyState: 1,
    closes,
    sent,
    get terminated() {
      return terminated;
    },
    terminate() {
      terminated = true;
      queueMicrotask(() => peer?.close(1006, false));
    },
    connection: { path, header: () => undefined },
    get peer() {
      if (peer === undefined) throw new Error("Nothing listens");
      return peer;
    },
    send: (text) => void sent.push(text),
    close(code) {
      closes.push(code);
      if (!silent) queueMicrotask(() => peer?.close(code, true));
    },
    listen(listener) {
      const first = peer === undefined;
      peer = listener;
      if (first) inListen?.(listener);
    },
  };
}

interface FakeRequest extends UpgradeRequest {
  /** What the core answered. */
  answer?: { accepted: string | undefined } | { refused: number } | "aborted";
  /** Gives the socket of an accepted request, when held. */
  complete(): FakeSocket;
}

/**
 * An adapter whose requests a test makes; `hold` keeps their accept pending,
 * the sockets of an `unterminable` one have no `terminate`, and the writes of
 * a `stuck` one never complete.
 */
function adapter(
  options: { hold?: boolean; silent?: boolean; unterminable?: boolean; stuck?: boolean } = {},
) {
  let upgrade: ((request: UpgradeRequest) => void) | undefined;
  let stopped = false;
  const server: ServerAdapter = {
    listen(next) {
      upgrade = next;
      return () => {
        stopped = true;
      };
    },
  };
  const request = (
    path: string,
    protocols: readonly string[],
    inListen?: (peer: SocketListener) => void,
  ): FakeRequest => {
    const made = socket(path, options.silent, inListen);
    if (options.unterminable) delete (made as { terminate?: unknown }).terminate;
    if (options.stuck) made.sendWithCompletion = (text) => void made.sent.push(text);
    let done: ((socket: AcceptedSocket | undefined) => void) | undefined;
    const fake: FakeRequest = {
      connection: made.connection,
      protocols,
      accept(protocol, next) {
        fake.answer = { accepted: protocol };
        done = next;
        if (!options.hold) next(made);
      },
      refuse: (status) => void (fake.answer = { refused: status }),
      abort: () => void (fake.answer = "aborted"),
      complete() {
        if (options.hold) done?.(made);
        return made;
      },
    };
    if (upgrade === undefined) throw new Error("Not listening");
    upgrade(fake);
    return fake;
  };
  return { server, request, stopped: () => stopped };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(offers: Parameters<typeof createCsms>[0]["offers"] = [offer16]) {
  const time = createVirtualTime();
  const csms = createCsms({
    offers,
    clock: time.clock,
    scheduler: time.scheduler,
    ids: createSeededIds(1),
  });
  const told: EndpointEvent[] = [];
  // Every type at once: `onEvent` takes one.
  endpointInternals(csms, "csms").events.on((event) => told.push(event));
  const types = () => told.map(({ type }) => type);
  return { time, csms, told, types };
}

const listeners: WebSocketListener[] = [];
afterEach(async () => {
  await Promise.all(listeners.splice(0).map((listener) => close(listener)));
});
function listen(...args: Parameters<typeof listenWebSocket>): WebSocketListener {
  const listener = listenWebSocket(...args);
  listeners.push(listener);
  return listener;
}

describe("a request to upgrade", () => {
  it("opens a session on the subprotocol chosen, inside its connection", async () => {
    const { csms, told, types } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server });
    const request = fake.request("/ocpp/CP%201", ["ocpp2.1", "ocpp1.6"]);
    expect(request.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(types()).toStrictEqual(["connection-opened", "session-opened"]);
    expect(told[0]).toMatchObject({ identity: "CP 1" });
    request.complete().peer.close(1000, true);
    await settle();
    expect(types().slice(-2)).toStrictEqual(["session-ended", "connection-closed"]);
    expect(told.at(-2)).toMatchObject({ initiator: "peer" });
    expect(told.at(-1)).toMatchObject({ code: 1000, clean: true, initiator: "peer" });
  });

  it("completes the handshake with no subprotocol and closes at once, when none is acceptable", () => {
    const { csms, told, types } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server });
    const absent = fake.request("/CP1", []);
    const mismatch = fake.request("/CP1", ["ocpp2.1", "chat"]);
    for (const request of [absent, mismatch]) {
      expect(request.answer).toStrictEqual({ accepted: undefined });
      expect(request.complete().closes).toStrictEqual([1002]);
    }
    expect(types()).toStrictEqual(["handshake-rejected", "handshake-rejected"]);
    expect(told[0]).toMatchObject({ failure: { kind: "subprotocol-absent" } });
    expect(told[1]).toMatchObject({
      failure: { kind: "subprotocol-mismatch", offered: ["ocpp2.1", "chat"] },
    });
    expect(told[1]).not.toHaveProperty("identity");
  });

  it("opens nothing on the frames of a socket accepted with no subprotocol", async () => {
    const { csms, types } = setup();
    const fake = adapter({ silent: true });
    listen(csms, { server: fake.server });
    const made = fake.request("/CP1", []).complete();
    made.peer.text('[2,"m1","Heartbeat",{}]');
    made.peer.binary();
    made.peer.oversized();
    made.peer.pong();
    made.peer.error();
    await settle();
    expect(made.closes).toStrictEqual([1002]);
    expect(types()).toStrictEqual(["handshake-rejected"]);
  });

  it("writes through a socket that tells no completion of a write", async () => {
    const { csms } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server });
    const made = fake.request("/CP1", ["ocpp1.6"]).complete();
    const sent: string[] = [];
    made.send = (text) => void sent.push(text);
    made.peer.text('[2,"m1","Heartbeat",{}]');
    await settle();
    expect(sent.map((text) => JSON.parse(text).slice(0, 2))).toStrictEqual([[4, "m1"]]);
  });

  it("refuses an identity invalid for the version with 404, before any upgrade", () => {
    const { csms, told } = setup([offer201]);
    const fake = adapter();
    listen(csms, { server: fake.server });
    expect(fake.request("/ocpp/a%3Ab", ["ocpp2.0.1"]).answer).toStrictEqual({ refused: 404 });
    expect(fake.request("/ocpp/", ["ocpp2.0.1"]).answer).toStrictEqual({ refused: 404 });
    expect(told).toHaveLength(2);
    expect(told[0]).toStrictEqual({
      type: "handshake-rejected",
      failure: { kind: "identity", reason: "malformed" },
      sequence: 1,
      endpointSequence: 1,
      at: expect.any(String),
    });
    expect(told[1]).toMatchObject({ failure: { kind: "identity", reason: "missing" } });
  });

  it("refuses a 1.6 identity beyond maxIdentityLength with 404, without the identity", () => {
    const { csms, told } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server, limits: { maxIdentityLength: 8 } });
    const long = "CP".repeat(5);
    expect(fake.request(`/ocpp/${long}`, ["ocpp1.6"]).answer).toStrictEqual({ refused: 404 });
    expect(told).toStrictEqual([
      {
        type: "handshake-rejected",
        failure: { kind: "identity", reason: "too-long" },
        sequence: 1,
        endpointSequence: 1,
        at: expect.any(String),
      },
    ]);
    expect(JSON.stringify(told)).not.toContain(long);
    expect(fake.request("/ocpp/CP345678", ["ocpp1.6"]).answer).toStrictEqual({
      accepted: "ocpp1.6",
    });
  });

  it("takes a 1.6 identity of any length by default, or under an Infinity maximum", () => {
    const long = "a".repeat(4096);
    for (const limits of [undefined, { maxIdentityLength: Number.POSITIVE_INFINITY }]) {
      const { csms } = setup();
      const fake = adapter();
      listen(csms, { server: fake.server, ...(limits !== undefined && { limits }) });
      expect(fake.request(`/ocpp/${long}`, ["ocpp1.6"]).answer).toStrictEqual({
        accepted: "ocpp1.6",
      });
    }
  });

  it("keeps the 48 characters of a 2.x identity, whatever maxIdentityLength", () => {
    for (const maxIdentityLength of [8, 100]) {
      const { csms, told } = setup([offer16, offer201]);
      const fake = adapter();
      listen(csms, { server: fake.server, limits: { maxIdentityLength } });
      const at = fake.request(`/ocpp/${"a".repeat(48)}`, ["ocpp2.0.1"]);
      expect(at.answer).toStrictEqual({ accepted: "ocpp2.0.1" });
      const beyond = fake.request(`/ocpp/${"b".repeat(49)}`, ["ocpp2.0.1"]);
      expect(beyond.answer).toStrictEqual({ refused: 404 });
      expect(told.filter(({ type }) => type === "handshake-rejected")).toMatchObject([
        { failure: { kind: "identity", reason: "too-long" } },
      ]);
    }
  });
});

describe("a session that fails to open", () => {
  it("closes with 1011 when the ids port throws, and releases its identity and slot", async () => {
    const time = createVirtualTime();
    const seeded = createSeededIds(1);
    let broken = true;
    const csms = createCsms({
      offers: [offer16],
      clock: time.clock,
      scheduler: time.scheduler,
      ids: {
        next() {
          if (broken) throw new Error("No id");
          return seeded.next();
        },
      },
    });
    const told: EndpointEvent[] = [];
    endpointInternals(csms, "csms").events.on((event) => told.push(event));
    const fake = adapter();
    listen(csms, {
      server: fake.server,
      duplicates: "refuse",
      limits: { maxPendingHandshakes: 1 },
    });
    let request: FakeRequest | undefined;
    expect(() => (request = fake.request("/CP1", ["ocpp1.6"]))).not.toThrow();
    expect(request?.complete().closes).toStrictEqual([1011]);
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "aborted" }, identity: "CP1" },
    ]);
    await settle();
    broken = false;
    expect(fake.request("/CP1", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(told.slice(1).map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "session-opened",
    ]);
  });

  it.each([false, true])(
    "ends it, then closes its connection with 1011, and releases its id, identity and slot (#253), subscribed: %s",
    async (subscribed) => {
      const time = createVirtualTime();
      // Always the same id: one still live would be refused.
      const csms = createCsms({
        offers: [offer16],
        clock: time.clock,
        scheduler: time.scheduler,
        ids: { next: () => "c1" },
      });
      const told: EndpointEvent[] = [];
      endpointInternals(csms, "csms").events.on((event) => told.push(event));
      const fake = adapter();
      const given: string[] = [];
      const listener = listen(csms, {
        server: fake.server,
        duplicates: "refuse",
        // `settle` frees the pending slot before the session opens; the live
        // one is freed only by the end of the connection.
        limits: { maxPendingHandshakes: 1, maxConnections: 1 },
        onConnection: ({ connectionId }) => void given.push(connectionId),
      });
      failing.error = new Error("Faulty");
      failing.subscribed = subscribed;
      let request: FakeRequest | undefined;
      // Nothing reaches the runtime's upgrade listener, as when the ids fail.
      expect(() => (request = fake.request("/CP1", ["ocpp1.6"]))).not.toThrow();
      expect(request?.answer).toStrictEqual({ accepted: "ocpp1.6" });
      const socket = request?.complete();
      await settle();

      expect(socket?.closes).toStrictEqual([1011]);
      expect(told.map(({ type }) => type)).toStrictEqual([
        "connection-opened",
        "session-opened",
        "session-ended",
        "connection-closed",
      ]);
      expect(told[2]).toMatchObject({ initiator: "local" });
      expect(told[3]).toMatchObject({ code: 1011, clean: true, initiator: "local" });
      for (const event of told)
        expect(event).toMatchObject({ connectionId: "c1", identity: "CP1" });
      expect(given).toStrictEqual([]);

      failing.error = undefined;
      told.length = 0;
      const next = fake.request("/CP1", ["ocpp1.6"]);
      expect(next.answer).toStrictEqual({ accepted: "ocpp1.6" });
      expect(told.map(({ type }) => type)).toStrictEqual(["connection-opened", "session-opened"]);
      expect(given).toStrictEqual(["c1"]);
      next.complete().peer.close(1000, true);
      await settle();
      // Nothing live is left for the listener to close.
      await close(listener);
      expect(socket?.closes).toStrictEqual([1011]);
      expect(time.pending).toBe(0);
    },
  );

  it("keeps the close a connection-opened listener started, not 1011 (#253)", async () => {
    const { told, csms } = setup();
    const fake = adapter();
    const listener = listen(csms, { server: fake.server });
    // The close of the listener closes its live connection with 1001, before the bridge exists.
    endpointInternals(csms, "csms").events.on(({ type }) => {
      if (type === "connection-opened") void close(listener);
    });
    failing.error = new Error("Faulty");
    const socket = fake.request("/CP1", ["ocpp1.6"]).complete();
    await settle();

    expect(socket.closes).toStrictEqual([1001]);
    const ended = told.filter(({ type }) => type === "session-ended");
    expect(ended).toMatchObject([{ initiator: "local" }]);
    const closed = told.filter(({ type }) => type === "connection-closed");
    expect(closed).toMatchObject([{ code: 1001, initiator: "local" }]);
  });

  // #226: its session never registered, so a drain has nothing to wait for.
  it("lets a drain of the listener close while its connection ends", async () => {
    const { time, told, csms } = setup();
    const fake = adapter();
    const listener = listen(csms, { server: fake.server });
    failing.error = new Error("Faulty");
    const socket = fake.request("/CP1", ["ocpp1.6"]).complete();

    // At once: the connection is still live, closing with 1011.
    await expect(close(listener, { drain: 5000 })).resolves.toBeUndefined();
    expect(socket.closes).toStrictEqual([1011]);
    expect(told.at(-1)).toMatchObject({ type: "connection-closed", code: 1011 });
    expect(time.pending).toBe(0);
  });
});

describe("the limits of a listener", () => {
  it.each<Record<string, unknown>>([
    { maxFrameBytes: 0 },
    { maxFrameBytes: Number.NaN },
    { maxFrameBytes: Number.POSITIVE_INFINITY },
    { maxFrameBytes: 2 ** 31 },
    { maxFrameBytes: 1.5 },
    { maxFrameBytes: "1024" },
    { maxPendingHandshakes: Number.NaN },
    { maxPendingHandshakes: -1 },
    { maxPendingHandshakes: Number.POSITIVE_INFINITY },
    { maxConnections: Number.NaN },
    { maxConnections: -1 },
    { maxConnections: 2 ** 31 },
    { pingIntervalMs: -1 },
    { pingIntervalMs: Number.NaN },
    { pingIntervalMs: Number.POSITIVE_INFINITY },
    { pongTimeoutMs: Number.NaN },
    { pongTimeoutMs: -1 },
    { handshakeTimeoutMs: 0 },
    { handshakeTimeoutMs: Number.NaN },
    { handshakeTimeoutMs: Number.POSITIVE_INFINITY },
    ...[0, -1, Number.NaN, Number.POSITIVE_INFINITY, "5000"].map((writeTimeoutMs) => ({
      writeTimeoutMs,
    })),
    ...["maxKeptFrames", "maxKeptBytes"].flatMap((name) =>
      [-1, 1.5, 2 ** 31, Number.NaN, "64"].map((value) => ({ [name]: value })),
    ),
  ])("throws a TypeError on %o, before listening", (limits) => {
    const { csms } = setup();
    const fake = adapter();
    expect(() => listen(csms, { server: fake.server, limits: limits as never })).toThrow(TypeError);
    expect(() => fake.request("/CP1", ["ocpp1.6"])).toThrow("Not listening");
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, "4096"])(
    "refuses a maxBufferedBytes of %o, not an integer from 1, before any I/O",
    (maxBufferedBytes) => {
      const { csms } = setup();
      const fake = adapter();
      const limits = { maxBufferedBytes } as never;
      expect(() => listen(csms, { server: fake.server, limits })).toThrow(
        new TypeError("maxBufferedBytes must be an integer from 1 to 2^31 - 1"),
      );
      expect(() => fake.request("/CP1", ["ocpp1.6"])).toThrow("Not listening");
    },
  );

  it("tells the adapter its bounds, and to accept permessage-deflate unless compression is false", () => {
    const { csms } = setup();
    const given: unknown[] = [];
    const server: ServerAdapter = {
      listen(_upgrade, options) {
        given.push(options);
        return () => {};
      },
    };
    listen(csms, { server, limits: { maxFrameBytes: 64, maxBufferedBytes: 128 } });
    listen(csms, { server, compression: false });
    expect(given).toStrictEqual([
      { maxFrameBytes: 64, maxBufferedBytes: 128, compression: true },
      { maxFrameBytes: 1_048_576, maxBufferedBytes: 4 * 1024 * 1024, compression: false },
    ]);
    expect(() => listen(csms, { server, compression: "yes" as never })).toThrow(
      "The compression of a listener is true or false",
    );
    expect(given).toHaveLength(2);
  });

  it.each(["upper", true, null, "Sensitive"])(
    "throws a TypeError on an identityCase of %o, before listening",
    (identityCase) => {
      const { csms } = setup();
      let listened = false;
      const server: ServerAdapter = {
        listen: () => {
          listened = true;
          return () => {};
        },
      };
      expect(() => listen(csms, { server, identityCase: identityCase as never })).toThrow(
        'The identityCase of a listener is "insensitive" or "sensitive"',
      );
      expect(listened).toBe(false);
    },
  );

  it.each([offer12, offer15])(
    "throws a TypeError above profile 0 on an offer of OCPP $version, before listening",
    (offer) => {
      const { csms } = setup([offer16, offer]);
      const fake = adapter();
      const authorize = () => ({ ok: true }) as const;
      expect(() =>
        listen(csms, { server: fake.server, security: { profile: 1 }, authorize }),
      ).toThrow(
        new TypeError("A listener that offers OCPP 1.2 or 1.5 has security profile 0 only"),
      );
      expect(() => fake.request("/CP1", ["ocpp1.6"])).toThrow("Not listening");
    },
  );

  it("throws a TypeError on an onConnection that is not a function", () => {
    const { csms } = setup();
    const fake = adapter();
    expect(() => listen(csms, { server: fake.server, onConnection: true as never })).toThrow(
      "The onConnection of a listener must be a function",
    );
  });

  it.each([0, -1, 1.5, Number.NaN, 2 ** 31, Number.NEGATIVE_INFINITY, "10"])(
    "throws a TypeError on a maxIdentityLength of %o, before listening",
    (maxIdentityLength) => {
      const { csms } = setup();
      let listened = false;
      const server: ServerAdapter = {
        listen: () => {
          listened = true;
          return () => {};
        },
      };
      const limits = { maxIdentityLength } as never;
      expect(() => listen(csms, { server, limits })).toThrow(
        new TypeError("maxIdentityLength must be an integer from 1 to 2^31 - 1, or Infinity"),
      );
      expect(listened).toBe(false);
    },
  );

  it("takes a maxIdentityLength from 1 to 2^31 - 1", () => {
    const { csms } = setup();
    for (const maxIdentityLength of [1, 2 ** 31 - 1]) {
      const limits = { maxIdentityLength };
      expect(() => listen(csms, { server: adapter().server, limits })).not.toThrow();
    }
  });

  it("throws a TypeError on limits that are not an object", () => {
    const { csms } = setup();
    const fake = adapter();
    expect(() => listen(csms, { server: fake.server, limits: 5 as never })).toThrow(TypeError);
  });

  it("takes 0 handshakes or connections, and no cap on connections", () => {
    const { csms } = setup();
    for (const limits of [
      { maxPendingHandshakes: 0, maxConnections: 0, pingIntervalMs: 0, pongTimeoutMs: 0 },
      { maxConnections: Number.POSITIVE_INFINITY, maxFrameBytes: 2 ** 31 - 1 },
      { maxKeptFrames: 0, maxKeptBytes: 0 },
      { maxKeptFrames: 2 ** 31 - 1, maxKeptBytes: 2 ** 31 - 1 },
      { writeTimeoutMs: 0.5 },
    ]) {
      expect(() => listen(csms, { server: adapter().server, limits })).not.toThrow();
    }
    // As the default.
    const limits = { writeTimeoutMs: undefined } as never;
    expect(() => listen(csms, { server: adapter().server, limits })).not.toThrow();
  });

  it("terminates a connection whose write is pending at writeTimeoutMs", async () => {
    const { csms, told, time } = setup();
    const sessions: unknown[] = [];
    const fake = adapter({ stuck: true });
    listen(csms, {
      server: fake.server,
      limits: { pingIntervalMs: 0, writeTimeoutMs: 100 },
      onConnection: ({ session }) => sessions.push(session),
    });
    const made = fake.request("/CP1", ["ocpp1.6"]).complete();
    await settle();
    void (untyped(call, sessions[0], "DataTransfer", { vendorId: "v" }) as Promise<unknown>);
    await time.advance(99);
    expect(made.sent).toHaveLength(1);
    expect(made.terminated).toBe(false);
    await time.advance(1);
    await settle();
    expect(made.terminated).toBe(true);
    expect(made.closes).toStrictEqual([]);
    const after = told.filter(({ type }) => ["limit", "connection-closed"].includes(type));
    expect(after[0]).toMatchObject({ type: "limit", bound: "write", identity: "CP1" });
    expect(after[1]).toMatchObject({ code: 1006, initiator: "limit" });
  });

  it("hands maxBufferedBytes to a connection whose socket tells no completion of a write", async () => {
    const { csms, told } = setup();
    const sessions: unknown[] = [];
    const fake = adapter();
    listen(csms, {
      server: fake.server,
      limits: { pingIntervalMs: 0, maxBufferedBytes: 8 },
      onConnection: ({ session }) => sessions.push(session),
    });
    const made = fake.request("/CP1", ["ocpp1.6"]).complete();
    // Far below the 4 MiB default, beyond the 8 bytes of this listener.
    Object.defineProperty(made, "bufferedAmount", { get: () => 4 });
    await settle();
    const outcome = untyped(call, sessions[0], "DataTransfer", { vendorId: "v" });
    await settle();
    expect(await outcome).toMatchObject({
      ok: false,
      error: { kind: "transport", cause: { name: "NotTransmittedError" } },
    });
    expect(made.sent).toStrictEqual([]);
    expect(made.terminated).toBe(true);
    const after = told.filter(({ type }) => ["limit", "connection-closed"].includes(type));
    expect(after[0]).toMatchObject({ type: "limit", bound: "write", identity: "CP1" });
    expect(after[1]).toMatchObject({ code: 1006, initiator: "limit" });
  });

  it("refuses a handshake beyond the pending ones with 503", () => {
    const { csms, told } = setup();
    const fake = adapter({ hold: true });
    listen(csms, { server: fake.server, limits: { maxPendingHandshakes: 1 } });
    fake.request("/CP1", ["ocpp1.6"]);
    expect(fake.request("/CP2", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
    expect(told.map(({ type }) => type)).toStrictEqual(["limit", "handshake-rejected"]);
    expect(told[0]).toMatchObject({ bound: "handshakes" });
    expect(told[1]).toMatchObject({ failure: { kind: "limit", bound: "handshakes" } });
  });

  it("refuses a connection beyond the most it takes with 503", () => {
    const { csms, told } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server, limits: { maxConnections: 1 } });
    fake.request("/CP1", ["ocpp1.6"]);
    expect(fake.request("/CP2", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
    expect(told.slice(-2)).toMatchObject([
      { type: "limit", bound: "connections" },
      { type: "handshake-rejected", failure: { kind: "limit", bound: "connections" } },
    ]);
  });

  it("counts the pending handshakes and the live connections against maxConnections", () => {
    // Besides a live connection: a handshake in progress, then a socket
    // accepted with no subprotocol, not closed yet.
    for (const negotiated of [true, false]) {
      const { csms, told } = setup();
      const fake = adapter({ hold: true, silent: true });
      // Not closed after the test: its silent peers would never end.
      listenWebSocket(csms, { server: fake.server, limits: { maxConnections: 2 } });
      fake.request("/CP1", ["ocpp1.6"]).complete();
      if (negotiated) fake.request("/CP2", ["ocpp1.6"]);
      else fake.request("/CP2", ["chat"]).complete();
      expect(fake.request("/CP3", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
      expect(told.slice(-2)).toMatchObject([
        { type: "limit", bound: "connections" },
        { type: "handshake-rejected", failure: { kind: "limit", bound: "connections" } },
      ]);
    }
  });

  it("terminates a socket accepted with no subprotocol that is still open after the timeout", async () => {
    const { csms, time } = setup();
    const fake = adapter({ silent: true });
    // Not closed after the test: its silent peers would never end.
    listenWebSocket(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50, maxPendingHandshakes: 1 },
    });
    const unnegotiated = fake.request("/CP1", ["chat"]).complete();
    expect(unnegotiated.closes).toStrictEqual([1002]);
    expect(fake.request("/CP2", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
    await time.advance(49);
    expect(unnegotiated.terminated).toBe(false);
    await time.advance(1);
    expect(unnegotiated.terminated).toBe(true);
    await settle();
    expect(fake.request("/CP2", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
  });

  it("aborts a handshake still pending after its timeout, and closes its late socket", async () => {
    const { csms, time, told } = setup();
    const fake = adapter({ hold: true });
    listen(csms, { server: fake.server, limits: { handshakeTimeoutMs: 50 } });
    const request = fake.request("/CP1", ["ocpp1.6"]);
    await time.advance(49);
    expect(told).toHaveLength(0);
    await time.advance(1);
    expect(request.answer).toBe("aborted");
    expect(told).toMatchObject([
      { type: "handshake-rejected", failure: { kind: "timeout" }, identity: "CP1" },
    ]);
    expect(request.complete().closes).toStrictEqual([1000]);
    expect(told).toHaveLength(1);
  });

  it("keeps the default of a limit given as undefined", async () => {
    const { csms, time } = setup();
    const fake = adapter({ hold: true });
    const limits = { handshakeTimeoutMs: undefined, maxPendingHandshakes: undefined };
    listen(csms, { server: fake.server, limits: limits as never });
    const request = fake.request("/CP1", ["ocpp1.6"]);
    await time.advance(10_000);
    expect(request.answer).toBe("aborted");
  });
});

describe("a second connection of an identity", () => {
  it("replaces the first by default, once accepted: its session ends before the new one opens", async () => {
    const { csms, told, types } = setup();
    const fake = adapter({ hold: true });
    listen(csms, { server: fake.server });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const second = fake.request("/CP1", ["ocpp1.6"]);
    expect(second.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(first.closes).toStrictEqual([]);
    second.complete();
    // Its peer answers the close in a microtask: the new session waits for it.
    expect(first.closes).toStrictEqual([1000]);
    expect(types()).toStrictEqual(["connection-opened", "session-opened"]);
    await settle();
    expect(types()).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
      "connection-opened",
      "session-opened",
    ]);
    expect(told[3]).toMatchObject({ initiator: "local" });
    const idOf = (event: EndpointEvent | undefined) =>
      event !== undefined && "connectionId" in event ? event.connectionId : undefined;
    expect(idOf(told[4])).not.toBe(idOf(told[0]));
    expect(idOf(told[4])).toBeDefined();
  });

  it("tells a frame refused while the first ends after the connection opened", async () => {
    const { csms, told } = setup();
    const fake = adapter({ hold: true });
    listen(csms, { server: fake.server });
    fake.request("/CP1", ["ocpp1.6"]).complete();
    const second = fake.request("/CP1", ["ocpp1.6"]).complete();
    // Before the first answers its close: the relay keeps it.
    second.peer.binary();
    await settle();
    const after = told.slice(4).filter((event) => event.type !== "session-opened");
    expect(after.map(({ type }) => type)).toStrictEqual([
      "connection-opened",
      "limit",
      "session-ended",
      "connection-closed",
    ]);
    expect(after[1]).toMatchObject({ bound: "binary-frame", identity: "CP1" });
    expect(second.closes).toStrictEqual([1003]);
  });

  /** A second connection of CP1 accepted, while the first never answers its close. */
  function replacing(limits?: Record<string, unknown>, options: { unterminable?: boolean } = {}) {
    const { csms, told, types } = setup();
    const fake = adapter({ hold: true, silent: true, ...options });
    // Not closed after the test: its silent peers would never end.
    listenWebSocket(csms, { server: fake.server, ...(limits && { limits: limits as never }) });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const second = fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(first.closes).toStrictEqual([1000]);
    const rejected = () => told.filter(({ type }) => type === "handshake-rejected");
    return { told, types, fake, first, second, rejected };
  }

  it("releases what a replacement kept once it goes beyond the bound", async () => {
    const before = relays.kept;
    const { second, rejected } = replacing({ maxKeptFrames: 3 });
    for (let index = 0; index < 3; index += 1) second.peer.text("[2]");
    expect(relays.kept - before).toBe(3);
    second.peer.text("[2]");
    expect(second.terminated).toBe(true);
    // Nothing will ever listen to it: what it kept is dropped, not held.
    expect(relays.kept - before).toBe(0);
    // The close of the terminate is heard, and tells nothing more.
    await settle();
    expect(relays.kept - before).toBe(0);
    expect(rejected()).toHaveLength(1);
  });

  it("closes with 1000 a replacement beyond the bound that cannot be terminated", async () => {
    const { second, rejected } = replacing({ maxKeptFrames: 1 }, { unterminable: true });
    second.peer.text("[2]");
    second.peer.text("[2]");
    expect(second.closes).toStrictEqual([1000]);
    expect(rejected()).toMatchObject([{ failure: { kind: "limit", bound: "kept" } }]);
    second.peer.close(1000, true);
    await settle();
    expect(rejected()).toHaveLength(1);
  });

  it("lets a third connection replace the silent first after a replacement went beyond the bound", async () => {
    const { types, fake, first, second, rejected } = replacing({ maxKeptFrames: 1 });
    second.peer.text("[2]");
    second.peer.text("[2]");
    expect(rejected()).toHaveLength(1);
    const request = fake.request("/CP1", ["ocpp1.6"]);
    const third = request.complete();
    expect(request.answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(types().filter((type) => type === "session-opened")).toHaveLength(1);
    first.peer.close(1000, true);
    await settle();
    expect(rejected()).toHaveLength(1);
    expect(types().filter((type) => type === "session-opened")).toHaveLength(2);
    expect(third.terminated).toBe(false);
  });

  it("fails a replacement beyond the 64 frames kept by default, and terminates it", async () => {
    const { told, types, first, second, rejected } = replacing();
    for (let index = 0; index < 64; index += 1) second.peer.text("[2]");
    expect(rejected()).toHaveLength(0);
    second.peer.text("[2]");
    expect(second.terminated).toBe(true);
    // Terminated, not closed: no closing handshake is waited for.
    expect(second.closes).toStrictEqual([]);
    expect(told.slice(-2)).toMatchObject([
      { type: "limit", bound: "kept", identity: "CP1" },
      { type: "handshake-rejected", failure: { kind: "limit", bound: "kept" }, identity: "CP1" },
    ]);
    // What follows the overflow, the close of the terminate included, tells nothing.
    second.peer.text("[2]");
    await settle();
    expect(rejected()).toHaveLength(1);
    first.peer.close(1000, true);
    await settle();
    expect(types().filter((type) => type === "session-opened")).toHaveLength(1);
    expect(types().at(-1)).toBe("connection-closed");
  });

  it("counts every event kept against maxKeptFrames, a close included", async () => {
    for (const last of ["binary", "oversized", "pong", "error", "close"] as const) {
      const { second, rejected } = replacing({ maxKeptFrames: 2 });
      second.peer.pong();
      second.peer.text("[2]");
      expect(rejected()).toHaveLength(0);
      if (last === "close") second.peer.close(1000, true);
      else second.peer[last]();
      expect(second.terminated).toBe(true);
      await settle();
      expect(rejected()).toMatchObject([{ failure: { kind: "limit", bound: "kept" } }]);
    }
  });

  it("fails a replacement beyond maxKeptBytes kept, counted in UTF-8", async () => {
    const { second, rejected } = replacing({ maxKeptBytes: 4 });
    // Two UTF-16 units, four bytes: at the bound.
    second.peer.text("éé");
    expect(rejected()).toHaveLength(0);
    second.peer.text("a");
    expect(second.terminated).toBe(true);
    expect(rejected()).toMatchObject([{ failure: { kind: "limit", bound: "kept" } }]);
  });

  it("keeps the default of the kept bounds given as undefined", () => {
    const { second, rejected } = replacing({ maxKeptFrames: undefined, maxKeptBytes: undefined });
    for (let index = 0; index < 64; index += 1) second.peer.text("[2]");
    expect(rejected()).toHaveLength(0);
    second.peer.text("[2]");
    expect(rejected()).toMatchObject([{ failure: { kind: "limit", bound: "kept" } }]);
  });

  it("hands the frames kept within the bounds to the session in order, once the first ends", async () => {
    const { types, first, second, rejected } = replacing({ maxKeptFrames: 3 });
    for (const id of ["m1", "m2", "m3"]) second.peer.text(`[2,"${id}","Heartbeat",{}]`);
    first.peer.close(1000, true);
    await settle();
    expect(rejected()).toHaveLength(0);
    expect(types().filter((type) => type === "session-opened")).toHaveLength(2);
    expect(second.terminated).toBe(false);
    const ids = second.sent.map((text) => (JSON.parse(text) as unknown[])[1]);
    expect(ids).toStrictEqual(["m1", "m2", "m3"]);
  });

  it("leaves the first untouched when it is refused, and the next one still replaces it", async () => {
    const { csms, time, told, types } = setup();
    const fake = adapter({ hold: true });
    listen(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50, maxPendingHandshakes: 1 },
    });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    // Over a limit, with no subprotocol, then one that never completes.
    const other = fake.request("/CP2", ["ocpp1.6"]);
    expect(fake.request("/CP1", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
    other.complete();
    const unnegotiated = fake.request("/CP1", ["chat"]);
    expect(unnegotiated.answer).toStrictEqual({ accepted: undefined });
    unnegotiated.complete();
    await settle();
    const late = fake.request("/CP1", ["ocpp1.6"]);
    await time.advance(50);
    expect(late.answer).toBe("aborted");
    expect(first.closes).toStrictEqual([]);
    expect(types()).not.toContain("session-ended");
    expect(types()).not.toContain("connection-closed");
    // The first still holds its identity: a third handshake replaces it.
    fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(first.closes).toStrictEqual([1000]);
    await settle();
    expect(told.filter(({ type }) => type === "connection-closed")).toHaveLength(1);
  });

  it("is no longer refused once accepted, while the first ends", async () => {
    const { csms, time, told, types } = setup();
    const fake = adapter({ hold: true, silent: true });
    const listener = listenWebSocket(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50 },
    });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const second = fake.request("/CP1", ["ocpp1.6"]);
    await time.advance(49);
    const accepted = second.complete();
    expect(first.closes).toStrictEqual([1000]);
    // The first replaced, its timeout passes: nothing may refuse the second now.
    await time.advance(50);
    expect(types()).not.toContain("handshake-rejected");
    expect(accepted.closes).toStrictEqual([]);
    first.peer.close(1000, true);
    await settle();
    expect(types()).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
      "connection-opened",
      "session-opened",
    ]);
    expect(told[3]).toMatchObject({ initiator: "local" });
    // Its peer is silent: answer the close of the listener.
    const closed = close(listener);
    accepted.peer.close(1000, true);
    await closed;
  });

  it("terminates a first that never answers the close at the handshake timeout, then opens", async () => {
    const { csms, time, told, types } = setup();
    const fake = adapter({ hold: true, silent: true });
    const listener = listenWebSocket(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50 },
    });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const accepted = fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(first.closes).toStrictEqual([1000]);
    await time.advance(49);
    expect(first.terminated).toBe(false);
    await time.advance(1);
    expect(first.terminated).toBe(true);
    await settle();
    expect(types()).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
      "connection-opened",
      "session-opened",
    ]);
    expect(told[3]).toMatchObject({ code: 1000, clean: false, initiator: "local" });
    // Its peer is silent: answer the close of the listener.
    const closed = close(listener);
    accepted.peer.close(1000, true);
    await closed;
  });

  it("releases the slot of a second that closes while the first ends, and opens nothing", async () => {
    const { csms, told, types } = setup();
    const fake = adapter({ hold: true, silent: true });
    // Not closed after the test: its silent peers would never end.
    listenWebSocket(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50, maxConnections: 2 },
    });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const accepted = fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(fake.request("/CP2", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
    expect(() => accepted.peer.close(1006, false)).not.toThrow();
    await settle();
    expect(told.at(-1)).toMatchObject({
      type: "handshake-rejected",
      failure: { kind: "network" },
      identity: "CP1",
    });
    expect(fake.request("/CP3", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
    first.peer.close(1000, true);
    await settle();
    expect(types().filter((type) => type === "connection-opened")).toHaveLength(1);
    expect(types().filter((type) => type === "session-opened")).toHaveLength(1);
  });

  // An adapter may tell what a socket said before `listen` within `listen`.
  describe("a replacement that fails within listen", () => {
    function failing(limits: Record<string, unknown>, inListen: (peer: SocketListener) => void) {
      const { csms, time, told, types } = setup();
      const fake = adapter({ hold: true, silent: true });
      // Not closed after the test: its silent peers would never end.
      listenWebSocket(csms, {
        server: fake.server,
        limits: { handshakeTimeoutMs: 50, ...limits } as never,
      });
      const first = fake.request("/CP1", ["ocpp1.6"]).complete();
      const second = fake.request("/CP1", ["ocpp1.6"], inListen).complete();
      const rejected = () => told.filter(({ type }) => type === "handshake-rejected");
      return { time, told, types, first, second, rejected };
    }

    it("is terminated beyond the kept bound, and leaves the first open", async () => {
      const { time, told, types, first, second, rejected } = failing({ maxKeptFrames: 0 }, (peer) =>
        peer.text("[2]"),
      );
      expect(second.terminated).toBe(true);
      expect(told.filter(({ type }) => type === "limit")).toHaveLength(1);
      expect(rejected()).toMatchObject([{ failure: { kind: "limit", bound: "kept" } }]);
      await settle();
      await time.advance(100);
      expect(first.closes).toStrictEqual([]);
      expect(first.terminated).toBe(false);
      expect(rejected()).toHaveLength(1);
      expect(types()).toStrictEqual([
        "connection-opened",
        "session-opened",
        "limit",
        "handshake-rejected",
      ]);
    });

    it("is dismissed once ended, and leaves the first open", async () => {
      const { time, types, first, second, rejected } = failing({}, (peer) =>
        peer.close(1006, false),
      );
      expect(second.closes).toStrictEqual([1000]);
      expect(rejected()).toMatchObject([{ failure: { kind: "network" }, identity: "CP1" }]);
      await settle();
      await time.advance(100);
      expect(first.closes).toStrictEqual([]);
      expect(first.terminated).toBe(false);
      expect(second.terminated).toBe(false);
      expect(types()).toStrictEqual(["connection-opened", "session-opened", "handshake-rejected"]);
    });
  });

  it("opens at the handshake timeout over a first that cannot terminate and never closes", async () => {
    const { csms, time, told, types } = setup();
    const fake = adapter({ hold: true, silent: true, unterminable: true });
    const listener = listenWebSocket(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50 },
    });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const accepted = fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(first.closes).toStrictEqual([1000]);
    expect(first.terminate).toBeUndefined();
    await time.advance(49);
    expect(types()).toStrictEqual(["connection-opened", "session-opened"]);
    await time.advance(1);
    // The new session opens; the first, which cannot terminate, is ended
    // without its runtime at the bound of its own closing handshake (#27).
    expect(types()).toStrictEqual([
      "connection-opened",
      "session-opened",
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
    ]);
    expect(told.at(-1)).toMatchObject({ identity: "CP1", code: 1006, initiator: "local" });
    // What its runtime tells afterwards is ignored.
    first.peer.close(1000, true);
    await settle();
    expect(types()).toHaveLength(6);
    // Its peer is silent: answer the close of the listener.
    const closed = close(listener);
    accepted.peer.close(1000, true);
    await closed;
  });

  it("rejects a second that errs while the first ends, and opens nothing", async () => {
    const { csms, time, told, types } = setup();
    const fake = adapter({ hold: true, silent: true });
    // Not closed after the test: its silent peers would never end.
    listenWebSocket(csms, { server: fake.server, limits: { handshakeTimeoutMs: 50 } });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const accepted = fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(() => accepted.peer.error()).not.toThrow();
    expect(told.at(-1)).toMatchObject({
      type: "handshake-rejected",
      failure: { kind: "network" },
      identity: "CP1",
    });
    // Dismissed: closed, then terminated at the timeout since it never closes.
    expect(accepted.closes).toStrictEqual([1000]);
    await time.advance(50);
    expect(accepted.terminated).toBe(true);
    // Closed for the replacement, the first is terminated by the bound of its
    // own closing handshake (#27); the failed replacement opens nothing.
    expect(first.closes).toStrictEqual([1000]);
    expect(first.terminated).toBe(true);
    first.peer.close(1000, true);
    await settle();
    expect(types().filter((type) => type === "session-opened")).toHaveLength(1);
    expect(types().at(-1)).toBe("connection-closed");
  });

  it("replaces every earlier claim once a third is accepted first", async () => {
    const { csms, told } = setup();
    const fake = adapter({ hold: true });
    listen(csms, { server: fake.server });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const second = fake.request("/CP1", ["ocpp1.6"]);
    const third = fake.request("/CP1", ["ocpp1.6"]);
    third.complete();
    expect(first.closes).toStrictEqual([1000]);
    expect(told.at(-1)).toMatchObject({ failure: { kind: "aborted" }, identity: "CP1" });
    await settle();
    expect(second.complete().closes).toStrictEqual([1000]);
    await settle();
    const types = told.map(({ type }) => type);
    expect(types.filter((type) => type === "connection-opened")).toHaveLength(2);
    expect(types.filter((type) => type === "connection-closed")).toHaveLength(1);
  });

  it("is refused with 409 by the refuse policy", () => {
    const { csms, told } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server, duplicates: "refuse" });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    expect(fake.request("/CP1", ["ocpp1.6"]).answer).toStrictEqual({ refused: 409 });
    expect(first.closes).toStrictEqual([]);
    expect(told.at(-1)).toMatchObject({
      type: "handshake-rejected",
      failure: { kind: "duplicate-identity" },
      identity: "CP1",
    });
  });
});

describe("the case of an identity", () => {
  it("is ignored by the refuse policy from 2.0.1, and the identity told stays as received", () => {
    for (const [offer, protocol] of [
      [offer201, "ocpp2.0.1"],
      [offer21, "ocpp2.1"],
    ] as const) {
      const { csms, told } = setup([offer]);
      const fake = adapter();
      const given: unknown[] = [];
      listen(csms, {
        server: fake.server,
        duplicates: "refuse",
        onConnection: (connection) => void given.push(connection.identity),
      });
      expect(fake.request("/CP1", [protocol]).answer).toStrictEqual({ accepted: protocol });
      expect(fake.request("/cp1", [protocol]).answer).toStrictEqual({ refused: 409 });
      expect(told.at(-1)).toMatchObject({
        type: "handshake-rejected",
        failure: { kind: "duplicate-identity" },
        identity: "cp1",
      });
      expect(given).toStrictEqual(["CP1"]);
      expect(told[0]).toMatchObject({ type: "connection-opened", identity: "CP1" });
    }
  });

  it("is ignored by the refuse policy on 1.6 too, which gives no case rule", () => {
    const { csms, told } = setup();
    const fake = adapter();
    listen(csms, { server: fake.server, duplicates: "refuse" });
    expect(fake.request("/CP1", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
    expect(fake.request("/cp1", ["ocpp1.6"]).answer).toStrictEqual({ refused: 409 });
    expect(told.at(-1)).toMatchObject({
      type: "handshake-rejected",
      failure: { kind: "duplicate-identity" },
      identity: "cp1",
    });
    expect(told.filter(({ type }) => type === "session-opened")).toMatchObject([
      { identity: "CP1" },
    ]);
  });

  it("is ignored by the replace policy from 2.0.1, and the identity given stays as received", async () => {
    const { csms, types } = setup([offer201]);
    const fake = adapter();
    const given: string[] = [];
    listen(csms, {
      server: fake.server,
      duplicates: "replace",
      onConnection: ({ identity }) => void given.push(identity),
    });
    const first = fake.request("/CP1", ["ocpp2.0.1"]).complete();
    expect(fake.request("/cp1", ["ocpp2.0.1"]).answer).toStrictEqual({ accepted: "ocpp2.0.1" });
    expect(first.closes).toStrictEqual([1000]);
    await settle();
    expect(types()).toStrictEqual([
      "connection-opened",
      "session-opened",
      "session-ended",
      "connection-closed",
      "connection-opened",
      "session-opened",
    ]);
    expect(given).toStrictEqual(["CP1", "cp1"]);
  });

  /**
   * A CSMS whose ids are `c1`, `m1`, `c2`, `m1`, `m2`: connects `/CP1` and
   * `second`, sends a DataTransfer on each, and gives the ids of the CALLs.
   */
  async function callIds(
    offer: typeof offer16 | typeof offer201,
    second: string,
    identityCase?: ListenWebSocketOptions["identityCase"],
  ) {
    const time = createVirtualTime();
    const queue = ["c1", "m1", "c2", "m1", "m2"];
    const csms = createCsms({
      offers: [offer],
      clock: time.clock,
      scheduler: time.scheduler,
      ids: { next: () => queue.shift() ?? "spare" },
    });
    const sessions: unknown[] = [];
    const fake = adapter();
    listen(csms, {
      server: fake.server,
      ...(identityCase === undefined ? {} : { identityCase }),
      onConnection: ({ session }) => sessions.push(session),
    });
    const protocol = offer === offer16 ? "ocpp1.6" : "ocpp2.0.1";
    const ids: string[] = [];
    for (const path of ["/CP1", second]) {
      const made = fake.request(path, [protocol]).complete();
      made.send = (text) => void ids.push(JSON.parse(text)[1]);
      untyped(call, sessions.at(-1), "DataTransfer", { vendorId: "v" });
      await settle();
      made.peer.close(1000, true);
      await settle();
    }
    return ids;
  }

  it.each([offer201, offer16])("shares the message-id history between cases", async (offer) => {
    // cp1 skips m1, which CP1 used.
    expect(await callIds(offer, "/cp1")).toStrictEqual(["m1", "m2"]);
  });

  /**
   * A CSMS whose Heartbeat handlers never end, with one orphan per identity:
   * connects `path`, sends a Heartbeat, closes, and gives what it was sent.
   */
  function orphaning(
    offers: Parameters<typeof createCsms>[0]["offers"],
    identityCase?: ListenWebSocketOptions["identityCase"],
  ) {
    const time = createVirtualTime();
    const csms = createCsms({
      offers,
      clock: time.clock,
      scheduler: time.scheduler,
      ids: createSeededIds(1),
      handlers: { maxOrphanedPerIdentity: 1, deadlineMs: null },
    });
    const identities: string[] = [];
    const fake = adapter();
    listen(csms, {
      server: fake.server,
      ...(identityCase === undefined ? {} : { identityCase }),
      onConnection({ identity, session }) {
        untyped(onCall, session, "Heartbeat", () => {
          identities.push(identity);
          return new Promise(() => {});
        });
      },
    });
    return async (path: string, protocol: "ocpp1.6" | "ocpp2.0.1") => {
      const made = fake.request(path, [protocol]).complete();
      const sent: unknown[] = [];
      made.send = (text) => void sent.push(JSON.parse(text)[0]);
      made.peer.text('[2,"m1","Heartbeat",{}]');
      await settle();
      made.peer.close(1000, true);
      await settle();
      return { sent, identities };
    };
  }

  it.each([
    ["ocpp2.0.1", "ocpp2.0.1", [offer201]],
    ["ocpp1.6", "ocpp1.6", [offer16]],
    ["ocpp1.6", "ocpp2.0.1", [offer16, offer201]],
    ["ocpp2.0.1", "ocpp1.6", [offer16, offer201]],
  ] as const)(
    "shares the per-identity bound of the orphans between cases, %s then %s",
    async (firstProtocol, secondProtocol, offers) => {
      const visit = orphaning(offers);
      expect((await visit("/CP1", firstProtocol)).sent).toStrictEqual([]);
      const second = await visit("/cp1", secondProtocol);
      // Refused with a CALLERROR: the orphan of CP1 counts for cp1.
      expect(second.sent).toStrictEqual([4]);
      expect(second.identities).toStrictEqual(["CP1"]);
    },
  );

  // Implementation policy on 1.6, which gives no case rule: one key for every
  // version, so the order of the versions changes nothing.
  it.each([
    ["ocpp1.6", "/cp1", "ocpp2.0.1", "/CP1"],
    ["ocpp2.0.1", "/CP1", "ocpp1.6", "/cp1"],
    ["ocpp1.6", "/CP1", "ocpp2.0.1", "/cp1"],
    ["ocpp2.0.1", "/cp1", "ocpp1.6", "/CP1"],
  ] as const)(
    "across versions, %s %s then %s %s is refused as a duplicate",
    (firstProtocol, firstPath, secondProtocol, secondPath) => {
      const { csms } = setup([offer16, offer201]);
      const fake = adapter();
      listen(csms, { server: fake.server, duplicates: "refuse" });
      const first = fake.request(firstPath, [firstProtocol]);
      expect(first.answer).toStrictEqual({ accepted: firstProtocol });
      expect(fake.request(secondPath, [secondProtocol]).answer).toStrictEqual({ refused: 409 });
    },
  );

  describe('under identityCase "sensitive"', () => {
    it("connects two 1.6 stations that differ only by case, neither replaced", async () => {
      const { csms, told, types } = setup();
      const fake = adapter();
      listen(csms, { server: fake.server, identityCase: "sensitive" });
      const first = fake.request("/CP001", ["ocpp1.6"]).complete();
      const second = fake.request("/cp001", ["ocpp1.6"]).complete();
      await settle();
      expect(first.closes).toStrictEqual([]);
      expect(second.closes).toStrictEqual([]);
      expect(types()).not.toContain("session-ended");
      expect(told.filter(({ type }) => type === "session-opened")).toMatchObject([
        { identity: "CP001" },
        { identity: "cp001" },
      ]);
    });

    it("still refuses a 1.6 duplicate of the same case", () => {
      const { csms } = setup();
      const fake = adapter();
      listen(csms, { server: fake.server, duplicates: "refuse", identityCase: "sensitive" });
      expect(fake.request("/CP1", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
      expect(fake.request("/cp1", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
      expect(fake.request("/CP1", ["ocpp1.6"]).answer).toStrictEqual({ refused: 409 });
    });

    it.each([
      [offer201, "ocpp2.0.1"],
      [offer21, "ocpp2.1"],
    ] as const)("keeps folding the case of a %s identity", (offer, protocol) => {
      const { csms } = setup([offer]);
      const fake = adapter();
      listen(csms, { server: fake.server, duplicates: "refuse", identityCase: "sensitive" });
      expect(fake.request("/ABC", [protocol]).answer).toStrictEqual({ accepted: protocol });
      expect(fake.request("/abc", [protocol]).answer).toStrictEqual({ refused: 409 });
    });

    // A 2.x key is lower-cased, a 1.6 key kept: 1.6 abc meets 2.x ABC, never
    // 1.6 ABC.
    it.each([
      ["ocpp1.6", "/abc", "ocpp2.0.1", "/ABC", { refused: 409 }],
      ["ocpp2.0.1", "/ABC", "ocpp1.6", "/abc", { refused: 409 }],
      ["ocpp1.6", "/ABC", "ocpp2.0.1", "/abc", { accepted: "ocpp2.0.1" }],
      ["ocpp2.0.1", "/abc", "ocpp1.6", "/ABC", { accepted: "ocpp1.6" }],
    ] as const)(
      "across versions, %s %s then %s %s is answered %o",
      (firstProtocol, firstPath, secondProtocol, secondPath, answer) => {
        const { csms } = setup([offer16, offer201]);
        const fake = adapter();
        listen(csms, { server: fake.server, duplicates: "refuse", identityCase: "sensitive" });
        const first = fake.request(firstPath, [firstProtocol]);
        expect(first.answer).toStrictEqual({ accepted: firstProtocol });
        expect(fake.request(secondPath, [secondProtocol]).answer).toStrictEqual(answer);
      },
    );

    it("keeps the message-id histories of 1.6 cases apart, not those of 2.0.1", async () => {
      // cp1 may use m1 again on 1.6: its history is not that of CP1.
      expect(await callIds(offer16, "/cp1", "sensitive")).toStrictEqual(["m1", "m1"]);
      expect(await callIds(offer201, "/cp1", "sensitive")).toStrictEqual(["m1", "m2"]);
    });

    it.each([
      ["ocpp1.6", "/CP1", "ocpp1.6", "/cp1", [offer16], [], ["CP1", "cp1"]],
      ["ocpp2.0.1", "/CP1", "ocpp2.0.1", "/cp1", [offer201], [4], ["CP1"]],
      ["ocpp1.6", "/cp1", "ocpp2.0.1", "/CP1", [offer16, offer201], [4], ["cp1"]],
      ["ocpp1.6", "/CP1", "ocpp2.0.1", "/cp1", [offer16, offer201], [], ["CP1", "cp1"]],
    ] as const)(
      "scopes the orphans by the key, %s %s then %s %s",
      async (firstProtocol, firstPath, secondProtocol, secondPath, offers, sent, identities) => {
        const visit = orphaning(offers, "sensitive");
        expect((await visit(firstPath, firstProtocol)).sent).toStrictEqual([]);
        const second = await visit(secondPath, secondProtocol);
        expect(second.sent).toStrictEqual(sent);
        expect(second.identities).toStrictEqual(identities);
      },
    );
  });

  it.each([undefined, "insensitive"] as const)(
    "folds the case of a 1.6 identity under identityCase %o",
    async (identityCase) => {
      const { csms } = setup();
      const fake = adapter();
      listen(csms, {
        server: fake.server,
        duplicates: "refuse",
        ...(identityCase === undefined ? {} : { identityCase }),
      });
      expect(fake.request("/CP001", ["ocpp1.6"]).answer).toStrictEqual({ accepted: "ocpp1.6" });
      expect(fake.request("/cp001", ["ocpp1.6"]).answer).toStrictEqual({ refused: 409 });
      expect(await callIds(offer16, "/cp1", identityCase)).toStrictEqual(["m1", "m2"]);
    },
  );
});

describe("closing a listener", () => {
  it("stops accepting, aborts the pending handshakes and closes its connections", async () => {
    const { csms, told } = setup();
    const fake = adapter({ hold: true, silent: true });
    const listener = listenWebSocket(csms, { server: fake.server });
    const open = fake.request("/CP1", ["ocpp1.6"]);
    const live = open.complete();
    const pending = fake.request("/CP2", ["ocpp1.6"]);
    const closed = close(listener);
    expect(close(listener)).toBe(closed);
    expect(fake.stopped()).toBe(true);
    expect(pending.answer).toBe("aborted");
    expect(told.at(-1)).toMatchObject({ failure: { kind: "aborted" }, identity: "CP2" });
    // Going away: 1001 for the connections of a listener (#27).
    expect(live.closes).toStrictEqual([1001]);
    let done = false;
    void closed.then(() => (done = true));
    await settle();
    expect(done).toBe(false);
    live.peer.close(1001, true);
    await closed;
    expect(told.at(-1)).toMatchObject({
      type: "connection-closed",
      code: 1001,
      initiator: "local",
    });
  });

  it("terminates the sockets accepted with no subprotocol that are still open", async () => {
    const { csms, told } = setup();
    const fake = adapter({ silent: true });
    const listener = listenWebSocket(csms, { server: fake.server });
    const unnegotiated = fake.request("/CP1", ["chat"]).complete();
    await settle();
    expect(unnegotiated.terminated).toBe(false);
    await close(listener);
    expect(unnegotiated.terminated).toBe(true);
    expect(told.map(({ type }) => type)).toStrictEqual(["handshake-rejected"]);
  });

  it("terminates a socket it aborted while it waited for the claim it replaces", async () => {
    const { csms } = setup();
    const fake = adapter({ hold: true, silent: true });
    const listener = listenWebSocket(csms, { server: fake.server });
    const first = fake.request("/CP1", ["ocpp1.6"]).complete();
    const waiting = fake.request("/CP1", ["ocpp1.6"]).complete();
    const closed = close(listener);
    first.peer.close(1000, true);
    await closed;
    expect(waiting.closes).toStrictEqual([1000]);
    expect(waiting.terminated).toBe(true);
  });

  it("terminates the late socket of a handshake that timed out, and bounds its close", async () => {
    const { csms, time } = setup();
    const fake = adapter({ hold: true, silent: true });
    const listener = listenWebSocket(csms, {
      server: fake.server,
      limits: { handshakeTimeoutMs: 50, maxPendingHandshakes: 1 },
    });
    const request = fake.request("/CP1", ["ocpp1.6"]);
    await time.advance(50);
    const late = request.complete();
    expect(late.closes).toStrictEqual([1000]);
    // Open until it closes: it holds its slot, under the handshake timeout.
    expect(fake.request("/CP2", ["ocpp1.6"]).answer).toStrictEqual({ refused: 503 });
    await time.advance(49);
    expect(late.terminated).toBe(false);
    await time.advance(1);
    expect(late.terminated).toBe(true);
    await settle();
    const again = fake.request("/CP1", ["ocpp1.6"]);
    await time.advance(50);
    const lateAgain = again.complete();
    await close(listener);
    expect(lateAgain.terminated).toBe(true);
  });
});
