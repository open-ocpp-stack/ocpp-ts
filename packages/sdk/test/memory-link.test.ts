import { describe, expect, it } from "vite-plus/test";

import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame, MemoryLink } from "../src/transports/memory.js";
import { NotTransmittedError } from "../src/rpc/index.js";
import type { Scheduler, TransportListener } from "../src/rpc/index.js";

type Side = "station" | "csms";

/** Writes down what a listener is told. */
function recorder(events: string[], name: string, now?: () => number): TransportListener {
  const note = (text: string): void => {
    events.push(now === undefined ? `${name} ${text}` : `${now()} ${name} ${text}`);
  };
  return {
    message: (raw) => note(raw),
    closed: (cause) => note(cause instanceof Error ? `closed: ${cause.message}` : "closed"),
  };
}

/** A link with both listeners, on virtual time. */
function setup(intercept?: (frame: MemoryFrame) => MemoryDelivery) {
  const time = createVirtualTime();
  const { scheduler } = time;
  const link = createMemoryLink(intercept === undefined ? { scheduler } : { scheduler, intercept });
  const events: string[] = [];
  link.station.subscribe(recorder(events, "station", time.clock.now));
  link.csms.subscribe(recorder(events, "csms", time.clock.now));
  return { time, link, events, settle: () => time.advance(0) };
}

/** Lets the microtasks of a link without virtual time run. */
const settle = (): Promise<void> => createVirtualTime().advance(0);

/** The outcome of a write that must fail. */
const failure = (write: Promise<void>): Promise<unknown> =>
  write.then(
    () => undefined,
    (error: unknown) => error,
  );

/** The cause of a write that proves that it delivered nothing. */
async function refusal(write: Promise<void>): Promise<unknown> {
  const error = await failure(write);
  expect(error).toBeInstanceOf(NotTransmittedError);
  return (error as NotTransmittedError).cause;
}

describe("memory link delivery", () => {
  it("keeps the order of each direction", async () => {
    const { link, events, settle } = setup();
    await Promise.all([
      link.station.write("a"),
      link.csms.write("1"),
      link.station.write("b"),
      link.csms.write("2"),
      link.station.write("c"),
    ]);
    await settle();
    expect(events).toEqual(["0 csms a", "0 station 1", "0 csms b", "0 station 2", "0 csms c"]);
  });

  it("delivers without options", async () => {
    const link = createMemoryLink();
    const events: string[] = [];
    link.csms.subscribe(recorder(events, "csms"));
    await link.station.write("a");
    await settle();
    expect(events).toEqual(["csms a"]);
    expect(link.connected).toBe(true);
  });

  it("never calls a listener from write or subscribe", async () => {
    const link = createMemoryLink();
    const events: string[] = [];
    void link.station.write("kept");
    link.csms.subscribe(recorder(events, "csms"));
    expect(events).toEqual([]);
    void link.station.write("next");
    expect(events).toEqual([]);
    await settle();
    expect(events).toEqual(["csms kept", "csms next"]);
  });

  it("calls a listener from a microtask once a delay falls due", async () => {
    let task: (() => void) | undefined;
    const scheduler: Scheduler = {
      schedule: (_delayMs, run) => {
        task = run;
        return () => {};
      },
    };
    const link = createMemoryLink({ scheduler, intercept: () => ({ kind: "delay", ms: 5 }) });
    const events: string[] = [];
    link.csms.subscribe(recorder(events, "csms"));
    await link.station.write("late");
    task?.();
    expect(events).toEqual([]);
    await settle();
    expect(events).toEqual(["csms late"]);
  });

  it("keeps frames until the first subscription, ahead of later ones", async () => {
    const link = createMemoryLink();
    const events: string[] = [];
    await link.station.write("a");
    await link.station.write("b");
    await settle();
    link.csms.subscribe(recorder(events, "csms"));
    void link.station.write("c");
    await settle();
    expect(events).toEqual(["csms a", "csms b", "csms c"]);
  });

  it("replaces the listener, for frames on their way too", async () => {
    const link = createMemoryLink();
    const events: string[] = [];
    link.csms.subscribe(recorder(events, "first"));
    await link.station.write("a");
    await settle();
    void link.station.write("b");
    link.csms.subscribe(recorder(events, "second"));
    await link.station.write("c");
    await settle();
    expect(events).toEqual(["first a", "second b", "second c"]);
  });

  it("delivers what a listener writes while it is called", async () => {
    const { link, events, settle } = setup();
    link.csms.subscribe({
      message: (raw) => void link.csms.write(`reply to ${raw}`),
      closed: () => {},
    });
    await link.station.write("a");
    await link.station.write("b");
    await settle();
    expect(events).toEqual(["0 station reply to a", "0 station reply to b"]);
  });
});

describe("memory link faults", () => {
  it("shows each write to intercept once, with its index in its direction", async () => {
    const frames: MemoryFrame[] = [];
    const { time, link } = setup((frame) => {
      frames.push(frame);
      if (frame.index === 0) return { kind: "drop" };
      return { kind: "duplicate", copies: 2, ms: 1 };
    });
    void link.station.write("a");
    // Synchronously, and in write order.
    expect(frames).toEqual([{ from: "station", raw: "a", index: 0 }]);
    await link.csms.write("1");
    await link.station.write("b");
    await link.csms.write("2");
    await time.advance(1);
    expect(frames).toEqual([
      { from: "station", raw: "a", index: 0 },
      { from: "csms", raw: "1", index: 0 },
      { from: "station", raw: "b", index: 1 },
      { from: "csms", raw: "2", index: 1 },
    ]);
  });

  it("loses a dropped frame after its write", async () => {
    const { link, events, settle } = setup(({ raw }) => ({
      kind: raw === "lost" ? "drop" : "deliver",
    }));
    await expect(link.station.write("lost")).resolves.toBeUndefined();
    await link.station.write("kept");
    await settle();
    expect(events).toEqual(["0 csms kept"]);
  });

  it("brings a reply after the deadline of its request", async () => {
    const { time, link, events } = setup(({ from }) =>
      from === "csms" ? { kind: "delay", ms: 150 } : { kind: "deliver" },
    );
    link.csms.subscribe({ message: () => void link.csms.write("reply"), closed: () => {} });
    await link.station.write("request");
    time.scheduler.schedule(100, () => events.push(`${time.clock.now()} deadline`));
    await time.advance(149);
    expect(events).toEqual(["100 deadline"]);
    await time.advance(1);
    expect(events).toEqual(["100 deadline", "150 station reply"]);
  });

  it("lets frames overtake a delayed one", async () => {
    const delays = new Map([
      ["a", 20],
      ["b", 10],
    ]);
    const { time, link, events } = setup(({ raw }) => {
      const ms = delays.get(raw);
      return ms === undefined ? { kind: "deliver" } : { kind: "delay", ms };
    });
    for (const raw of ["a", "b", "c"]) await link.station.write(raw);
    await time.advance(20);
    expect(events).toEqual(["0 csms c", "10 csms b", "20 csms a"]);
  });

  it("keeps a frame whose delay fell due before the first subscription", async () => {
    const time = createVirtualTime();
    const link = createMemoryLink({
      scheduler: time.scheduler,
      intercept: ({ index }) => (index === 0 ? { kind: "delay", ms: 5 } : { kind: "deliver" }),
    });
    const events: string[] = [];
    await link.station.write("delayed");
    await link.station.write("first");
    await time.advance(5);
    link.csms.subscribe(recorder(events, "csms"));
    await time.advance(0);
    expect(events).toEqual(["csms first", "csms delayed"]);
  });

  it.each<[string, MemoryDelivery, string[]]>([
    ["once by default", { kind: "duplicate" }, ["0 csms a", "0 csms a", "0 csms b"]],
    [
      "as often as asked",
      { kind: "duplicate", copies: 3 },
      ["0 csms a", "0 csms a", "0 csms a", "0 csms a", "0 csms b"],
    ],
    [
      "later",
      { kind: "duplicate", copies: 2, ms: 10 },
      ["0 csms a", "0 csms b", "10 csms a", "10 csms a"],
    ],
    [
      "through the scheduler, even without delay",
      { kind: "duplicate", ms: 0 },
      ["0 csms a", "0 csms b", "0 csms a"],
    ],
  ])("duplicates a frame %s", async (_name, delivery, expected) => {
    const { time, link, events } = setup(({ raw }) =>
      raw === "a" ? delivery : { kind: "deliver" },
    );
    await link.station.write("a");
    await link.station.write("b");
    await time.advance(10);
    expect(events).toEqual(expected);
    expect(time.pending).toBe(0);
  });
});

describe("memory link programmer errors", () => {
  it.each<MemoryDelivery>([
    { kind: "delay", ms: 1 },
    { kind: "duplicate", ms: 1 },
  ])("refuses $kind with ms without a scheduler, and delivers nothing", async (delivery) => {
    const link = createMemoryLink({ intercept: () => delivery });
    const events: string[] = [];
    link.csms.subscribe(recorder(events, "csms"));
    expect(await refusal(link.station.write("a"))).toBeInstanceOf(TypeError);
    await settle();
    expect(events).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity])("refuses %s copies", async (copies) => {
    const { time, link, events } = setup(() => ({ kind: "duplicate", copies, ms: 1 }));
    expect(await refusal(link.station.write("a"))).toBeInstanceOf(RangeError);
    await time.advance(1);
    expect(events).toEqual([]);
  });

  it("delivers nothing when the scheduler refuses the delay of the copies", async () => {
    const { time, link, events } = setup(() => ({ kind: "duplicate", ms: Number.NaN }));
    expect(await refusal(link.station.write("a"))).toBeInstanceOf(RangeError);
    await time.advance(1);
    expect(events).toEqual([]);
  });

  it("refuses an unknown delivery", async () => {
    const { link, events, settle } = setup(() => ({ kind: "lose" }) as unknown as MemoryDelivery);
    expect(await refusal(link.station.write("a"))).toBeInstanceOf(TypeError);
    await settle();
    expect(events).toEqual([]);
  });

  it("rejects the write whose intercept throws, and counts its frame", async () => {
    const error = new Error("broken script");
    const { link, events, settle } = setup(({ index }) => {
      if (index === 0) throw error;
      return { kind: "deliver" };
    });
    expect(await refusal(link.station.write("a"))).toBe(error);
    await link.station.write("b");
    await settle();
    expect(events).toEqual(["0 csms b"]);
  });

  it("wraps a NotTransmittedError that intercept throws, as its cause", async () => {
    const error = new NotTransmittedError("thrown by the script");
    const { link } = setup(() => {
      throw error;
    });
    expect(await refusal(link.station.write("a"))).toBe(error);
  });
});

describe("memory link rejections", () => {
  /** The error of a write that leaves its outcome unknown. */
  async function unknownOutcome(write: Promise<void>): Promise<Error> {
    const error = await failure(write);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotTransmittedError);
    expect(error).toMatchObject({
      message: "The memory link left the outcome of the write unknown",
    });
    return error as Error;
  }

  it.each([
    [true, ["0 csms a", "0 csms b"]],
    [false, ["0 csms b"]],
  ])("rejects the write without proof, delivered: %s", async (delivered, expected) => {
    const cause = new Error("connection reset");
    const { link, events, settle } = setup(({ index }) =>
      index === 0 ? { kind: "reject", delivered, cause } : { kind: "deliver" },
    );
    expect((await unknownOutcome(link.station.write("a"))).cause).toBe(cause);
    await link.station.write("b");
    await settle();
    expect(events).toEqual(expected);
  });

  it("wraps a NotTransmittedError given as its cause", async () => {
    const cause = new NotTransmittedError("given by the script");
    const { link } = setup(() => ({ kind: "reject", delivered: true, cause }));
    expect((await unknownOutcome(link.station.write("a"))).cause).toBe(cause);
  });

  it("refuses a rejection that does not say whether it delivered", async () => {
    const delivery = { kind: "reject" } as unknown as MemoryDelivery;
    const { link, events, settle } = setup(() => delivery);
    const error = await refusal(link.station.write("a"));
    expect(error).toBeInstanceOf(TypeError);
    expect(error).toMatchObject({
      message: "A rejection must say whether the frame was delivered",
    });
    await settle();
    expect(events).toEqual([]);
  });

  it("refuses the write once the intercept disconnected the link", async () => {
    const cause = new Error("cable cut");
    const { link, events, settle } = setup(() => {
      link.disconnect(cause);
      return { kind: "reject", delivered: true };
    });
    expect(await refusal(link.station.write("a"))).toBe(cause);
    await settle();
    expect(events).toEqual(["0 station closed: cable cut", "0 csms closed: cable cut"]);
  });
});

describe("memory link disconnection", () => {
  it("rejects writes at once, with the cause of the disconnection", async () => {
    const frames: MemoryFrame[] = [];
    const { link } = setup((frame) => {
      frames.push(frame);
      return { kind: "deliver" };
    });
    const cause = new Error("cable cut");
    link.disconnect(cause);
    expect(link.connected).toBe(false);
    for (const transport of [link.station, link.csms]) {
      const error = await failure(transport.write("a"));
      expect(error).toBeInstanceOf(NotTransmittedError);
      expect(error).toMatchObject({ message: "The link is disconnected", cause });
    }
    expect(frames).toEqual([]);
  });

  it("tells each listener once, and never synchronously", async () => {
    const { link, events, settle } = setup();
    link.disconnect(new Error("cable cut"));
    expect(events).toEqual([]);
    await settle();
    expect(events).toEqual(["0 station closed: cable cut", "0 csms closed: cable cut"]);
    link.station.subscribe(recorder(events, "replacement"));
    await settle();
    expect(events).toHaveLength(2);
  });

  it.each<Side>(["station", "csms"])("ends when the %s closes", async (side) => {
    const { link, events, settle } = setup();
    link[side].close();
    expect(link.connected).toBe(false);
    await settle();
    expect(events).toEqual(["0 station closed", "0 csms closed"]);
  });

  it("keeps the first cause and ignores further calls", async () => {
    const { link, events, settle } = setup();
    const first = new Error("first");
    link.disconnect(first);
    link.disconnect(new Error("second"));
    link.station.close();
    await settle();
    link.disconnect(new Error("third"));
    link.csms.close();
    await settle();
    expect(events).toEqual(["0 station closed: first", "0 csms closed: first"]);
    expect(await failure(link.station.write("a"))).toMatchObject({ cause: first });
  });

  it("tells a side that subscribes after the end, once and without its kept frames", async () => {
    const link = createMemoryLink();
    const events: string[] = [];
    await link.station.write("a");
    await link.station.write("b");
    link.disconnect(new Error("cable cut"));
    await settle();
    link.csms.subscribe(recorder(events, "csms"));
    expect(events).toEqual([]);
    await settle();
    expect(events).toEqual(["csms closed: cable cut"]);
    link.csms.subscribe(recorder(events, "replacement"));
    link.station.subscribe(recorder(events, "station"));
    await settle();
    expect(events).toEqual(["csms closed: cable cut", "station closed: cable cut"]);
  });

  it("discards a delivery whose microtask is queued", async () => {
    const { link, events, settle } = setup();
    void link.station.write("a");
    void link.csms.write("1");
    link.disconnect();
    await settle();
    expect([...events].sort()).toEqual(["0 csms closed", "0 station closed"]);
  });

  it("discards the frames left when a listener disconnects", async () => {
    const { link, events, settle } = setup();
    link.csms.subscribe({
      message: (raw) => {
        events.push(raw);
        link.disconnect();
      },
      closed: () => events.push("csms closed"),
    });
    for (const raw of ["a", "b", "c"]) void link.station.write(raw);
    await settle();
    expect([...events].sort()).toEqual(["0 station closed", "a", "csms closed"]);
  });

  it("cancels what it scheduled", async () => {
    const { time, link, events } = setup(({ index }) =>
      index === 0 ? { kind: "delay", ms: 10 } : { kind: "duplicate", copies: 2, ms: 20 },
    );
    const other = time.scheduler.schedule(30, () => events.push("other"));
    await link.station.write("a");
    await link.csms.write("1");
    await link.station.write("b");
    expect(time.pending).toBe(4);
    await time.advance(10);
    expect(time.pending).toBe(2);
    link.disconnect();
    expect(time.pending).toBe(1);
    other();
    await time.advance(20);
    expect(events.filter((event) => !event.endsWith("closed"))).toEqual([
      "0 csms b",
      "10 csms a",
      "10 station 1",
    ]);
  });

  it("does not cancel the tasks that ran", async () => {
    const canceled: number[] = [];
    const time = createVirtualTime();
    const scheduler: Scheduler = {
      schedule: (delayMs, task) => {
        const cancel = time.scheduler.schedule(delayMs, task);
        return () => {
          canceled.push(delayMs);
          cancel();
        };
      },
    };
    const link = createMemoryLink({
      scheduler,
      intercept: ({ index }) => ({ kind: "delay", ms: 10 * (index + 1) }),
    });
    await link.station.write("ran");
    await link.station.write("pending");
    await time.advance(10);
    link.disconnect();
    expect(canceled).toEqual([20]);
  });

  it("delivers nothing when a scheduler runs a canceled task", async () => {
    const tasks: (() => void)[] = [];
    const scheduler: Scheduler = {
      schedule: (_delayMs, task) => {
        tasks.push(task);
        return () => {};
      },
    };
    const link = createMemoryLink({ scheduler, intercept: () => ({ kind: "delay", ms: 1 }) });
    const events: string[] = [];
    link.csms.subscribe(recorder(events, "csms"));
    await link.station.write("a");
    link.disconnect();
    for (const task of tasks) task();
    await settle();
    expect(events).toEqual(["csms closed"]);
  });

  it("rejects the write during which intercept disconnects", async () => {
    const cause = new Error("cut by the script");
    const { time, link, events } = setup(() => {
      link.disconnect(cause);
      return { kind: "delay", ms: 1 };
    });
    expect(await failure(link.station.write("a"))).toMatchObject({
      message: "The link is disconnected",
      cause,
    });
    expect(time.pending).toBe(0);
    await time.advance(1);
    expect(events).toEqual([
      "0 station closed: cut by the script",
      "0 csms closed: cut by the script",
    ]);
  });

  it("reconnects as a new link, which the late frames of the old one never reach", async () => {
    const time = createVirtualTime();
    const events: string[] = [];
    const connect = (name: string): MemoryLink => {
      const link = createMemoryLink({
        scheduler: time.scheduler,
        intercept: ({ raw }) =>
          raw.startsWith("late") ? { kind: "delay", ms: 10 } : { kind: "deliver" },
      });
      link.station.subscribe(recorder(events, `station ${name}`, time.clock.now));
      link.csms.subscribe(recorder(events, `csms ${name}`, time.clock.now));
      return link;
    };
    const old = connect("old");
    await old.station.write("late");
    void old.csms.write("on its way");
    old.disconnect(new Error("cable cut"));
    const renewed = connect("new");
    await renewed.station.write("again");
    await time.advance(20);
    expect([...events].sort()).toEqual([
      "0 csms new again",
      "0 csms old closed: cable cut",
      "0 station old closed: cable cut",
    ]);
    expect(renewed.connected).toBe(true);
    expect(await failure(old.station.write("a"))).toBeInstanceOf(NotTransmittedError);
  });
});

describe("memory link replay", () => {
  /** Runs an exchange over two connections whose faults only depend on the seed. */
  async function replay(seed: number): Promise<readonly string[]> {
    const time = createVirtualTime();
    const ids = createSeededIds(seed);
    const pick = (count: number): number => Number.parseInt(ids.next().slice(0, 8), 16) % count;
    const deliveries: readonly (() => MemoryDelivery)[] = [
      () => ({ kind: "deliver" }),
      () => ({ kind: "drop" }),
      () => ({ kind: "delay", ms: pick(50) }),
      () => ({ kind: "duplicate", copies: 1 + pick(3) }),
      () => ({ kind: "duplicate", ms: pick(50) }),
    ];
    const events: string[] = [];
    for (const name of ["first", "second"]) {
      const link = createMemoryLink({
        scheduler: time.scheduler,
        intercept: (frame) => {
          const delivery = deliveries[pick(deliveries.length)]?.() ?? { kind: "deliver" };
          events.push(`${name} ${frame.from} ${frame.index} ${delivery.kind}`);
          return delivery;
        },
      });
      link.station.subscribe(recorder(events, `${name} station`, time.clock.now));
      link.csms.subscribe(recorder(events, `${name} csms`, time.clock.now));
      time.scheduler.schedule(100 + pick(100), () => link.disconnect(new Error("cable cut")));
      for (let turn = 0; turn < 20; turn += 1) {
        const side = pick(2) === 0 ? link.station : link.csms;
        await side.write(ids.next()).catch((error: Error) => events.push(error.message));
        await time.advance(pick(20));
      }
      await time.advance(200);
    }
    return events;
  }

  it("gives the same trace for the same seed, and another for another one", async () => {
    const trace = await replay(23);
    expect(trace.filter((event) => event.endsWith("closed: cable cut"))).toHaveLength(4);
    for (const kind of ["deliver", "drop", "delay", "duplicate"]) {
      expect(trace.some((event) => event.endsWith(` ${kind}`))).toBe(true);
    }
    expect(await replay(23)).toEqual(trace);
    expect(await replay(24)).not.toEqual(trace);
  });
});
