import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { Scheduler } from "../src/rpc/index.js";
import { createInFlight } from "../src/rpc/in-flight.js";
import { createOrphans, type Orphans } from "../src/rpc/orphans.js";
import { createVirtualTime } from "../src/testing/index.js";
import { watchUncaught } from "./rpc-integration-pair.js";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const unhandled: unknown[] = [];
const probe = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => void process.on("unhandledRejection", probe));
afterEach(async () => {
  await turn();
  await turn();
  process.off("unhandledRejection", probe);
  expect(unhandled.splice(0)).toEqual([]);
});

function open(options: {
  readonly maxInFlight?: number;
  readonly maxOverdue?: number;
  readonly deadlineMs?: number | null;
  readonly scheduler?: Scheduler;
  readonly orphans?: Orphans;
}) {
  const time = createVirtualTime();
  const expired: string[] = [];
  const inFlight = createInFlight({
    scheduler: time.scheduler,
    maxInFlight: 2,
    maxOverdue: 2,
    deadlineMs: 1000,
    ...options,
  });
  const admit = (name: string, callId?: string) =>
    inFlight.admit({
      ...(callId !== undefined && { callId }),
      expired: () => void expired.push(name),
    });
  /** The entry of a message that must be admitted. */
  const enter = (name: string, callId?: string) => {
    const admission = admit(name, callId);
    if (admission.kind !== "admitted") throw new Error(`Not admitted: ${admission.kind}`);
    return admission.entry;
  };
  return { time, expired, inFlight, admit, enter };
}

const failing = (): never => {
  throw new Error("scheduler");
};

describe("bound of the messages in flight", () => {
  it("refuses a message above the bound and reuses the slots", () => {
    const { inFlight, admit, enter, time } = open({});
    const first = enter("first");
    enter("second");
    expect(inFlight.size).toBe(2);
    expect(admit("third")).toEqual({ kind: "full", bound: "in-flight" });
    expect(inFlight.size).toBe(2);
    expect(time.pending).toBe(2);
    expect(first.settle()).toBe(true);
    expect(inFlight.size).toBe(1);
    enter("fourth");
    expect(admit("fifth")).toEqual({ kind: "full", bound: "in-flight" });
  });

  it("frees no slot twice", () => {
    const { inFlight, admit, enter } = open({});
    const first = enter("first");
    enter("second");
    expect([first.settle(), first.settle(), first.settle()]).toEqual([true, false, false]);
    expect(inFlight.size).toBe(1);
    enter("third");
    expect(first.settle()).toBe(false);
    expect(admit("fourth")).toEqual({ kind: "full", bound: "in-flight" });
  });

  it("settles without aborting the signal and cancels the deadline", async () => {
    const { time, expired, enter } = open({});
    const entry = enter("first");
    expect(entry.active).toBe(true);
    expect(entry.settle()).toBe(true);
    expect(entry.active).toBe(false);
    expect(time.pending).toBe(0);
    await time.advance(5000);
    expect(entry.signal.aborted).toBe(false);
    expect(expired).toEqual([]);
  });
});

describe("ids of the CALLs in flight", () => {
  it("holds the id of a CALL until it is settled", () => {
    const { inFlight, enter } = open({});
    const entry = enter("call", "1");
    expect(inFlight.hasCall("1")).toBe(true);
    expect(inFlight.hasCall("2")).toBe(false);
    expect(inFlight.hasCall("toString")).toBe(false);
    entry.settle();
    expect(inFlight.hasCall("1")).toBe(false);
  });

  it("keeps the id of a CALL apart from a message that has none", () => {
    const { inFlight, enter } = open({});
    const call = enter("call", "1");
    const send = enter("send");
    expect(inFlight.size).toBe(2);
    send.settle();
    expect(inFlight.hasCall("1")).toBe(true);
    call.settle();
    expect(inFlight.size).toBe(0);
  });

  it("does not free the id of a CALL that took it over", async () => {
    const { time, inFlight, enter } = open({});
    const late = enter("late", "1");
    await time.advance(1000);
    const next = enter("next", "1");
    expect(late.settle()).toBe(false);
    expect(inFlight.hasCall("1")).toBe(true);
    expect(next.settle()).toBe(true);
  });

  it("holds no id of a message that is not admitted", () => {
    const { inFlight, admit, enter } = open({ maxInFlight: 1 });
    enter("first", "1");
    expect(admit("second", "2")).toEqual({ kind: "full", bound: "in-flight" });
    expect(inFlight.hasCall("2")).toBe(false);
  });
});

describe("deadline of a message in flight", () => {
  it("aborts the signal, then tells, with the slot and the id free", async () => {
    const { time, inFlight } = open({});
    const seen: unknown[] = [];
    const look = (what: string) => seen.push([what, inFlight.size, inFlight.hasCall("1")]);
    const admission = inFlight.admit({ callId: "1", expired: () => look("expired") });
    if (admission.kind !== "admitted") throw new Error("Not admitted");
    const { entry } = admission;
    entry.signal.addEventListener("abort", () => look("aborted"));
    await time.advance(999);
    expect(seen).toEqual([]);
    expect(entry.active).toBe(true);
    await time.advance(1);
    expect(seen).toEqual([
      ["aborted", 0, false],
      ["expired", 0, false],
    ]);
    expect(entry.active).toBe(false);
    const { reason } = entry.signal as { reason: unknown };
    expect(reason).toBeInstanceOf(DOMException);
    expect((reason as DOMException).name).toBe("TimeoutError");
  });

  it("counts a message past its deadline as overdue until it settles", async () => {
    const { time, admit, enter, inFlight } = open({ maxOverdue: 1 });
    const first = enter("first");
    await time.advance(1000);
    expect(inFlight.size).toBe(0);
    expect(admit("second")).toEqual({ kind: "full", bound: "overdue" });
    expect(first.settle()).toBe(false);
    expect(admit("second").kind).toBe("admitted");
    expect(first.settle()).toBe(false);
  });

  it("lets the messages admitted below the bound pass it, then refuses until fewer are overdue", async () => {
    const { time, admit, enter, inFlight } = open({ maxInFlight: 2, maxOverdue: 2 });
    const first = enter("first");
    await time.advance(1000);
    // One overdue, below the bound: two more are admitted, and expire.
    const [second, third] = [enter("second"), enter("third")];
    await time.advance(1000);
    expect(inFlight.size).toBe(0);
    // maxOverdue + maxInFlight - 1 overdue.
    expect(admit("fourth")).toEqual({ kind: "full", bound: "overdue" });
    first.settle();
    expect(admit("fourth")).toEqual({ kind: "full", bound: "overdue" });
    second.settle();
    expect(admit("fourth").kind).toBe("admitted");
    third.settle();
  });

  it("gives each message its own deadline", async () => {
    const { time, expired, enter } = open({});
    const first = enter("first");
    await time.advance(400);
    const second = enter("second");
    await time.advance(600);
    expect(expired).toEqual(["first"]);
    expect([first.signal.aborted, second.signal.aborted]).toEqual([true, false]);
    await time.advance(400);
    expect(expired).toEqual(["first", "second"]);
  });

  it("is won by what settles the message first", async () => {
    const { time, expired, enter } = open({});
    const early = enter("early");
    const late = enter("late");
    time.scheduler.schedule(999, () => void early.settle());
    await time.advance(1000);
    expect(expired).toEqual(["late"]);
    expect(late.settle()).toBe(false);
    // Due at the same time as the deadline, and scheduled after it.
    const tied = enter("tied");
    const settled: boolean[] = [];
    time.scheduler.schedule(1000, () => void settled.push(tied.settle()));
    await time.advance(1000);
    expect(settled).toEqual([false]);
    expect(expired).toEqual(["late", "tied"]);
  });

  for (const deadlineMs of [null, Infinity]) {
    it(`does not exist when it is ${deadlineMs}`, async () => {
      const { time, enter, inFlight } = open({ deadlineMs, scheduler: { schedule: failing } });
      const entry = enter("first", "1");
      await time.advance(1e9);
      expect(entry.signal.aborted).toBe(false);
      expect(inFlight.hasCall("1")).toBe(true);
      expect(entry.settle()).toBe(true);
    });
  }
});

describe("scheduler that fails", () => {
  it("refuses a message whose deadline cannot be scheduled", () => {
    const { inFlight, admit } = open({ scheduler: { schedule: failing } });
    expect(admit("first", "1")).toEqual({ kind: "failed" });
    expect(inFlight.size).toBe(0);
    expect(inFlight.hasCall("1")).toBe(false);
  });

  it("does not run the deadline it scheduled before it threw", () => {
    const tasks: (() => void)[] = [];
    const { admit, expired, inFlight } = open({
      scheduler: {
        schedule(_, task) {
          tasks.push(task);
          throw new Error("scheduler");
        },
      },
    });
    expect(admit("first")).toEqual({ kind: "failed" });
    tasks[0]?.();
    expect(expired).toEqual([]);
    expect(inFlight.size).toBe(0);
  });

  it("refuses a message whose deadline fires at once", () => {
    const { inFlight, admit, expired } = open({
      maxOverdue: 1,
      scheduler: {
        schedule(_, task) {
          task();
          return () => {};
        },
      },
    });
    expect(admit("first", "1")).toEqual({ kind: "failed" });
    // Its handler never ran: it is not overdue.
    expect(admit("second")).toEqual({ kind: "failed" });
    expect(expired).toEqual([]);
    expect(inFlight.size).toBe(0);
    expect(inFlight.hasCall("1")).toBe(false);
  });

  it("refuses a message when the scheduler ends the registry", () => {
    let canceled = 0;
    const { inFlight, admit } = open({
      scheduler: {
        schedule() {
          inFlight.abortAll();
          return () => void canceled++;
        },
      },
    });
    expect(admit("first", "1")).toEqual({ kind: "closed" });
    expect(canceled).toBe(1);
    expect(inFlight.size).toBe(0);
  });

  it.each([
    ["returns", () => () => {}],
    ["throws", failing],
  ])("counts no orphan when the scheduler ends the registry and %s", (_, then) => {
    const orphans = createOrphans({ maxOrphanedPerIdentity: 1, maxOrphaned: 1 })("CS-1");
    const { inFlight, admit } = open({
      orphans,
      scheduler: {
        schedule() {
          inFlight.abortAll();
          return then();
        },
      },
    });
    expect(admit("first", "1")).toEqual({ kind: "closed" });
    // No handler ran: none outlived the registry.
    expect(orphans.full(0)).toBeUndefined();
  });

  it("holds the bound while the scheduler has another message admitted", () => {
    const admissions: string[] = [];
    const { inFlight, admit } = open({
      maxInFlight: 1,
      scheduler: {
        schedule() {
          admissions.push(admit("inner").kind);
          return () => {};
        },
      },
    });
    expect(admit("outer").kind).toBe("admitted");
    expect(admissions).toEqual(["full"]);
    expect(inFlight.size).toBe(1);
  });

  it("expires once when the deadline fires twice, or after the message settled", () => {
    const tasks: (() => void)[] = [];
    const { enter, expired, inFlight } = open({
      scheduler: {
        schedule(_, task) {
          tasks.push(task);
          return () => {};
        },
      },
    });
    enter("first");
    const second = enter("second");
    tasks[0]?.();
    tasks[0]?.();
    expect(second.settle()).toBe(true);
    tasks[1]?.();
    expect(second.signal.aborted).toBe(false);
    expect(expired).toEqual(["first"]);
    expect(inFlight.size).toBe(0);
  });

  it("settles and aborts when a deadline cannot be canceled", async () => {
    const cancels: (() => unknown)[] = [
      failing,
      () => Promise.reject(new Error("cancel")),
      undefined as unknown as () => void,
    ];
    let next = 0;
    const { enter, inFlight, expired } = open({
      maxInFlight: 8,
      scheduler: { schedule: () => cancels[next++ % cancels.length] as () => void },
    });
    for (const name of ["a", "b", "c"]) expect(enter(name).settle()).toBe(true);
    expect(inFlight.size).toBe(0);
    const entries = ["d", "e", "f"].map((name) => enter(name));
    inFlight.abortAll();
    expect(entries.map(({ signal }) => signal.aborted)).toEqual([true, true, true]);
    expect(inFlight.size).toBe(0);
    expect(expired).toEqual([]);
    await turn();
  });
});

describe("end of the registry", () => {
  it("aborts the messages in flight and no other", async () => {
    const { time, inFlight, enter, expired } = open({});
    const settled = enter("settled", "1");
    settled.settle();
    const pending = [enter("call", "2"), enter("send")];
    const cause = new Error("gone");
    inFlight.abortAll(cause);
    expect(settled.signal.aborted).toBe(false);
    for (const entry of pending) {
      expect(entry.signal.reason).toBe(cause);
      expect(entry.active).toBe(false);
      expect(entry.settle()).toBe(false);
    }
    expect(inFlight.size).toBe(0);
    expect(inFlight.hasCall("2")).toBe(false);
    expect(time.pending).toBe(0);
    await time.advance(5000);
    expect(expired).toEqual([]);
  });

  it("forgets the overdue messages, whose handlers may still run", async () => {
    const { time, inFlight, admit, enter } = open({ maxOverdue: 1 });
    const overdue = enter("overdue");
    await time.advance(1000);
    expect(admit("refused")).toEqual({ kind: "full", bound: "overdue" });
    inFlight.abortAll(new Error("gone"));
    expect(overdue.settle()).toBe(false);
    expect(admit("after")).toEqual({ kind: "closed" });
  });

  it("aborts with an AbortError without a cause", () => {
    const { inFlight, enter } = open({});
    const entry = enter("first");
    inFlight.abortAll();
    expect((entry.signal.reason as DOMException).name).toBe("AbortError");
  });

  it("admits nothing more, even below the bound", () => {
    const { inFlight, admit, enter, time } = open({});
    const entry = enter("first");
    inFlight.abortAll(new Error("gone"));
    expect(admit("second", "2")).toEqual({ kind: "closed" });
    expect(inFlight.hasCall("2")).toBe(false);
    expect(time.pending).toBe(0);
    inFlight.abortAll(new Error("again"));
    expect((entry.signal.reason as Error).message).toBe("gone");
  });

  it("is complete before the first abort listener runs", () => {
    const { inFlight, admit, enter } = open({});
    const [first, second] = [enter("first", "1"), enter("second", "2")];
    const seen: unknown[] = [];
    first.signal.addEventListener("abort", () => {
      seen.push(inFlight.size, inFlight.hasCall("2"), second.active, second.settle());
      seen.push(admit("third").kind);
      inFlight.abortAll(new Error("again"));
    });
    const cause = new Error("gone");
    inFlight.abortAll(cause);
    expect(seen).toEqual([0, false, false, false, "closed"]);
    expect(second.signal.reason).toBe(cause);
  });

  it("silences a deadline whose abort listener ends the registry", async () => {
    const { time, inFlight, enter, expired } = open({});
    const first = enter("first");
    enter("second");
    first.signal.addEventListener("abort", () => inFlight.abortAll());
    await time.advance(1000);
    expect(expired).toEqual([]);
    expect(inFlight.size).toBe(0);
  });
});

describe("abort listeners that throw", () => {
  // The runtime reports what a listener throws as an uncaught exception.
  const uncaught = watchUncaught();

  const breakSignal = (signal: AbortSignal, message: string) => {
    signal.addEventListener("abort", () => {
      throw new Error(message);
    });
    // Node.js calls it, and throws from `abort` what it throws.
    const { dispatchEvent } = signal;
    signal.dispatchEvent = (event) => {
      dispatchEvent.call(signal, event);
      throw new Error("dispatchEvent");
    };
  };

  it("do not keep a deadline from being told", async () => {
    const { time, inFlight, enter, expired } = open({});
    breakSignal(enter("first", "1").signal, "first");
    enter("second");
    await time.advance(1000);
    expect(expired).toEqual(["first", "second"]);
    expect(inFlight.size).toBe(0);
    expect(await uncaught()).toEqual(["first"]);
  });

  it("do not keep the other messages from being aborted", async () => {
    const { inFlight, enter } = open({});
    const entries = [enter("first"), enter("second")];
    for (const { signal } of entries) breakSignal(signal, "broken");
    inFlight.abortAll();
    expect(entries.map(({ signal }) => signal.aborted)).toEqual([true, true]);
    expect(await uncaught()).toEqual(["broken", "broken"]);
  });
});

describe("overshoot of the orphan bounds", () => {
  /** A registry that holds three handlers, the first one overdue. */
  async function fill(orphans: Orphans) {
    const { enter, admit, time, inFlight } = open({ orphans });
    const overdue = enter("overdue");
    await time.advance(1000);
    // The overdue one last: it is the one that a count of those in flight misses.
    const filled = [enter("b"), enter("c"), overdue];
    expect(admit("d")).toEqual({ kind: "full", bound: "in-flight" });
    return { filled, inFlight };
  }

  // Checked at admission, counted at the end of a registry: each registry open at
  // once may add up to maxInFlight + maxOverdue - 1 past a count one below the bound.
  it("reaches (bound - 1) + registries × 3 of the endpoint", async () => {
    const orphansOf = createOrphans({ maxOrphanedPerIdentity: 100, maxOrphaned: 2 });
    const below = open({ orphans: orphansOf("a") });
    below.enter("below");
    below.inFlight.abortAll();
    // Two registries admit while the count is one below the bound, then end together.
    const entries = [await fill(orphansOf("b")), await fill(orphansOf("c"))];
    for (const { inFlight } of entries) inFlight.abortAll();
    // 1 + 2 × 3 = 7 are counted: refused until 6 have ended.
    const next = orphansOf("c");
    const handlers = entries.flatMap(({ filled }) => filled);
    expect(handlers).toHaveLength(6);
    for (const entry of handlers.slice(0, 5)) {
      entry.settle();
      expect(next.full(0)).toBe("orphaned");
    }
    handlers[5]!.settle();
    expect(next.full(0)).toBeUndefined();
  });

  // The handlers that run in the other registries of an identity count as well:
  // its count reaches at most maxInFlight + maxOverdue - 1 past one below its bound.
  it("reaches (bound - 1) + 3 of an identity, whatever its registries", async () => {
    const orphansOf = createOrphans({ maxOrphanedPerIdentity: 2, maxOrphaned: 100 });
    const below = open({ orphans: orphansOf("x") });
    below.enter("below");
    below.inFlight.abortAll();
    const { filled, inFlight } = await fill(orphansOf("x"));
    const other = open({ orphans: orphansOf("x") });
    expect(other.admit("refused")).toEqual({ kind: "full", bound: "orphaned-per-identity" });
    inFlight.abortAll();
    // 1 + 3 = 4 are counted: refused until 3 have ended.
    for (const entry of filled.slice(0, 2)) {
      entry.settle();
      expect(other.admit("refused")).toEqual({ kind: "full", bound: "orphaned-per-identity" });
    }
    filled[2]!.settle();
    expect(other.admit("admitted").kind).toBe("admitted");
  });
});
