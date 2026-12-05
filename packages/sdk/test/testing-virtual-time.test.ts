import { describe, expect, it } from "vite-plus/test";

import { createVirtualTime } from "../src/testing/index.js";
import type { Scheduler } from "../src/rpc/index.js";

describe("virtual clock", () => {
  it("starts at zero and at the Unix epoch", () => {
    const { clock } = createVirtualTime();
    expect(clock.now()).toBe(0);
    expect(clock.date()).toEqual(new Date(0));
  });

  it("advances the monotonic time and the wall clock together", async () => {
    const time = createVirtualTime({ start: new Date("2026-01-01T00:00:00Z") });
    await time.advance(1_500);
    await time.advance(0);
    expect(time.clock.now()).toBe(1_500);
    expect(time.clock.date().toISOString()).toBe("2026-01-01T00:00:01.500Z");
  });

  it("is not moved through the dates it takes and gives", () => {
    const start = new Date(1_000);
    const { clock } = createVirtualTime({ start });
    start.setTime(5_000);
    clock.date().setTime(9_000);
    expect(clock.date().getTime()).toBe(1_000);
  });

  it("throws on an invalid start date", () => {
    expect(() => createVirtualTime({ start: new Date(Number.NaN) })).toThrow(RangeError);
  });

  it.each([-1, Number.NaN, Infinity])("refuses to advance by %s ms", async (ms) => {
    const time = createVirtualTime();
    await expect(time.advance(ms)).rejects.toThrow(RangeError);
    expect(time.clock.now()).toBe(0);
  });

  it("refuses an advance beyond the finite numbers", async () => {
    const time = createVirtualTime();
    let runs = 0;
    time.scheduler.schedule(Infinity, () => {
      runs += 1;
    });
    // Only the turn of the second one tells that it goes too far.
    const first = time.advance(Number.MAX_VALUE);
    const second = time.advance(Number.MAX_VALUE);
    await first;
    await expect(second).rejects.toThrow(RangeError);
    expect(time.clock.now()).toBe(Number.MAX_VALUE);
    await time.advance(0);
    expect(runs).toBe(0);
    expect(time.pending).toBe(1);
  });

  it("advances after an advance that went too far", async () => {
    const time = createVirtualTime();
    const ran: number[] = [];
    await time.advance(Number.MAX_VALUE / 2);
    const task = Number.MAX_VALUE / 4;
    time.scheduler.schedule(task, () => ran.push(time.clock.now()));
    await expect(time.advance(Number.MAX_VALUE)).rejects.toThrow(RangeError);
    expect(time.clock.now()).toBe(Number.MAX_VALUE / 2);
    expect(ran).toEqual([]);
    await time.advance(task);
    expect(ran).toEqual([Number.MAX_VALUE / 2 + task]);
  });
});

describe("virtual scheduler", () => {
  it("runs the tasks due by due time, then in scheduling order", async () => {
    const time = createVirtualTime();
    const ran: [task: string, at: number][] = [];
    const schedule = (delayMs: number, task: string): void => {
      time.scheduler.schedule(delayMs, () => ran.push([task, time.clock.now()]));
    };
    schedule(20, "c");
    schedule(10, "a");
    schedule(20, "d");
    schedule(10, "b");
    schedule(21, "later");
    expect(time.pending).toBe(5);
    await time.advance(20);
    expect(ran).toEqual([
      ["a", 10],
      ["b", 10],
      ["c", 20],
      ["d", 20],
    ]);
    expect(time.pending).toBe(1);
    expect(time.clock.now()).toBe(20);
  });

  it("orders by due time tasks scheduled at different times", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    time.scheduler.schedule(30, () => ran.push("scheduled first"));
    await time.advance(10);
    time.scheduler.schedule(20, () => ran.push("scheduled second"));
    time.scheduler.schedule(10, () => ran.push("due first"));
    await time.advance(20);
    expect(ran).toEqual(["due first", "scheduled first", "scheduled second"]);
  });

  it("runs no task before advance, even without delay", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    time.scheduler.schedule(0, () => ran.push("zero"));
    time.scheduler.schedule(-5, () => ran.push("negative"));
    await Promise.resolve();
    expect(ran).toEqual([]);
    await time.advance(0);
    expect(ran).toEqual(["zero", "negative"]);
    expect(time.clock.now()).toBe(0);
  });

  it("runs in the same advance a task scheduled by a task", async () => {
    const time = createVirtualTime();
    const ran: number[] = [];
    const again = (): void => {
      ran.push(time.clock.now());
      time.scheduler.schedule(10, again);
    };
    time.scheduler.schedule(10, again);
    await time.advance(35);
    expect(ran).toEqual([10, 20, 30]);
    expect(time.pending).toBe(1);
  });

  it("cancels a task once, whatever the number of calls", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    const cancel = time.scheduler.schedule(10, () => ran.push("canceled"));
    const cancelRun = time.scheduler.schedule(10, () => ran.push("kept"));
    cancel();
    cancel();
    expect(time.pending).toBe(1);
    await time.advance(10);
    time.scheduler.schedule(10, () => {});
    cancelRun();
    expect(ran).toEqual(["kept"]);
    expect(time.pending).toBe(1);
  });

  it("does not run a task canceled by another one due at the same time", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    time.scheduler.schedule(10, () => cancel());
    const cancel = time.scheduler.schedule(10, () => ran.push("canceled"));
    await time.advance(10);
    expect(ran).toEqual([]);
  });

  it("runs many pending tasks by due time then scheduling order, cancellations included", async () => {
    const time = createVirtualTime();
    // A fixed Lehmer sequence: the same draws on every run.
    let seed = 266;
    const draw = (bound: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % bound;
    };
    const ran: number[] = [];
    const scheduled: { due: number; order: number }[] = [];
    const cancels: (() => void)[] = [];
    // Scheduled first, so it runs before every other task due at 25.
    time.scheduler.schedule(25, () => {
      ran.push(-1);
      cancels[victim]!();
    });
    for (let order = 0; order < 2_000; order += 1) {
      const due = draw(50);
      cancels.push(time.scheduler.schedule(due, () => ran.push(order)));
      scheduled.push({ due, order });
    }
    const canceled = new Set<number>();
    for (let order = 0; order < 2_000; order += 7) {
      cancels[order]!();
      canceled.add(order);
    }
    const victim = scheduled.findIndex(({ due, order }) => due === 25 && !canceled.has(order));
    expect(victim).toBeGreaterThanOrEqual(0);
    canceled.add(victim);
    scheduled.push({ due: 25, order: -1 });
    await time.advance(50);
    const expected = scheduled
      .filter(({ order }) => !canceled.has(order))
      .sort((a, b) => a.due - b.due || a.order - b.order)
      .map(({ order }) => order);
    expect(ran).toEqual(expected);
    expect(time.pending).toBe(0);
  });

  it("does not run a task canceled by one due at the same time among many", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    for (let index = 0; index < 100; index += 1) {
      time.scheduler.schedule(10 + (index % 3), () => ran.push(`other ${index}`));
    }
    time.scheduler.schedule(10, () => {
      ran.push("canceller");
      cancel();
    });
    const cancel = time.scheduler.schedule(10, () => ran.push("canceled"));
    await time.advance(20);
    expect(ran).toContain("canceller");
    expect(ran).not.toContain("canceled");
    expect(ran).toHaveLength(101);
    expect(time.pending).toBe(0);
  });

  it("keeps a delay above 2^31-1 ms, and an infinite one pending", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    time.scheduler.schedule(2 ** 31, () => ran.push("long"));
    time.scheduler.schedule(Infinity, () => ran.push("infinite"));
    await time.advance(2 ** 31 - 1);
    expect(ran).toEqual([]);
    await time.advance(1);
    expect(ran).toEqual(["long"]);
    expect(time.pending).toBe(1);
  });

  it("throws on a delay that is not a number", () => {
    const time = createVirtualTime();
    expect(() => time.scheduler.schedule(Number.NaN, () => {})).toThrow(RangeError);
    expect(time.pending).toBe(0);
  });

  it("rejects advance with the error of a task, and goes on from there", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    time.scheduler.schedule(10, () => {
      throw new Error("task failed");
    });
    time.scheduler.schedule(10, () => ran.push("next"));
    await expect(time.advance(50)).rejects.toThrow("task failed");
    expect(time.clock.now()).toBe(10);
    expect(ran).toEqual([]);
    await time.advance(0);
    expect(ran).toEqual(["next"]);
  });
});

/** A chain of 5,000 promise callbacks: waiting for a few turns would not settle it. */
async function longChain(): Promise<void> {
  for (let turn = 0; turn < 5_000; turn += 1) await Promise.resolve();
}

describe("virtual time and microtasks", () => {
  it("settles them between two tasks, at the time of the first", async () => {
    const time = createVirtualTime();
    const ran: [string, number][] = [];
    time.scheduler.schedule(10, () => {
      ran.push(["first", time.clock.now()]);
      void longChain().then(() => ran.push(["microtasks", time.clock.now()]));
    });
    time.scheduler.schedule(10, () => ran.push(["second", time.clock.now()]));
    time.scheduler.schedule(30, () => ran.push(["third", time.clock.now()]));
    await time.advance(40);
    expect(ran).toEqual([
      ["first", 10],
      ["microtasks", 10],
      ["second", 10],
      ["third", 30],
    ]);
  });

  it("settles them before the first task and before it resolves", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    void longChain().then(() => ran.push("before"));
    time.scheduler.schedule(10, () => {
      ran.push("task");
      void longChain().then(() => ran.push("after"));
    });
    await time.advance(10);
    expect(ran).toEqual(["before", "task", "after"]);
  });

  it("settles chained microtasks a task queues before the next task", async () => {
    const time = createVirtualTime();
    const ran: string[] = [];
    const chain = async (label: string): Promise<void> => {
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
      await Promise.resolve().then(() => {
        queueMicrotask(() => {
          void Promise.resolve().then(() => ran.push(label));
        });
      });
    };
    void chain("before");
    time.scheduler.schedule(10, () => {
      ran.push("first");
      void chain("after first");
    });
    time.scheduler.schedule(10, () => {
      ran.push("second");
      void chain("after second");
    });
    await time.advance(10);
    expect(ran).toEqual(["before", "first", "after first", "second", "after second"]);
  });

  it("runs a task that they schedule in time", async () => {
    const time = createVirtualTime();
    const sleep = (scheduler: Scheduler, ms: number): Promise<void> =>
      new Promise((resolve) => {
        scheduler.schedule(ms, resolve);
      });
    const woken: number[] = [];
    void (async () => {
      await longChain();
      for (const ms of [10, 10, 10]) {
        await sleep(time.scheduler, ms);
        woken.push(time.clock.now());
      }
    })();
    await time.advance(25);
    expect(woken).toEqual([10, 20]);
    expect(time.pending).toBe(1);
  });

  it("serializes two advances", async () => {
    const time = createVirtualTime();
    const ran: number[] = [];
    for (const delayMs of [10, 20, 30]) {
      time.scheduler.schedule(delayMs, () => ran.push(time.clock.now()));
    }
    const first = time.advance(15);
    const second = time.advance(10);
    await second;
    expect(time.clock.now()).toBe(25);
    expect(ran).toEqual([10, 20]);
    await first;
  });

  it("advances several times at once, each with its own clock, order and microtasks", async () => {
    // The channel that settles microtasks is shared by every time: three run
    // together, each task leaving a chain behind that must settle before the
    // next task of its own time.
    const chain = async (turns: number): Promise<void> => {
      for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
    };
    const times = [
      { target: 30, tasks: [20, 10, 10, 30] },
      { target: 25, tasks: [5, 25, 5, 15] },
      { target: 12, tasks: [12, 0, 12] },
    ].map(({ target, tasks }, instance) => {
      const time = createVirtualTime();
      const ran: string[] = [];
      tasks.forEach((delayMs, order) => {
        time.scheduler.schedule(delayMs, () => {
          ran.push(`task ${order} at ${time.clock.now()}`);
          void chain(500 * (instance + 1) + 37 * order).then(() =>
            ran.push(`chain ${order} at ${time.clock.now()}`),
          );
        });
      });
      return { time, target, ran };
    });

    await Promise.all(times.map(({ time, target }) => time.advance(target)));

    expect(times.map(({ time }) => time.clock.now())).toEqual([30, 25, 12]);
    expect(times.map(({ ran }) => ran)).toEqual([
      [
        "task 1 at 10",
        "chain 1 at 10",
        "task 2 at 10",
        "chain 2 at 10",
        "task 0 at 20",
        "chain 0 at 20",
        "task 3 at 30",
        "chain 3 at 30",
      ],
      [
        "task 0 at 5",
        "chain 0 at 5",
        "task 2 at 5",
        "chain 2 at 5",
        "task 3 at 15",
        "chain 3 at 15",
        "task 1 at 25",
        "chain 1 at 25",
      ],
      [
        "task 1 at 0",
        "chain 1 at 0",
        "task 0 at 12",
        "chain 0 at 12",
        "task 2 at 12",
        "chain 2 at 12",
      ],
    ]);
    expect(times.map(({ time }) => time.pending)).toEqual([0, 0, 0]);
  });

  it("runs an advance that follows a failed one", async () => {
    const time = createVirtualTime();
    time.scheduler.schedule(10, () => {
      throw new Error("task failed");
    });
    const first = time.advance(10);
    const second = time.advance(5);
    await expect(first).rejects.toThrow("task failed");
    await second;
    expect(time.clock.now()).toBe(15);
  });
});
