// The Lab (#32) over fake adapters on virtual time: the handshake outcomes, the
// socket events and the close paths that real sockets on the loopback do not
// produce on demand.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vite-plus/test";

import { connectLab, listenLab } from "../src/lab/index.js";
import type { ConnectLabOptions, LabConnection, LabFrame } from "../src/lab/index.js";
import { labConnection } from "../src/lab/connection.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { ServerAdapter, UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type {
  AcceptedSocket,
  ClientSocket,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";
import { clientSocket, fakeClient } from "./websocket-fake-client.js";

const url = "ws://127.0.0.1/LAB1";

/** A socket whose events the test raises, and whose close the peer never answers. */
function rawSocket(options: { readonly send?: () => void; readonly close?: () => void } = {}) {
  let listener!: SocketListener;
  const calls: string[] = [];
  const socket: AcceptedSocket & ClientSocket = {
    readyState: 1,
    protocol: "ocpp1.6",
    connection: { path: "/LAB1", header: () => undefined },
    send: options.send ?? ((text) => void calls.push(`send ${text}`)),
    close: options.close ?? ((code) => void calls.push(`close ${code}`)),
    terminate: () => void calls.push("terminate"),
    listen: (next) => void (listener = next),
  };
  return { socket, calls, peer: () => listener };
}

function lab(
  socket: AcceptedSocket,
  closeBoundMs = 100,
  { limits, onFrame }: Pick<ConnectLabOptions, "limits" | "onFrame"> = {},
) {
  const time = createVirtualTime();
  const ports = {
    clock: time.clock,
    scheduler: time.scheduler,
    ids: { next: () => "x" },
    closeBoundMs,
  };
  return { time, connection: labConnection(socket, "ocpp1.6", ports, limits, onFrame) };
}

describe("connectLab", () => {
  it("throws on a malformed option", () => {
    const { client } = fakeClient();
    expect(() => connectLab({ url: 7 as never, client, protocols: [] })).toThrow(TypeError);
    expect(() => connectLab({ url, client, protocols: [], handshakeTimeoutMs: 0 })).toThrow(
      TypeError,
    );
    expect(() => connectLab({ url, client, protocols: "ocpp1.6" as never })).toThrow(TypeError);
    expect(() => connectLab({ url, client, protocols: [], onFrame: 7 as never })).toThrow(
      TypeError,
    );
    expect(() => connectLab({ url, client, protocols: [], open: { tls: {} as never } })).toThrow(
      TypeError,
    );
  });

  it("makes no I/O on a signal already aborted", async () => {
    const { client, opened } = fakeClient();
    const signal = AbortSignal.abort();
    expect(await connectLab({ url, client, protocols: [], signal })).toEqual({
      ok: false,
      error: { kind: "aborted" },
    });
    expect(opened).toEqual([]);
  });

  it("aborts the handshake on the signal, and closes a socket that opens after", async () => {
    const { client, opened } = fakeClient();
    const controller = new AbortController();
    const pending = connectLab({ url, client, protocols: ["x"], signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ ok: false, error: { kind: "aborted" } });
    expect(opened[0]?.aborted).toBe(true);
    const late = clientSocket("x");
    opened[0]?.done({ kind: "open", socket: late.socket });
    opened[0]?.done({ kind: "network" });
    expect(late.closes).toEqual([1000]);
  });

  it("times out on its scheduler", async () => {
    const { client, opened } = fakeClient();
    const time = createVirtualTime();
    const pending = connectLab({
      url,
      client,
      protocols: [],
      handshakeTimeoutMs: 50,
      clock: time.clock,
      scheduler: time.scheduler,
    });
    await time.advance(50);
    expect(await pending).toEqual({ ok: false, error: { kind: "timeout" } });
    expect(opened[0]?.aborted).toBe(true);
  });

  it.each([
    [{ kind: "tls", reason: "certificate" } as const, { kind: "tls", reason: "certificate" }],
    [{ kind: "upgraded", selected: "x" } as const, { kind: "subprotocol", selected: "x" }],
    [{ kind: "upgraded", selected: undefined } as const, { kind: "subprotocol" }],
    [{ kind: "network" } as const, { kind: "network" }],
    [{ kind: "network", reason: "reset" } as const, { kind: "network", reason: "reset" }],
  ])("resolves %o as %o", async (outcome, error) => {
    const { client, opened } = fakeClient();
    const pending = connectLab({ url, client, protocols: [] });
    opened[0]?.done(outcome);
    expect(await pending).toEqual({ ok: false, error });
  });

  it("resolves a network failure when the adapter throws", async () => {
    const client = {
      open: () => {
        throw new Error("adapter");
      },
    };
    expect(await connectLab({ url, client, protocols: [] })).toEqual({
      ok: false,
      error: { kind: "network" },
    });
  });
});

describe("listenLab", () => {
  function server() {
    let upgrade!: (request: UpgradeRequest) => void;
    const adapter: ServerAdapter = {
      listen: (next) => {
        upgrade = next;
        return () => {};
      },
    };
    return { adapter, request: (request: UpgradeRequest) => upgrade(request) };
  }

  it("throws on a malformed option", () => {
    const { adapter } = server();
    const onConnection = () => {};
    expect(() => listenLab({ server: adapter, onConnection, closeTimeoutMs: 0 })).toThrow(
      TypeError,
    );
    expect(() => listenLab({ server: adapter, onConnection, onFrame: 7 as never })).toThrow(
      TypeError,
    );
    expect(() => listenLab({ server: adapter, onConnection, upgrade: 7 as never })).toThrow(
      TypeError,
    );
  });

  it("selects no subprotocol by default when none is offered, and skips a lost socket", () => {
    const { adapter, request } = server();
    const given: LabConnection[] = [];
    listenLab({ server: adapter, onConnection: (connection) => void given.push(connection) });
    const selected: (string | undefined)[] = [];
    const { socket } = rawSocket();
    for (const lost of [true, false]) {
      request({
        connection: socket.connection,
        protocols: [],
        accept: (protocol, done) => {
          selected.push(protocol);
          done(lost ? undefined : socket);
        },
        refuse: () => {},
        abort: () => {},
      });
    }
    expect(selected).toEqual([undefined, undefined]);
    expect(given.map(({ protocol }) => protocol)).toEqual([""]);
  });
});

describe("a Lab connection", () => {
  it("captures binary and oversized frames, and ignores what comes after its end", async () => {
    const { socket, peer } = rawSocket();
    const { connection } = lab(socket);
    peer().binary();
    peer().oversized();
    peer().error();
    peer().pong();
    peer().close(1006, false);
    peer().close(1000, true);
    peer().text("late");
    expect(connection.frames().map(({ kind }) => kind)).toEqual(["binary", "oversized"]);
    expect(await connection.closed).toEqual({ code: 1006, clean: false });
    expect(await connection.next({ timeoutMs: 10, after: 2 })).toEqual({
      ok: false,
      error: { kind: "closed", code: 1006, clean: false },
    });
  });

  it("tells every frame, both ways, even those that its capture does not keep", () => {
    const { socket, peer } = rawSocket();
    const told: LabFrame[] = [];
    const { connection } = lab(socket, 100, {
      limits: { maxCapturedFrames: 1, maxCapturedBytes: 4 },
      onFrame: (frame) => void told.push(frame),
    });
    connection.sendText("a");
    peer().text("longer than the capture");
    peer().binary();
    peer().oversized();
    expect(
      told.map(({ sequence, direction, kind, text }) => [sequence, direction, kind, text]),
    ).toEqual([
      [1, "sent", "text", "a"],
      [2, "received", "text", "longer than the capture"],
      [3, "received", "binary", undefined],
      [4, "received", "oversized", undefined],
    ]);
    expect(connection.frames()).toEqual([told[3]]);
  });

  it("dates a frame with the wall clock of its clock, or of the system without one", async () => {
    const { socket, peer } = rawSocket();
    const { time, connection } = lab(socket);
    await time.advance(1500);
    peer().text("a");
    expect(connection.frames()[0]).toMatchObject({
      at: 1500,
      timestamp: "1970-01-01T00:00:01.500Z",
    });
    const faulty = labConnection(
      rawSocket().socket,
      "",
      {
        clock: { now: () => 7, date: () => new Date(Number.NaN) },
        scheduler: time.scheduler,
        ids: { next: () => "x" },
        closeBoundMs: 1,
      },
      undefined,
    );
    const sent = faulty.sendText("b");
    expect(sent.ok && Date.parse(sent.value.timestamp)).toBeGreaterThan(Date.UTC(2026, 0));
  });

  it("goes on without a listener that throws or rejects", async () => {
    for (const onFrame of [
      () => {
        throw new Error("the listener");
      },
      () => Promise.reject(new Error("the listener")),
    ]) {
      const { socket, calls, peer } = rawSocket();
      const { connection } = lab(socket, 100, { onFrame });
      const pending = connection.next({ timeoutMs: 10 });
      peer().text("a");
      expect((await pending).ok).toBe(true);
      expect(connection.sendText("b").ok).toBe(true);
      expect(calls).toEqual(["send b"]);
    }
  });

  it("never enters its listener again, and tells what it sends after the frame", () => {
    const { socket, peer } = rawSocket();
    const steps: string[] = [];
    const { connection } = lab(socket, 100, {
      onFrame: ({ text }) => {
        steps.push(`start ${text}`);
        if (text === "a") connection.sendText("answer");
        steps.push(`end ${text}`);
      },
    });
    peer().text("a");
    expect(steps).toEqual(["start a", "end a", "start answer", "end answer"]);
  });

  it("settles a wait with the frame that came, whatever its listener does then", async () => {
    // One adapter closes at once, the other has the next frame at once.
    const reactions: ((peer: ReturnType<ReturnType<typeof rawSocket>["peer"]>) => void)[] = [
      (peer) => peer.close(1000, true),
      (peer) => peer.text("b"),
    ];
    for (const react of reactions) {
      const { socket, peer } = rawSocket();
      const told: (string | undefined)[] = [];
      const { connection } = lab(socket, 100, {
        onFrame: ({ text }) => {
          told.push(text);
          if (text === "a") react(peer());
        },
      });
      const next = connection.next({ timeoutMs: 10, after: 0 });
      const silence = connection.expectSilence({ timeoutMs: 10, after: 0 });
      peer().text("a");
      expect(await next).toMatchObject({ ok: true, value: { sequence: 1, text: "a" } });
      expect(await silence).toMatchObject({
        ok: false,
        error: { kind: "frame", frame: { sequence: 1 } },
      });
      expect(told[0]).toBe("a");
    }
  });

  it("tells the frames in order when a predicate sends", () => {
    const { socket, peer } = rawSocket();
    const told: unknown[] = [];
    const { connection } = lab(socket, 100, { onFrame: ({ text }) => void told.push(text) });
    const match = () => connection.sendText("from the predicate").ok;
    void connection.next({ timeoutMs: 10, match });
    peer().text("a");
    expect(told).toEqual(["a", "from the predicate"]);
  });

  it("gives a pending wait only a frame that matches", async () => {
    const { socket, peer } = rawSocket();
    const { connection } = lab(socket);
    const pending = connection.next({ timeoutMs: 10, match: ({ text }) => text === "b" });
    peer().text("a");
    peer().text("b");
    const found = await pending;
    expect(found.ok && found.value).toMatchObject({ sequence: 2, text: "b" });
  });

  it("finds the reply to an id of any type, compared as JSON", async () => {
    const { socket, peer } = rawSocket();
    const { time, connection } = lab(socket);
    const texts = [
      "{}",
      "[3]",
      '[2,7,"Heartbeat",{}]',
      '[3,"7",{}]',
      "[3,7,{}]",
      '[4,null,"FormationViolation","",{}]',
      '[3,{"b":1,"a":[2]},{}]',
      '[3,"x",{}]',
    ];
    for (const text of texts) peer().text(text);
    const reply = async (id: unknown) => {
      const found = await connection.awaitReply(id, { timeoutMs: 10, after: 0 });
      return found.ok ? found.value.text : found.error.kind;
    };
    expect(await reply(7)).toBe("[3,7,{}]");
    expect(await reply("7")).toBe('[3,"7",{}]');
    expect(await reply("x")).toBe('[3,"x",{}]');
    expect(await reply(null)).toBe(texts[5]);
    // Sent as `null`.
    expect(await reply(Number.NaN)).toBe(texts[5]);
    expect(await reply({ a: [2], b: 1 })).toBe(texts[6]);
    const missing = reply(8);
    await time.advance(10);
    expect(await missing).toBe("timeout");
  });

  it("compares an id that serializes itself as it was sent", async () => {
    const { socket, peer } = rawSocket();
    const { connection } = lab(socket);
    // `JSON.stringify` gives the index of the member: 1 in a frame.
    const id = { toJSON: (key: string) => `id ${key}` };
    const sent = connection.sendCall("Heartbeat", {}, { messageId: id });
    const value = sent.ok ? sent.value.message.value[1] : undefined;
    expect(value).toBe("id 1");
    peer().text(JSON.stringify([3, value, {}]));
    for (const awaited of [id, value]) {
      const reply = await connection.awaitReply(awaited, { timeoutMs: 10, after: 0 });
      expect(reply).toMatchObject({ ok: true, value: { text: '[3,"id 1",{}]' } });
    }
  });

  it("takes neither the lack of an id nor what JSON cannot carry for one", async () => {
    const { connection } = lab(rawSocket().socket);
    const sent = connection.sendCall("Heartbeat", {}, { messageId: 7 });
    const id = sent.ok ? sent.value.message.messageId : "";
    expect(id).toBeUndefined();
    await expect(connection.awaitReply(id, { timeoutMs: 10 })).rejects.toThrow(TypeError);
    await expect(connection.awaitReply(7n, { timeoutMs: 10 })).rejects.toThrow(TypeError);
  });

  it("does not count a binary frame against the captured bytes", () => {
    const { socket, peer } = rawSocket();
    const time = createVirtualTime();
    const ports = {
      clock: time.clock,
      scheduler: time.scheduler,
      ids: { next: () => "x" },
      closeBoundMs: 1,
    };
    const connection = labConnection(socket, "", ports, { maxCapturedBytes: 1 });
    peer().binary();
    peer().text("a");
    expect(connection.frames().map(({ kind }) => kind)).toEqual(["binary", "text"]);
    // Larger than the bound alone: lost, with every frame before it.
    peer().text("ab");
    expect(connection.frames()).toEqual([]);
    expect(connection.lost()).toEqual({ sent: 0, received: 3, through: 3, receivedThrough: 3 });
  });

  it("evicts the oldest frames by bytes, both directions, and counts each", () => {
    const { socket, peer } = rawSocket();
    const time = createVirtualTime();
    const ports = {
      clock: time.clock,
      scheduler: time.scheduler,
      ids: { next: () => "x" },
      closeBoundMs: 1,
    };
    const connection = labConnection(socket, "", ports, { maxCapturedBytes: 4 });
    connection.sendText("ab");
    peer().text("cd");
    peer().text("e");
    expect(connection.frames().map(({ text }) => text)).toEqual(["cd", "e"]);
    for (let index = 0; index < 200; index += 1) connection.sendText("f");
    expect(connection.frames().map(({ text }) => text)).toEqual(["f", "f", "f", "f"]);
    expect(connection.lost()).toEqual({ sent: 197, received: 2, through: 199, receivedThrough: 3 });
    expect(connection.frames().map(({ sequence }) => sequence)).toEqual([200, 201, 202, 203]);
  });

  it("reads and freezes a message nested deeper than the call stack would allow", () => {
    const { socket, peer } = rawSocket();
    const { connection } = lab(socket);
    const depth = 200_000;
    peer().text("[".repeat(depth) + "]".repeat(depth));
    const [frame] = connection.frames();
    expect(frame?.message?.messageType).toEqual(expect.any(Array));
    expect(Object.isFrozen(frame?.message?.value[0])).toBe(true);
  });

  it("references an evicted frame no more, before any compaction", async () => {
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    const { socket } = rawSocket();
    const limited = labConnection(
      socket,
      "",
      {
        clock: { now: () => 0, date: () => new Date(0) },
        scheduler: { schedule: () => () => {} },
        ids: { next: () => "x" },
        closeBoundMs: 1,
      },
      { maxCapturedFrames: 1 },
    );
    // In a function of its own, so that no binding of the test holds the frame.
    const evicted = (() => {
      const sent = limited.sendText("x".repeat(1024));
      return new WeakRef(sent.ok ? sent.value : {});
    })();
    // Fewer evictions than a compaction needs: only the release frees it.
    for (let index = 0; index < 10; index += 1) limited.sendText("y");
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    expect(evicted.deref()).toBeUndefined();
    expect(limited.lost().sent).toBe(10);
  });

  it("gives a frame to a wait in flight even when the capture then loses it", async () => {
    const { socket, peer } = rawSocket();
    const time = createVirtualTime();
    const ports = {
      clock: time.clock,
      scheduler: time.scheduler,
      ids: { next: () => "x" },
      closeBoundMs: 1,
    };
    const connection = labConnection(socket, "", ports, { maxCapturedFrames: 1 });
    const pending = connection.next({ timeoutMs: 10, match: ({ text }) => text === "a" });
    peer().text("a");
    peer().text("b");
    const found = await pending;
    expect(found.ok && found.value.text).toBe("a");
    expect(connection.lost().received).toBe(1);
  });

  it("rejects only the wait whose predicate throws, and clears its timer", async () => {
    const { socket, peer } = rawSocket();
    const { time, connection } = lab(socket);
    const failing = connection.next({
      timeoutMs: 10,
      match: () => {
        throw new Error("predicate");
      },
    });
    const other = connection.next({ timeoutMs: 10 });
    peer().text("a");
    await expect(failing).rejects.toThrow("predicate");
    expect((await other).ok).toBe(true);
    expect(time.pending).toBe(0);
    // One that throws on a frame already kept rejects at the call.
    await expect(
      connection.next({
        timeoutMs: 10,
        after: 0,
        match: () => {
          throw new Error("kept");
        },
      }),
    ).rejects.toThrow("kept");
    await expect(connection.next({ timeoutMs: 10, match: 7 as never })).rejects.toThrow(TypeError);
  });

  it("refuses a text that is no string, and reports a send the runtime refused", () => {
    const { socket } = rawSocket({
      send: () => {
        throw new Error("full");
      },
    });
    const { connection } = lab(socket);
    expect(() => connection.sendText(7 as never)).toThrow(TypeError);
    expect(connection.sendText("a")).toEqual({ ok: false, error: { kind: "not-sent" } });
    expect(connection.frames()).toEqual([]);
  });

  it("terminates a socket whose close throws, or whose close is not answered", async () => {
    const throwing = rawSocket({
      close: () => {
        throw new Error("close");
      },
    });
    void lab(throwing.socket).connection.close();
    expect(throwing.calls).toEqual(["terminate"]);

    const silent = rawSocket();
    const { time, connection } = lab(silent.socket, 100);
    void connection.close(4001);
    await time.advance(99);
    expect(silent.calls).toEqual(["close 4001"]);
    await time.advance(1);
    expect(silent.calls).toEqual(["close 4001", "terminate"]);
  });

  it("sends no close once the connection ended", async () => {
    const { socket, calls, peer } = rawSocket();
    const { connection } = lab(socket);
    peer().close(1001, true);
    expect(await connection.close()).toEqual({ code: 1001, clean: true });
    expect(calls).toEqual([]);
  });
});
