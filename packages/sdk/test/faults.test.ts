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
function fakeSocket(
  options: {
    readonly completion?: boolean;
    readonly refuse?: (text: string) => boolean;
    readonly fail?: (text: string) => unknown;
    /** Completions wait for `settle`, as a runtime's do. */
    readonly deferred?: boolean;
  } = {},
) {
  const waiting: { readonly text: string; readonly done: (error?: unknown) => void }[] = [];
  const written: string[] = [];
  const closes: number[] = [];
  const completed: string[] = [];
  let listener!: SocketListener;
  const socket: ClientSocket & AcceptedSocket = {
    readyState: 1,
    protocol: "ocpp1.6",
    connection: { path: "/CP1", header: () => undefined },
    bufferedAmount: 7,
    send: (text) => {
      if (options.refuse?.(text) === true) throw new Error("refused " + text);
      written.push(text);
    },
    ...(options.completion === true && {
      sendWithCompletion: (text: string, done: (error?: unknown) => void) => {
        if (options.refuse?.(text) === true) throw new Error("refused " + text);
        written.push(text);
        completed.push(text);
        if (options.deferred === true) waiting.push({ text, done });
        else done(options.fail?.(text));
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
  /** Completes the waiting writes in the order given, each with `fail`'s answer. */
  const settle = (order: readonly string[]) => {
    for (const text of order) {
      const at = waiting.findIndex((write) => write.text === text);
      const [write] = waiting.splice(at, 1);
      write!.done(options.fail?.(text));
    }
  };
  return { socket, written, closes, completed, settle, peer: () => listener };
}

/** Opens one connection through a faulty client, and gives what the core saw. */
function station(
  plan: FaultPlan,
  options: Parameters<typeof fakeSocket>[0] & {
    readonly maxWaiting?: number;
    readonly maxCopies?: number;
  } = {},
) {
  const time = createVirtualTime();
  const fake = fakeSocket(options);
  const { client, trace } = createFaultyClient(
    {
      open: (_url, _protocols, _limits, done) => (
        done({ kind: "open", socket: fake.socket }),
        () => {}
      ),
    },
    {
      plan,
      clock: time.clock,
      scheduler: time.scheduler,
      ...(options.maxWaiting !== undefined && { maxWaiting: options.maxWaiting }),
      ...(options.maxCopies !== undefined && { maxCopies: options.maxCopies }),
    },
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

  it("schedules no later copy once the frame's own delivery has ended the connection", () => {
    const { fake, wrapped, trace, time } = station(by({ kind: "duplicate", ms: 50 }));
    wrapped.listen({
      text: () => wrapped.close(1000),
      binary: () => {},
      oversized: () => {},
      close: () => {},
      error: () => {},
      pong: () => {},
    });
    fake.peer().text("x");
    expect(time.pending).toBe(0);
    expect(trace.records().map((record) => record.type)).toContain("undelivered");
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
    let completions = 0;
    repeated.wrapped.sendWithCompletion!("b", () => void (completions += 1));
    // The copy is written with a completion of its own, for the trace only.
    expect(completions).toBe(1);
    expect(repeated.fake.completed).toEqual(["b", "b"]);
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

  it("records a refused write as delivery-failed, never as a delivery, and raises the frame's own", () => {
    const { fake, wrapped, trace } = station(
      ({ index }) => (index === 0 ? { kind: "hold" } : { kind: "release" }),
      { refuse: (text) => text === "own" || text === "held" },
    );
    wrapped.send("held");
    expect(() => wrapped.send("own")).toThrow("refused own");
    expect(fake.written).toEqual([]);
    const types = trace.records().map((record) => [record.type, record.index]);
    expect(types).toContainEqual(["delivery-failed", 0]);
    expect(types).toContainEqual(["delivery-failed", 1]);
    expect(types.some(([type]) => type === "delivery")).toBe(false);
  });

  it("keeps a refusal of a deferred write or a deferred delivery off the event loop", async () => {
    for (const action of [
      { kind: "delay", ms: 10 },
      { kind: "duplicate", ms: 10 },
    ] satisfies FaultAction[]) {
      const { time, wrapped, trace } = station(() => action, { refuse: () => true });
      try {
        wrapped.send("a");
      } catch {
        // A duplicate's own text is the write in progress: its refusal is raised.
      }
      await time.advance(10);
      expect(trace.records().at(-1)).toMatchObject({ type: "delivery-failed", direction: "sent" });
    }
    const time = createVirtualTime();
    const fake = fakeSocket();
    const { client, trace } = createFaultyClient(
      { open: (_u, _p, _l, done) => (done({ kind: "open", socket: fake.socket }), () => {}) },
      { plan: () => ({ kind: "delay", ms: 10 }), clock: time.clock, scheduler: time.scheduler },
    );
    client.open("ws://x", [], { maxFrameBytes: 10 }, (outcome) => {
      if (outcome.kind !== "open") return;
      outcome.socket.listen({
        text: () => {
          throw new Error("core");
        },
      } as unknown as SocketListener);
    });
    fake.peer().text("late");
    await time.advance(10);
    expect(trace.records().at(-1)).toMatchObject({
      type: "delivery-failed",
      direction: "received",
    });
  });

  it("gives each write its own completion, never a released frame's", () => {
    for (const held of ["before", "after"] as const) {
      const { fake, wrapped, trace } = station(
        ({ index }) => (index === 0 ? { kind: "hold" } : { kind: "release", held }),
        { completion: true },
      );
      const done: string[] = [];
      wrapped.sendWithCompletion!("A", () => void done.push("A"));
      expect(done).toEqual(["A"]);
      wrapped.sendWithCompletion!("B", () => void done.push("B"));
      expect(done).toEqual(["A", "B"]);
      // A's write completed into the trace only, never into B's callback.
      expect(fake.completed).toEqual(fake.written);
      expect(fake.written).toEqual(held === "before" ? ["A", "B"] : ["B", "A"]);
      expect(trace.records().filter((record) => record.type === "delivery")).toHaveLength(2);
    }
  });

  it("traces a secondary write that fails late, in handover order and completion order", () => {
    const { fake, wrapped, trace } = station(
      ({ index }) => (index === 0 ? { kind: "hold" } : { kind: "release" }),
      {
        completion: true,
        deferred: true,
        fail: (text) => (text === "A" ? new Error("late") : null),
      },
    );
    const done: unknown[] = [];
    wrapped.sendWithCompletion!("A", (error) => void done.push(["A", error]));
    wrapped.sendWithCompletion!("B", (error) => void done.push(["B", error]));
    expect(done).toEqual([["A", undefined]]);
    fake.settle(["B", "A"]);
    expect(done).toEqual([
      ["A", undefined],
      ["B", null],
    ]);
    const writes = trace
      .records()
      .filter((record) => record.type !== "decision")
      .map((record) => [record.type, "text" in record ? record.text : undefined]);
    expect(writes).toEqual([
      ["written", "A"],
      ["written", "B"],
      ["delivery", "B"],
      ["delivery-failed", "A"],
    ]);
    // A plain send traces through the completion too, when the socket has one.
    const plain = station(by({ kind: "duplicate" }), {
      completion: true,
      deferred: true,
      fail: () => new Error("late"),
    });
    plain.wrapped.send("p");
    plain.fake.settle(["p", "p"]);
    // The frame and its copy, each traced through its own completion.
    expect(
      plain.trace.records().filter((record) => record.type === "delivery-failed"),
    ).toHaveLength(2);
  });

  it("completes the frame's own write with an error when a release closed the socket first", () => {
    let fake!: ReturnType<typeof fakeSocket>;
    const built = station(({ index }) => (index === 0 ? { kind: "hold" } : { kind: "release" }), {
      completion: true,
      fail: (text) => {
        if (text === "A") fake.socket.close(1000);
        return null;
      },
    });
    fake = built.fake;
    built.wrapped.sendWithCompletion!("A", () => {});
    const outcomes: unknown[] = [];
    built.wrapped.sendWithCompletion!("B", (error) => void outcomes.push(error));
    expect(outcomes[0]).toBeInstanceOf(Error);
    expect(built.trace.records().at(-1)).toMatchObject({ type: "undelivered", index: 1 });
  });

  it("records a write whose completion failed, and a success that `ws` reports with null", () => {
    const failed = station(by({ kind: "deliver" }), {
      completion: true,
      fail: () => new Error("lost"),
    });
    const outcomes: unknown[] = [];
    failed.wrapped.sendWithCompletion!("a", (error) => void outcomes.push(error));
    expect((outcomes[0] as Error).message).toBe("lost");
    expect(failed.trace.records().at(-1)).toMatchObject({ type: "delivery-failed" });
    const ok = station(by({ kind: "deliver" }), { completion: true, fail: () => null });
    ok.wrapped.sendWithCompletion!("a", () => {});
    expect(ok.trace.records().at(-1)).toMatchObject({ type: "delivery", text: "a" });
    const thrown = station(by({ kind: "deliver" }), { completion: true, refuse: () => true });
    thrown.wrapped.sendWithCompletion!("a", (error) => void outcomes.push(error));
    expect((outcomes[1] as Error).message).toBe("refused a");
  });

  it("reports a plan error to the write, never a success", () => {
    const plain = station(() => ({ kind: "bogus" }) as never);
    expect(() => plain.wrapped.send("a")).toThrow(TypeError);
    const completing = station(() => ({ kind: "bogus" }) as never, { completion: true });
    const outcomes: unknown[] = [];
    completing.wrapped.sendWithCompletion!("a", (error) => void outcomes.push(error));
    expect(outcomes[0]).toBeInstanceOf(TypeError);
    expect(completing.fake.written).toEqual([]);
    for (const thrown of [undefined, null, "text"]) {
      const odd = station(
        () => {
          throw thrown;
        },
        { completion: true },
      );
      const seen: unknown[] = [];
      odd.wrapped.sendWithCompletion!("a", (error) => void seen.push(error));
      // An Error, whatever was thrown: `undefined` and `null` would read as a success.
      expect(seen[0]).toBeInstanceOf(Error);
      expect((seen[0] as Error).cause).toBe(thrown);
      const plainOdd = station(() => {
        throw thrown;
      });
      expect(() => plainOdd.wrapped.send("b")).toThrow("The plan threw a value that is no Error");
    }
  });

  it("raises the core's own refusal of a received frame, and records a copy's", () => {
    const { fake, wrapped, trace } = station(by({ kind: "duplicate", copies: 1 }));
    wrapped.listen({
      text: (data) => {
        throw new Error("core refused " + data);
      },
      binary: () => {},
      oversized: () => {},
      close: () => {},
      error: () => {},
      pong: () => {},
    });
    expect(() => fake.peer().text("x")).toThrow("core refused x");
    expect(trace.records().map((record) => record.type)).toEqual([
      "decision",
      "delivery-failed",
      "delivery-failed",
    ]);
  });

  it("bounds the frames waiting and the copies, as plan errors", () => {
    const held = station(by({ kind: "hold" }), { maxWaiting: 2 });
    held.fake.peer().text("0");
    held.fake.peer().text("1");
    held.fake.peer().text("2");
    const failed = held.trace.records().find((record) => record.type === "plan-error");
    expect(failed).toMatchObject({ type: "plan-error", index: 2 });
    expect((failed as { error: unknown }).error).toBeInstanceOf(RangeError);
    expect(held.fake.closes).toEqual([1011]);
    const copies = station(by({ kind: "duplicate", copies: 3 }), { maxCopies: 2 });
    copies.fake.peer().text("a");
    expect(copies.core).toEqual([]);
    expect(copies.trace.records()[0]).toMatchObject({ type: "plan-error" });
  });

  it("replays the same trace from the same plan on virtual time", async () => {
    const plan: FaultPlan = ({ index, direction }) =>
      direction === "sent"
        ? index % 3 === 0
          ? { kind: "hold" }
          : { kind: "release", reverse: true }
        : index % 2 === 0
          ? { kind: "delay", ms: 5 * (index + 1) }
          : { kind: "duplicate", copies: 2, ms: 3 };
    const run = async () => {
      const { time, fake, wrapped, trace } = station(plan);
      for (let index = 0; index < 12; index += 1) {
        wrapped.send(`s${index}`);
        fake.peer().text(`r${index}`);
        await time.advance(1);
      }
      await time.advance(100);
      return { records: trace.records(), written: fake.written };
    };
    const first = await run();
    const second = await run();
    expect(second).toEqual(first);
    expect(first.records.length).toBeGreaterThan(40);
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
    expect(() =>
      createFaultyClient(client, { plan: by({ kind: "deliver" }), maxWaiting: 1.5 }),
    ).toThrow(TypeError);
    expect(() =>
      createFaultyClient(client, { plan: by({ kind: "deliver" }), maxCopies: -1 }),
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
