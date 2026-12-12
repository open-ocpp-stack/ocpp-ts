// The fault plan of `/testing` (#33, ADR 0018) over fake sockets on virtual
// time: each action in each direction, the evidence it leaves, and what the
// end of a connection does to frames still delayed or held.
import { describe, expect, it } from "vite-plus/test";

import { createFaultyClient, createFaultyServer, createVirtualTime } from "../src/testing/index.js";
import type { FaultAction, FaultPlan } from "../src/testing/index.js";
import type { ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { UpgradeRequest } from "../src/transports/websocket/core/server.js";
import type {
  AcceptedSocket,
  ClientSocket,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";

/** A socket that records what is written to it, and whose peer the test plays. */
function fakeSocket(options: { readonly completion?: boolean } = {}) {
  const written: string[] = [];
  const closes: number[] = [];
  const completed: string[] = [];
  let listener!: SocketListener;
  const socket: ClientSocket & AcceptedSocket = {
    readyState: 1,
    protocol: "ocpp1.6",
    connection: { path: "/CP1", header: () => undefined },
    bufferedAmount: 7,
    send: (text) => void written.push(text),
    ...(options.completion === true && {
      sendWithCompletion: (text: string, done: (error?: unknown) => void) => {
        written.push(text);
        completed.push(text);
        done();
      },
    }),
    close(code) {
      closes.push(code);
      (socket as { readyState: number }).readyState = 3;
      listener.close(code, true);
    },
    ping: () => void written.push("ping"),
    terminate: () => void closes.push(-1),
    listen: (next) => void (listener = next),
  };
  return { socket, written, closes, completed, peer: () => listener };
}

/** Opens one connection through a faulty client, and gives what the core saw. */
function station(plan: FaultPlan, options: { readonly completion?: boolean } = {}) {
  const time = createVirtualTime();
  const fake = fakeSocket(options);
  const { client, trace } = createFaultyClient(
    {
      open: (_url, _protocols, _limits, done) => (
        done({ kind: "open", socket: fake.socket }),
        () => {}
      ),
    },
    { plan, clock: time.clock, scheduler: time.scheduler },
  );
  let outcome!: ClientOutcome;
  client.open(
    "ws://x/CP1",
    ["ocpp1.6"],
    { maxFrameBytes: 1000 },
    (value) => void (outcome = value),
  );
  if (outcome.kind !== "open") throw new Error("not open");
  const core: string[] = [];
  const closed: number[] = [];
  const wrapped = outcome.socket;
  wrapped.listen({
    text: (data) => void core.push(data),
    binary: () => void core.push("binary"),
    oversized: () => void core.push("oversized"),
    close: (code) => void closed.push(code),
    error: () => void core.push("error"),
    pong: () => void core.push("pong"),
  });
  return { time, fake, trace, wrapped, core, closed };
}

const by =
  (action: FaultAction): FaultPlan =>
  () =>
    action;

describe("a faulty client", () => {
  it("delivers as is, and keeps the socket's own members", () => {
    const { fake, wrapped, core, trace } = station(by({ kind: "deliver" }));
    wrapped.send("a");
    fake.peer().text("b");
    fake.peer().binary();
    fake.peer().pong();
    wrapped.ping?.();
    expect(fake.written).toEqual(["a", "ping"]);
    expect(core).toEqual(["b", "binary", "pong"]);
    expect(wrapped.protocol).toBe("ocpp1.6");
    expect(wrapped.bufferedAmount).toBe(7);
    expect(trace.records().map((record) => [record.type, record.direction])).toEqual([
      ["decision", "sent"],
      ["delivery", "sent"],
      ["decision", "received"],
      ["delivery", "received"],
    ]);
    expect(trace.lost()).toBe(0);
  });

  it("drops a frame in each direction, and records no delivery for it", () => {
    const { fake, wrapped, core, trace } = station(by({ kind: "drop" }));
    wrapped.send("a");
    fake.peer().text("b");
    expect(fake.written).toEqual([]);
    expect(core).toEqual([]);
    expect(trace.records().every((record) => record.type === "decision")).toBe(true);
  });

  it("delays a frame on the scheduler, and lets a later one overtake it", async () => {
    const { time, fake, core } = station(({ index }) =>
      index === 0 ? { kind: "delay", ms: 100 } : { kind: "deliver" },
    );
    fake.peer().text("first");
    fake.peer().text("second");
    expect(core).toEqual(["second"]);
    await time.advance(100);
    expect(core).toEqual(["second", "first"]);
  });

  it("duplicates a frame at once or later", async () => {
    const now = station(by({ kind: "duplicate", copies: 2 }));
    now.wrapped.send("a");
    expect(now.fake.written).toEqual(["a", "a", "a"]);
    const later = station(by({ kind: "duplicate", ms: 50 }));
    later.fake.peer().text("b");
    expect(later.core).toEqual(["b"]);
    await later.time.advance(50);
    expect(later.core).toEqual(["b", "b"]);
  });

  it("reorders by holding frames and releasing them before, after or reversed", () => {
    const cases: [FaultAction, string[]][] = [
      [{ kind: "release" }, ["0", "1", "2"]],
      [{ kind: "release", held: "after" }, ["2", "0", "1"]],
      [{ kind: "release", reverse: true }, ["1", "0", "2"]],
    ];
    for (const [release, expected] of cases) {
      const { fake, core } = station(({ index }) => (index < 2 ? { kind: "hold" } : release));
      for (const text of ["0", "1", "2"]) fake.peer().text(text);
      expect(core).toEqual(expected);
    }
  });

  it("holds per direction", () => {
    const { fake, wrapped, core } = station(({ direction }) =>
      direction === "sent" ? { kind: "hold" } : { kind: "release" },
    );
    wrapped.send("a");
    fake.peer().text("b");
    expect(fake.written).toEqual([]);
    expect(core).toEqual(["b"]);
  });

  it("rewrites a frame, and records both texts", () => {
    const { fake, core, trace } = station(by({ kind: "rewrite", text: "[2," }));
    fake.peer().text('[3,"1",{}]');
    expect(core).toEqual(["[2,"]);
    expect(trace.records()).toMatchObject([
      { type: "decision", text: '[3,"1",{}]', action: { kind: "rewrite" } },
      { type: "delivery", text: "[2," },
    ]);
  });

  it("closes after a frame, or instead of it", () => {
    const after = station(by({ kind: "close", code: 4000 }));
    after.fake.peer().text("a");
    expect(after.core).toEqual(["a"]);
    expect(after.fake.closes).toEqual([4000]);
    const instead = station(by({ kind: "close", deliver: false }));
    instead.wrapped.send("a");
    expect(instead.fake.written).toEqual([]);
    expect(instead.fake.closes).toEqual([1000]);
  });

  it("never delivers a frame still delayed or held when the connection ends", async () => {
    const { time, fake, core, closed, trace } = station(({ index }) =>
      index === 0 ? { kind: "delay", ms: 100 } : { kind: "hold" },
    );
    fake.peer().text("late");
    fake.peer().text("held");
    fake.peer().close(1006, false);
    await time.advance(100);
    expect(core).toEqual([]);
    expect(closed).toEqual([1006]);
    expect(
      trace
        .records()
        .filter((record) => record.type === "undelivered")
        .map((record) => record.index),
    ).toEqual([0, 1]);
  });

  it("closes with 1011 on a plan that throws or answers no action, and delivers nothing", () => {
    for (const plan of [
      () => {
        throw new Error("broken");
      },
      () => ({ kind: "explode" }) as never,
      () => ({ kind: "delay", ms: -1 }) as never,
      () => ({ kind: "close", code: 1006 }) as never,
      () => ({ kind: "duplicate", copies: 0 }) as never,
      () => ({ kind: "release", held: "middle" }) as never,
      () => ({ kind: "rewrite", text: 7 }) as never,
    ] as FaultPlan[]) {
      const { fake, core, trace } = station(plan);
      fake.peer().text("a");
      expect(core).toEqual([]);
      expect(fake.closes).toEqual([1011]);
      expect(trace.records()[0]).toMatchObject({ type: "plan-error" });
    }
  });

  it("completes a write the plan took, and hands the completion to the first text sent", () => {
    const dropped = station(by({ kind: "drop" }), { completion: true });
    const done: unknown[] = [];
    dropped.wrapped.sendWithCompletion!("a", (error) => void done.push(error ?? "done"));
    expect(done).toEqual(["done"]);
    expect(dropped.fake.written).toEqual([]);
    const repeated = station(by({ kind: "duplicate" }), { completion: true });
    repeated.wrapped.sendWithCompletion!("b", () => {});
    expect(repeated.fake.completed).toEqual(["b"]);
    expect(repeated.fake.written).toEqual(["b", "b"]);
  });

  it("passes a frame written to a closed socket to the socket, unplanned", () => {
    let planned = 0;
    const { fake, wrapped } = station(() => {
      planned += 1;
      return { kind: "deliver" };
    });
    wrapped.close(1000);
    wrapped.send("after");
    expect(planned).toBe(0);
    expect(fake.written).toEqual(["after"]);
  });

  it("forwards the socket's other events and members, and leaves out what it lacks", () => {
    const { fake, wrapped, core } = station(by({ kind: "deliver" }));
    fake.peer().oversized();
    fake.peer().error();
    wrapped.terminate?.();
    expect(core).toEqual(["oversized", "error"]);
    expect(fake.closes).toEqual([-1]);
    const bare: ClientSocket = {
      readyState: 1,
      protocol: "",
      send: () => {},
      close: () => {},
      listen: () => {},
    };
    let opened!: ClientSocket;
    createFaultyClient(
      { open: (_u, _p, _l, done) => (done({ kind: "open", socket: bare }), () => {}) },
      { plan: by({ kind: "deliver" }) },
    ).client.open("ws://x", [], { maxFrameBytes: 1 }, (outcome) => {
      if (outcome.kind === "open") opened = outcome.socket;
    });
    expect("bufferedAmount" in opened).toBe(false);
    expect(opened.ping).toBeUndefined();
    expect(opened.terminate).toBeUndefined();
    expect(opened.sendWithCompletion).toBeUndefined();
  });

  it("does not hand a delayed write to a socket that started closing", async () => {
    const { time, fake, wrapped, trace } = station(by({ kind: "delay", ms: 10 }));
    wrapped.send("a");
    (fake.socket as { readyState: number }).readyState = 2;
    await time.advance(10);
    expect(fake.written).toEqual([]);
    expect(trace.records().at(-1)).toMatchObject({
      type: "undelivered",
      direction: "sent",
      index: 0,
    });
  });

  it("closes nothing again once the connection ended", () => {
    const closing = station(by({ kind: "close", code: 4001 }));
    closing.fake.peer().close(1006, false);
    closing.fake.peer().close(1006, false);
    closing.fake.peer().text("late");
    expect(closing.fake.closes).toEqual([]);
    expect(closing.trace.records().at(-1)).toMatchObject({
      type: "undelivered",
      direction: "received",
    });
    const broken = station(() => null as never);
    broken.fake.peer().close(1006, false);
    broken.fake.peer().text("late");
    expect(broken.fake.closes).toEqual([]);
    expect(broken.trace.records().at(-1)).toMatchObject({ type: "plan-error" });
  });

  it("passes a completed write on a closed socket to the socket, unplanned", () => {
    const { fake, wrapped } = station(by({ kind: "drop" }), { completion: true });
    (fake.socket as { readyState: number }).readyState = 3;
    const done: unknown[] = [];
    wrapped.sendWithCompletion!("a", () => void done.push("done"));
    expect(fake.completed).toEqual(["a"]);
    expect(done).toEqual(["done"]);
  });

  it("bounds its records and counts what it evicted", () => {
    const time = createVirtualTime();
    const fake = fakeSocket();
    const { client, trace } = createFaultyClient(
      { open: (_u, _p, _l, done) => (done({ kind: "open", socket: fake.socket }), () => {}) },
      { plan: by({ kind: "drop" }), clock: time.clock, scheduler: time.scheduler, maxRecords: 2 },
    );
    client.open("ws://x", [], { maxFrameBytes: 10 }, (outcome) => {
      if (outcome.kind === "open") outcome.socket.listen({} as never);
    });
    for (let index = 0; index < 100; index += 1) fake.peer().text(String(index));
    expect(trace.records().map((record) => record.index)).toEqual([98, 99]);
    expect(trace.lost()).toBe(98);
  });

  it("passes failed handshakes on, and numbers only the connections that opened", () => {
    const outcomes: ClientOutcome[] = [
      { kind: "network" },
      { kind: "open", socket: fakeSocket().socket },
    ];
    const seen: number[] = [];
    const { client } = createFaultyClient(
      {
        capabilities: { headers: true },
        open: (_u, _p, _l, done) => (done(outcomes.shift()!), () => {}),
      },
      {
        plan: ({ connection }) => {
          seen.push(connection);
          return { kind: "deliver" };
        },
      },
    );
    expect(client.capabilities).toEqual({ headers: true });
    const got: ClientOutcome[] = [];
    client.open("ws://x", [], { maxFrameBytes: 10 }, (outcome) => void got.push(outcome));
    client.open("ws://x", [], { maxFrameBytes: 10 }, (outcome) => void got.push(outcome));
    expect(got[0]).toEqual({ kind: "network" });
    const socket = got[1]!.kind === "open" ? got[1]!.socket : undefined;
    socket!.send("x");
    expect(seen).toEqual([0]);
  });

  it("throws on a malformed option", () => {
    const client = { open: () => () => {} };
    expect(() => createFaultyClient({} as never, { plan: by({ kind: "deliver" }) })).toThrow(
      TypeError,
    );
    expect(() => createFaultyClient(client, { plan: 7 as never })).toThrow(TypeError);
    expect(() =>
      createFaultyClient(client, { plan: by({ kind: "deliver" }), maxRecords: 0 }),
    ).toThrow(TypeError);
  });
});

describe("a faulty server", () => {
  it("gives the plan each connection's info, and passes refusals and aborts on", () => {
    let upgrade!: (request: UpgradeRequest) => void;
    const calls: string[] = [];
    const paths: string[] = [];
    const { server } = createFaultyServer(
      { listen: (next) => ((upgrade = next), () => void calls.push("stopped")) },
      {
        plan: ({ info }) => {
          paths.push(info!.path);
          return info!.path === "/CP1" ? { kind: "drop" } : { kind: "deliver" };
        },
      },
    );
    const stop = server.listen(
      (request) => {
        if (request.connection.path === "/REFUSE") return request.refuse(401);
        if (request.connection.path === "/ABORT") return request.abort();
        request.accept("ocpp1.6", (socket) => {
          if (socket === undefined) return void calls.push("lost");
          socket.listen({} as never);
          socket.send("hello");
        });
      },
      { maxFrameBytes: 10 },
    );
    const sockets = [fakeSocket(), fakeSocket()];
    (sockets[1]!.socket as { connection: unknown }).connection = {
      path: "/CP2",
      header: () => undefined,
    };
    const request = (path: string, socket?: AcceptedSocket): UpgradeRequest => ({
      connection: { path, header: () => undefined },
      protocols: ["ocpp1.6"],
      accept: (_protocol, done) => done(socket),
      refuse: (status) => void calls.push(`refuse ${status}`),
      abort: () => void calls.push("abort"),
    });
    upgrade(request("/REFUSE"));
    upgrade(request("/ABORT"));
    upgrade(request("/LOST"));
    upgrade(request("/CP1", sockets[0]!.socket));
    upgrade(request("/CP2", sockets[1]!.socket));
    stop();
    expect(calls).toEqual(["refuse 401", "abort", "lost", "stopped"]);
    expect(paths).toEqual(["/CP1", "/CP2"]);
    expect(sockets[0]!.written).toEqual([]);
    expect(sockets[1]!.written).toEqual(["hello"]);
  });

  it("throws on a malformed option", () => {
    expect(() => createFaultyServer({} as never, { plan: by({ kind: "deliver" }) })).toThrow(
      TypeError,
    );
  });
});
