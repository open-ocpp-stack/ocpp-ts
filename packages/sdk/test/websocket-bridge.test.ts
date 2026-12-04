// The bridge from a WebSocket to the `Transport` of a session (ADR 0016): the
// order of what arrives, the limits, the writes, the end and the keepalive.
import { describe, expect, it } from "vite-plus/test";

import { NotTransmittedError } from "../src/index.js";
import type { TransportListener } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { bridgeSocket, initiatorOf } from "../src/transports/websocket/core/bridge.js";
import type { SocketEnd } from "../src/transports/websocket/core/bridge.js";
import type { Socket, SocketListener } from "../src/transports/websocket/core/socket.js";

interface Fake extends Socket {
  /** What the bridge listens with. */
  readonly peer: SocketListener;
  readonly sent: string[];
  readonly closes: number[];
  pings: number;
  terminated: boolean;
  readyState: number;
}

/** A socket under the control of a test. */
function fake(overrides: Partial<Socket> = {}): Fake {
  let peer: SocketListener | undefined;
  const socket: Fake = {
    readyState: 1,
    sent: [],
    closes: [],
    pings: 0,
    terminated: false,
    get peer() {
      if (peer === undefined) throw new Error("Nothing listens");
      return peer;
    },
    send(text) {
      socket.sent.push(text);
    },
    close(code) {
      socket.closes.push(code);
    },
    listen(listener) {
      peer = listener;
    },
    ...overrides,
  };
  return socket;
}

/** What a transport tells, in order. */
function listen(): TransportListener & { readonly told: unknown[] } {
  const told: unknown[] = [];
  return { told, message: (raw) => told.push(raw), closed: (cause) => told.push({ cause }) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function bridge(socket: Socket, limits = {}, closeBoundMs?: number) {
  const time = createVirtualTime();
  const ends: SocketEnd[] = [];
  const bounds: string[] = [];
  const transport = bridgeSocket(socket, {
    scheduler: time.scheduler,
    limits,
    limit: (bound) => bounds.push(bound),
    ended: (end) => ends.push(end),
    ...(closeBoundMs === undefined ? {} : { closeBoundMs }),
  });
  return { time, ends, bounds, transport };
}

describe("which side ended a connection", () => {
  it("is ours when we closed it, whatever the peer did", () => {
    expect(initiatorOf("local", true)).toBe("local");
    expect(initiatorOf("local", false)).toBe("local");
    expect(initiatorOf("limit", true)).toBe("limit");
    expect(initiatorOf("limit", false)).toBe("limit");
  });

  it("is the network when the pong did not come", () => {
    expect(initiatorOf("pong-timeout", false)).toBe("network");
    expect(initiatorOf("pong-timeout", true)).toBe("network");
  });

  it("is the peer when its close frame came, and the network otherwise", () => {
    expect(initiatorOf(undefined, true)).toBe("peer");
    expect(initiatorOf(undefined, false)).toBe("network");
  });
});

describe("what a socket receives", () => {
  it("is kept until the session subscribes, then delivered in order, later", async () => {
    const socket = fake();
    const { transport } = bridge(socket);
    socket.peer.text("[1]");
    socket.peer.text("[2]");
    const listener = listen();
    transport.subscribe(listener);
    expect(listener.told).toEqual([]);
    await settle();
    expect(listener.told).toEqual(["[1]", "[2]"]);
    socket.peer.text("[3]");
    expect(listener.told).toHaveLength(2);
    await settle();
    expect(listener.told).toEqual(["[1]", "[2]", "[3]"]);
  });

  it("is delivered before the end that follows it", async () => {
    const socket = fake();
    const { transport, ends } = bridge(socket);
    socket.peer.text("[1]");
    socket.peer.close(1000, true);
    const listener = listen();
    transport.subscribe(listener);
    await settle();
    expect(listener.told).toEqual(["[1]", { cause: undefined }]);
    expect(ends).toEqual([{ code: 1000, clean: true, initiator: "peer" }]);
  });

  it("tells the end once, then nothing more", async () => {
    const socket = fake();
    const { transport, ends } = bridge(socket);
    const listener = listen();
    transport.subscribe(listener);
    socket.peer.close(1006, false);
    socket.peer.close(1000, true);
    socket.peer.text("[1]");
    await settle();
    expect(listener.told).toEqual([{ cause: undefined }]);
    expect(ends).toEqual([{ code: 1006, clean: false, initiator: "network" }]);
  });

  it("takes a text of 1 MiB in UTF-8, and closes with 1009 beyond", async () => {
    const socket = fake();
    const { transport, bounds, ends } = bridge(socket);
    const listener = listen();
    transport.subscribe(listener);
    // 1,048,574 bytes and a 2-byte character: exactly 1 MiB.
    const edge = "a".repeat(1_048_574) + "é";
    socket.peer.text(edge);
    await settle();
    expect(listener.told).toEqual([edge]);
    expect(socket.closes).toEqual([]);
    // The same number of characters, one byte more.
    socket.peer.text("a".repeat(1_048_574) + "€");
    socket.peer.text("[after]");
    await settle();
    expect(listener.told).toEqual([edge]);
    expect(socket.closes).toEqual([1009]);
    expect(bounds).toEqual(["frame-bytes"]);
    socket.peer.close(1009, true);
    await settle();
    expect(ends).toEqual([{ code: 1009, clean: true, initiator: "limit" }]);
  });

  it("closes with 1003 on a binary frame, which is not delivered", async () => {
    const socket = fake();
    const { transport, bounds } = bridge(socket, { maxFrameBytes: 4 });
    const listener = listen();
    transport.subscribe(listener);
    socket.peer.text("[1]");
    socket.peer.binary();
    socket.peer.close(1003, false);
    await settle();
    expect(listener.told).toEqual(["[1]", { cause: undefined }]);
    expect(socket.closes).toEqual([1003]);
    expect(bounds).toEqual(["binary-frame"]);
  });

  it("is bounded by the maximum given", async () => {
    const socket = fake();
    const { transport } = bridge(socket, { maxFrameBytes: 3 });
    transport.subscribe(listen());
    socket.peer.text("[é]");
    expect(socket.closes).toEqual([1009]);
  });
});

describe("a write", () => {
  it("resolves once the socket took the text", async () => {
    const socket = fake();
    const { transport } = bridge(socket);
    await expect(transport.write("[1]")).resolves.toBeUndefined();
    expect(socket.sent).toEqual(["[1]"]);
  });

  it("resolves once the socket wrote it, when it tells", async () => {
    let done: ((error?: unknown) => void) | undefined;
    const socket = fake({ sendWithCompletion: (text, callback) => void (done = callback) });
    const { transport } = bridge(socket);
    let resolved = false;
    const written = transport.write("[1]").then(() => (resolved = true));
    await settle();
    expect(resolved).toBe(false);
    done?.();
    await written;
    expect(resolved).toBe(true);
  });

  it("proves nothing left when the socket is not open, or refuses the text", async () => {
    const closed = fake();
    closed.readyState = 2;
    await expect(bridge(closed).transport.write("[1]")).rejects.toBeInstanceOf(NotTransmittedError);
    expect(closed.sent).toEqual([]);
    const refusing = fake({
      send: () => {
        throw new Error("secret-xyz");
      },
    });
    await expect(bridge(refusing).transport.write("[1]")).rejects.toBeInstanceOf(
      NotTransmittedError,
    );
  });

  it("proves nothing once the connection ends or closes", async () => {
    const socket = fake();
    const { transport } = bridge(socket);
    transport.close();
    await expect(transport.write("[1]")).rejects.toBeInstanceOf(NotTransmittedError);
    const ended = fake();
    const other = bridge(ended);
    ended.peer.close(1000, true);
    await expect(other.transport.write("[1]")).rejects.toBeInstanceOf(NotTransmittedError);
  });

  it("leaves the outcome unknown when the socket fails to write it", async () => {
    const socket = fake({
      sendWithCompletion: (text, done) => queueMicrotask(() => done(new Error("secret-xyz"))),
    });
    const error: unknown = await bridge(socket)
      .transport.write("[1]")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotTransmittedError);
  });

  it("carries nothing of the runtime", async () => {
    const throwing = fake({
      send: () => {
        throw new Error("secret-xyz");
      },
    });
    const failing = fake({ sendWithCompletion: (text, done) => done(new Error("secret-xyz")) });
    for (const socket of [throwing, failing]) {
      const error: unknown = await bridge(socket)
        .transport.write("[1]")
        .catch((e: unknown) => e);
      const chain: unknown[] = [];
      for (let next = error; next instanceof Error; next = next.cause) chain.push(next);
      expect(chain).toHaveLength(1);
      expect(JSON.stringify(error) + String(error)).not.toContain("secret-xyz");
    }
  });
});

describe("a write that never ends", () => {
  const stuck = (overrides: Partial<Socket> = {}) => {
    const socket: Fake = fake({
      sendWithCompletion: () => {},
      terminate: () => void (socket.terminated = true),
      ...overrides,
    });
    return socket;
  };

  it("terminates the connection at writeTimeoutMs, 30,000 by default", async () => {
    const socket = stuck();
    const { time, bounds, transport } = bridge(socket);
    transport.subscribe(listen());
    const written = transport.write("[1]").catch((e: unknown) => e);
    await time.advance(29_999);
    expect(bounds).toEqual([]);
    expect(socket.terminated).toBe(false);
    await time.advance(1);
    expect(bounds).toEqual(["write"]);
    expect(socket.terminated).toBe(true);
    expect(socket.closes).toEqual([]);
    const error = await written;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotTransmittedError);
  });

  it("is ended by the limit, once, whatever the writes pending at writeTimeoutMs", async () => {
    const socket = stuck();
    const { time, bounds, ends, transport } = bridge(socket, { writeTimeoutMs: 100 });
    transport.subscribe(listen());
    const writes = [transport.write("[1]"), transport.write("[2]")].map((write) =>
      write.then(
        () => "resolved",
        () => "rejected",
      ),
    );
    await time.advance(100);
    expect(await Promise.all(writes)).toEqual(["rejected", "rejected"]);
    expect(bounds).toEqual(["write"]);
    expect(time.pending).toBe(0);
    socket.peer.close(1006, false);
    await settle();
    expect(ends).toEqual([{ code: 1006, clean: false, initiator: "limit" }]);
  });

  it("arms nothing beyond writeTimeoutMs once written in time, or failed", async () => {
    let done: ((error?: unknown) => void) | undefined;
    const socket = stuck({ sendWithCompletion: (text, callback) => void (done = callback) });
    const { time, bounds, transport } = bridge(socket, { writeTimeoutMs: 100 });
    const written = transport.write("[1]");
    done?.();
    await written;
    const failed = transport.write("[2]").catch(() => "rejected");
    done?.(new Error("lost"));
    expect(await failed).toBe("rejected");
    expect(time.pending).toBe(0);
    await time.advance(1000);
    expect(bounds).toEqual([]);
    expect(socket.terminated).toBe(false);
  });

  it("keeps no timer of a write that ended, until the connection does", async () => {
    let done: ((error?: unknown) => void) | undefined;
    const socket = stuck({ sendWithCompletion: (text, callback) => void (done = callback) });
    const time = createVirtualTime();
    // Each timer canceled: a timer kept after its write is canceled again at the end.
    const canceled: number[] = [];
    let armed = 0;
    const transport = bridgeSocket(socket, {
      scheduler: {
        schedule(ms, task) {
          const id = (armed += 1);
          const cancel = time.scheduler.schedule(ms, task);
          return () => {
            canceled.push(id);
            cancel();
          };
        },
      },
      limits: { writeTimeoutMs: 100 },
    });
    for (const raw of ["[1]", "[2]", "[3]"]) {
      const written = transport.write(raw);
      done?.();
      await written;
    }
    socket.peer.close(1000, true);
    expect(canceled).toEqual([1, 2, 3]);
  });

  it("arms nothing beyond writeTimeoutMs once the connection ended", async () => {
    const socket = stuck();
    const { time, bounds, transport } = bridge(socket, { writeTimeoutMs: 100 });
    const written = transport.write("[1]").catch((e: unknown) => e);
    socket.peer.close(1000, true);
    expect(time.pending).toBe(0);
    await time.advance(1000);
    expect(bounds).toEqual([]);
    // Outcome unknown: the socket may have written part of the text.
    const error = await written;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotTransmittedError);
  });

  it("settles a write pending when the connection ends some other way", async () => {
    const outcomes = async (end: (socket: Fake, close: (code?: number) => void) => void) => {
      const socket = stuck();
      const time = createVirtualTime();
      const transport = bridgeSocket(socket, {
        scheduler: time.scheduler,
        limits: { writeTimeoutMs: 100 },
        closeBoundMs: 10,
      });
      const written = transport.write("[1]").catch((e: unknown) => e);
      end(socket, (code) => transport.close(code));
      await time.advance(50);
      const error = await written;
      return error instanceof Error && !(error instanceof NotTransmittedError);
    };
    // The peer closes; the session closes and the socket tells it.
    expect(await outcomes((socket) => socket.peer.close(1000, true))).toBe(true);
    expect(
      await outcomes((socket, close) => {
        close();
        socket.peer.close(1000, true);
      }),
    ).toBe(true);
    // The close bound abandons a socket without terminate.
    expect(
      await outcomes((socket, close) => {
        delete (socket as { terminate?: unknown }).terminate;
        close();
      }),
    ).toBe(true);
  });

  it("closes a socket without terminate at writeTimeoutMs with 1001, and ends it at closeBoundMs", async () => {
    const socket = stuck();
    delete (socket as { terminate?: unknown }).terminate;
    const { time, bounds, ends, transport } = bridge(socket, { writeTimeoutMs: 100 }, 50);
    const listener = listen();
    transport.subscribe(listener);
    const written = transport.write("[1]").catch((e: unknown) => e);
    await time.advance(100);
    expect(bounds).toEqual(["write"]);
    // 1006 is reserved: the wire only ever sees 1001.
    expect(socket.closes).toEqual([1001]);
    // Outcome unknown: the socket may have written part of the text.
    const error = await written;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotTransmittedError);
    await time.advance(49);
    expect(ends).toEqual([]);
    await time.advance(1);
    await settle();
    expect(ends).toEqual([{ code: 1006, clean: false, initiator: "limit" }]);
    expect(listener.told).toEqual([{ cause: undefined }]);
    expect(time.pending).toBe(0);
    // What the runtime tells afterwards is ignored.
    socket.peer.close(1001, true);
    await settle();
    expect(ends).toHaveLength(1);
    expect(listener.told).toHaveLength(1);
    expect(socket.closes).toEqual([1001]);
  });

  it("is not bounded on a socket that does not tell when it wrote", async () => {
    const socket = fake({ terminate: () => void (socket.terminated = true) });
    const { time, transport } = bridge(socket, { writeTimeoutMs: 100 });
    await transport.write("[1]");
    expect(time.pending).toBe(0);
  });
});

describe("the end of a connection", () => {
  it("is local when the session closes it, with 1000", async () => {
    const socket = fake();
    const { transport, ends } = bridge(socket);
    const listener = listen();
    transport.subscribe(listener);
    transport.close();
    transport.close();
    expect(socket.closes).toEqual([1000]);
    socket.peer.close(1000, true);
    await settle();
    expect(listener.told).toEqual([{ cause: undefined }]);
    expect(ends).toEqual([{ code: 1000, clean: true, initiator: "local" }]);
  });

  it("leaves no close bound when the socket tells its close while it closes", async () => {
    // As Bun's server socket may: the close event within `close`.
    const socket: Fake = fake({
      close(code) {
        socket.closes.push(code);
        socket.peer.close(code, true);
      },
    });
    const time = createVirtualTime();
    const transport = bridgeSocket(socket, { scheduler: time.scheduler, closeBoundMs: 100 });
    transport.subscribe(listen());
    transport.close();
    await settle();
    expect(socket.closes).toEqual([1000]);
    expect(time.pending).toBe(0);
  });

  it("is told after the session was told", async () => {
    const socket = fake();
    const order: string[] = [];
    const transport = bridgeSocket(socket, {
      scheduler: createVirtualTime().scheduler,
      ended: () => order.push("ended"),
    });
    transport.subscribe({ message: () => {}, closed: () => order.push("closed") });
    socket.peer.close(1001, true);
    await settle();
    expect(order).toEqual(["closed", "ended"]);
  });

  it("is known before the session is told, for the initiator of its end", async () => {
    const socket = fake();
    const order: unknown[] = [];
    const transport = bridgeSocket(socket, {
      scheduler: createVirtualTime().scheduler,
      limits: { maxFrameBytes: 1 },
      closing: (end) => order.push(end),
    });
    transport.subscribe({ message: () => {}, closed: () => order.push("closed") });
    socket.peer.text("too long");
    socket.peer.close(1005, true);
    await settle();
    expect(order).toEqual([{ code: 1009, clean: true, initiator: "limit" }, "closed"]);
  });

  // #263: a limit close waits for the peer no longer than a local close.
  const unanswered = [
    { bound: "frame-bytes", code: 1009, refuse: (socket: Fake) => socket.peer.text("[é]") },
    { bound: "binary-frame", code: 1003, refuse: (socket: Fake) => socket.peer.binary() },
  ] as const;

  it.each(unanswered)(
    "terminates at closeBoundMs a peer that does not answer its $code close",
    async ({ bound, code, refuse }) => {
      const socket = fake({ terminate: () => void (socket.terminated = true) });
      const { time, bounds, ends, transport } = bridge(socket, { maxFrameBytes: 3 }, 50);
      const listener = listen();
      transport.subscribe(listener);
      refuse(socket);
      expect(socket.closes).toEqual([code]);
      expect(bounds).toEqual([bound]);
      await time.advance(49);
      expect(socket.terminated).toBe(false);
      await time.advance(1);
      expect(socket.terminated).toBe(true);
      expect(time.pending).toBe(0);
      socket.peer.close(1006, false);
      await settle();
      expect(ends).toEqual([{ code, clean: false, initiator: "limit" }]);
      expect(listener.told).toEqual([{ cause: undefined }]);
    },
  );

  it.each(unanswered)(
    "ends at closeBoundMs a socket without terminate whose peer does not answer its $code close",
    async ({ bound, code, refuse }) => {
      const socket = fake();
      const { time, bounds, ends, transport } = bridge(socket, { maxFrameBytes: 3 }, 50);
      const listener = listen();
      transport.subscribe(listener);
      refuse(socket);
      expect(socket.closes).toEqual([code]);
      expect(bounds).toEqual([bound]);
      await time.advance(49);
      expect(ends).toEqual([]);
      await time.advance(1);
      await settle();
      expect(ends).toEqual([{ code: 1006, clean: false, initiator: "limit" }]);
      expect(listener.told).toEqual([{ cause: undefined }]);
      expect(time.pending).toBe(0);
      // What the runtime tells afterwards is ignored, and closing again sends nothing.
      socket.peer.close(code, true);
      transport.close();
      await settle();
      expect(ends).toHaveLength(1);
      expect(listener.told).toHaveLength(1);
      expect(socket.closes).toEqual([code]);
    },
  );

  it.each(unanswered)(
    "stops the close bound when the peer answers its $code close in time",
    async ({ bound, code, refuse }) => {
      const socket = fake({ terminate: () => void (socket.terminated = true) });
      const { time, bounds, ends, transport } = bridge(socket, { maxFrameBytes: 3 }, 50);
      const listener = listen();
      transport.subscribe(listener);
      refuse(socket);
      expect(bounds).toEqual([bound]);
      await time.advance(49);
      socket.peer.close(code, true);
      await settle();
      expect(ends).toEqual([{ code, clean: true, initiator: "limit" }]);
      expect(socket.terminated).toBe(false);
      expect(time.pending).toBe(0);
      await time.advance(1);
      await settle();
      expect(ends).toHaveLength(1);
      expect(listener.told).toEqual([{ cause: undefined }]);
      expect(socket.terminated).toBe(false);
    },
  );
});

describe("the keepalive", () => {
  const pinging = () => {
    const socket = fake({
      ping: () => void (socket.pings += 1),
      terminate: () => void (socket.terminated = true),
    });
    return socket;
  };

  it("pings at each interval, and terminates without a pong in time", async () => {
    const socket = pinging();
    const { time, ends, transport } = bridge(socket, { pingIntervalMs: 100, pongTimeoutMs: 30 });
    transport.subscribe(listen());
    await time.advance(100);
    expect(socket.pings).toBe(1);
    await time.advance(29);
    socket.peer.pong();
    await time.advance(71);
    expect(socket.pings).toBe(2);
    expect(socket.terminated).toBe(false);
    await time.advance(30);
    expect(socket.terminated).toBe(true);
    socket.peer.close(1006, false);
    await settle();
    expect(ends).toEqual([{ code: 1006, clean: false, initiator: "network" }]);
    expect(time.pending).toBe(0);
  });

  it("closes a socket without terminate with 1001 without a pong, and ends it at closeBoundMs", async () => {
    const socket = fake({ ping: () => void (socket.pings += 1) });
    const limits = { pingIntervalMs: 100, pongTimeoutMs: 30 };
    const { time, ends, transport } = bridge(socket, limits, 50);
    const listener = listen();
    transport.subscribe(listener);
    await time.advance(130);
    // 1006 is reserved: the wire only ever sees 1001.
    expect(socket.closes).toEqual([1001]);
    await time.advance(49);
    expect(ends).toEqual([]);
    await time.advance(1);
    await settle();
    expect(ends).toEqual([{ code: 1006, clean: false, initiator: "network" }]);
    expect(listener.told).toEqual([{ cause: undefined }]);
    expect(time.pending).toBe(0);
    // What the runtime tells afterwards is ignored, and closing again sends nothing.
    socket.peer.close(1001, true);
    transport.close();
    await settle();
    expect(ends).toHaveLength(1);
    expect(listener.told).toHaveLength(1);
    expect(socket.closes).toEqual([1001]);
    expect(socket.pings).toBe(1);
  });

  it("leaves no bound once the runtime closes a socket without terminate in time", async () => {
    const socket = fake({ ping: () => void (socket.pings += 1) });
    const limits = { pingIntervalMs: 100, pongTimeoutMs: 30 };
    const { time, ends, transport } = bridge(socket, limits, 50);
    transport.subscribe(listen());
    await time.advance(130);
    socket.peer.close(1001, true);
    expect(time.pending).toBe(0);
    await settle();
    expect(ends).toEqual([{ code: 1006, clean: true, initiator: "network" }]);
  });

  it("pings every 30 s by default, and waits 10 s for a pong", async () => {
    const socket = pinging();
    const { time } = bridge(socket);
    await time.advance(29_999);
    expect(socket.pings).toBe(0);
    await time.advance(1);
    expect(socket.pings).toBe(1);
    await time.advance(9_999);
    expect(socket.terminated).toBe(false);
    await time.advance(1);
    expect(socket.terminated).toBe(true);
  });

  it("is off with an interval of 0, or a socket that cannot ping", async () => {
    const socket = pinging();
    const off = bridge(socket, { pingIntervalMs: 0 });
    expect(off.time.pending).toBe(0);
    const whatwg = bridge(fake());
    expect(whatwg.time.pending).toBe(0);
  });

  it("leaves no timer once the connection ends", async () => {
    const socket = pinging();
    const { time, transport } = bridge(socket, { pingIntervalMs: 100, pongTimeoutMs: 30 });
    await time.advance(100);
    expect(time.pending).toBe(2);
    transport.close();
    expect(time.pending).toBe(0);
    socket.peer.close(1000, true);
    expect(time.pending).toBe(0);
  });
});
