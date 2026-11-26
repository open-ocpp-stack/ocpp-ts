import { describe, expect, it } from "vite-plus/test";

import { createTimerScheduler, systemClock, systemScheduler, uuidIds } from "../src/rpc/ports.js";
import type { TimerHost } from "../src/rpc/ports.js";

const LONGEST_TIMER = 2 ** 31 - 1;

/**
 * A timer host that never waits: the test fires the only armed timer, which
 * moves the clock by the delay of the timer plus how late it fires, or by less
 * than its delay when `lateMs` is negative.
 */
function manualTimers(startMs = 0) {
  const armed = new Map<number, { task: () => void; delayMs: number }>();
  const delays: number[] = [];
  let next = 0;
  let now = startMs;
  const clock = { now: () => now };
  const host: TimerHost = {
    setTimeout(task, delayMs) {
      next += 1;
      armed.set(next, { task, delayMs });
      delays.push(delayMs);
      return next;
    },
    clearTimeout(id) {
      armed.delete(id as number);
    },
  };
  const fire = (lateMs = 0): void => {
    const [entry] = armed;
    if (entry === undefined) throw new Error("No timer is armed");
    armed.delete(entry[0]);
    now += entry[1].delayMs + lateMs;
    entry[1].task();
  };
  const scheduler = createTimerScheduler(host, clock);
  return { scheduler, clock, delays, fire, armed: () => armed.size };
}

describe("default clock", () => {
  it("reads a monotonic time in milliseconds", () => {
    const before = performance.now();
    const first = systemClock.now();
    const second = systemClock.now();
    expect(first).toBeGreaterThanOrEqual(before);
    expect(second).toBeGreaterThanOrEqual(first);
    expect(performance.now()).toBeGreaterThanOrEqual(second);
  });

  it("reads the wall clock apart from the monotonic time", () => {
    const before = Date.now();
    const date = systemClock.date();
    expect(date).toBeInstanceOf(Date);
    expect(date.getTime()).toBeGreaterThanOrEqual(before);
    expect(date.getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe("default scheduler", () => {
  it("runs a task on the timers of the runtime", async () => {
    let ran = false;
    await new Promise<void>((resolve) => {
      systemScheduler.schedule(1, () => {
        ran = true;
        resolve();
      });
      expect(ran).toBe(false);
    });
    expect(ran).toBe(true);
  });

  it("cancels a task on the timers of the runtime", async () => {
    const ran: string[] = [];
    const cancel = systemScheduler.schedule(0, () => ran.push("canceled"));
    cancel();
    cancel();
    await new Promise<void>((resolve) => {
      systemScheduler.schedule(1, resolve);
    });
    expect(ran).toEqual([]);
  });

  it("does not run a task before a delay above 2^31-1 ms", () => {
    const { scheduler, delays, fire, armed } = manualTimers();
    let runs = 0;
    scheduler.schedule(2 * LONGEST_TIMER + 5, () => {
      runs += 1;
    });
    fire();
    fire();
    expect(runs).toBe(0);
    fire();
    expect(runs).toBe(1);
    expect(delays).toEqual([LONGEST_TIMER, LONGEST_TIMER, 5]);
    expect(armed()).toBe(0);
  });

  it("uses one timer for the longest delay a timer takes", () => {
    const { scheduler, delays, fire } = manualTimers();
    let runs = 0;
    scheduler.schedule(LONGEST_TIMER, () => {
      runs += 1;
    });
    fire();
    expect(runs).toBe(1);
    expect(delays).toEqual([LONGEST_TIMER]);
  });

  it("arms no timer for an infinite delay, and its cancel does nothing", () => {
    const { scheduler, fire, armed } = manualTimers();
    const ran: string[] = [];
    const cancel = scheduler.schedule(Infinity, () => ran.push("infinite"));
    expect(armed()).toBe(0);
    scheduler.schedule(5, () => ran.push("finite"));
    cancel();
    cancel();
    expect(armed()).toBe(1);
    fire();
    expect(ran).toEqual(["finite"]);
    expect(armed()).toBe(0);
  });

  it("throws a RangeError on a NaN delay and arms no timer", () => {
    const { scheduler, armed } = manualTimers();
    expect(() => scheduler.schedule(Number.NaN, () => {})).toThrow(RangeError);
    expect(armed()).toBe(0);
  });

  it("cancels a long delay between two timers", () => {
    const { scheduler, fire, armed } = manualTimers();
    const cancel = scheduler.schedule(LONGEST_TIMER + 1, () => {
      throw new Error("The canceled task ran");
    });
    fire();
    expect(armed()).toBe(1);
    cancel();
    expect(armed()).toBe(0);
  });

  it("cancels one task only, however often, even once it has run", () => {
    const { scheduler, fire, armed } = manualTimers();
    const cancel = scheduler.schedule(1, () => {});
    fire();
    scheduler.schedule(1, () => {});
    cancel();
    cancel();
    expect(armed()).toBe(1);
  });

  it("rounds a fraction up and a negative delay to zero", () => {
    const { scheduler, delays } = manualTimers();
    scheduler.schedule(1.2, () => {});
    scheduler.schedule(-5, () => {});
    scheduler.schedule(-Infinity, () => {});
    expect(delays).toEqual([2, 0, 0]);
  });

  it.each([10, 1.2, 2 * LONGEST_TIMER + 5])(
    "waits for the rest of %s ms when a timer fires early by the clock",
    (delayMs) => {
      const { scheduler, clock, fire, armed } = manualTimers(0.5);
      const ranAt: number[] = [];
      scheduler.schedule(delayMs, () => ranAt.push(clock.now()));
      for (let turn = 0; turn < 20 && armed() > 0; turn += 1) fire(-0.9);
      expect(ranAt).toHaveLength(1);
      expect(ranAt[0]).toBeGreaterThanOrEqual(0.5 + delayMs);
      expect(armed()).toBe(0);
    },
  );

  it("rounds the rest up to a whole number of milliseconds", () => {
    const { scheduler, delays, fire, armed } = manualTimers();
    let runs = 0;
    scheduler.schedule(10, () => {
      runs += 1;
    });
    fire(-2.25);
    expect(runs).toBe(0);
    expect(delays).toEqual([10, 3]);
    fire();
    expect(runs).toBe(1);
    expect(armed()).toBe(0);
  });

  it("ends when the rest is the smallest the clock can tell", () => {
    const { scheduler, delays, fire } = manualTimers();
    let runs = 0;
    scheduler.schedule(1, () => {
      runs += 1;
    });
    fire(-Number.EPSILON);
    expect(runs).toBe(0);
    fire(-0.5);
    expect(runs).toBe(1);
    expect(delays).toEqual([1, 1]);
  });

  it("takes the time that a late timer took off a long delay", () => {
    const { scheduler, delays, fire, armed } = manualTimers();
    let runs = 0;
    scheduler.schedule(LONGEST_TIMER + 100, () => {
      runs += 1;
    });
    fire(40);
    expect(delays).toEqual([LONGEST_TIMER, 60]);
    fire(40);
    expect(runs).toBe(1);
    expect(armed()).toBe(0);
  });

  it("runs a task on the first timer when it fires late", () => {
    const { scheduler, delays, fire } = manualTimers();
    let runs = 0;
    scheduler.schedule(LONGEST_TIMER + 100, () => {
      runs += 1;
    });
    fire(100);
    expect(runs).toBe(1);
    expect(delays).toEqual([LONGEST_TIMER]);
  });

  // (start + 10) - start is above 10 from 6.603 and 9.1, and below 10 from 6.004 and 8.4.
  it.each([6.603, 9.1, 6.004, 8.4])("uses one timer of the exact delay from %s", (startMs) => {
    const { scheduler, delays, fire, armed } = manualTimers(startMs);
    let runs = 0;
    scheduler.schedule(10, () => {
      runs += 1;
    });
    fire();
    expect(runs).toBe(1);
    expect(delays).toEqual([10]);
    expect(armed()).toBe(0);
  });

  it.each([0, -5])("runs a task delayed by %s ms on the first timer", (delayMs) => {
    const { scheduler, delays, fire } = manualTimers(0.7);
    let runs = 0;
    scheduler.schedule(delayMs, () => {
      runs += 1;
    });
    expect(runs).toBe(0);
    fire();
    expect(runs).toBe(1);
    expect(delays).toEqual([0]);
  });

  it("cancels a task whose timer fired early", () => {
    const { scheduler, fire, armed } = manualTimers();
    const cancel = scheduler.schedule(10, () => {
      throw new Error("The canceled task ran");
    });
    fire(-0.5);
    expect(armed()).toBe(1);
    cancel();
    expect(armed()).toBe(0);
  });

  it("throws on a delay that is not a number", () => {
    const { scheduler, armed } = manualTimers();
    expect(() => scheduler.schedule(Number.NaN, () => {})).toThrow(RangeError);
    expect(armed()).toBe(0);
  });
});

describe("default ids", () => {
  it("are distinct UUIDs", () => {
    const ids = Array.from({ length: 100 }, () => uuidIds.next());
    expect(new Set(ids).size).toBe(100);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});
