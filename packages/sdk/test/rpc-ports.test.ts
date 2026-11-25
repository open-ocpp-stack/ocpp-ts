import { describe, expect, it } from "vite-plus/test";

import { createTimerScheduler, systemClock, systemScheduler, uuidIds } from "../src/rpc/ports.js";
import type { TimerHost } from "../src/rpc/ports.js";

const LONGEST_TIMER = 2 ** 31 - 1;

/** A timer host that never waits: the test fires the only armed timer. */
function manualTimers() {
  const armed = new Map<number, { task: () => void; delayMs: number }>();
  const delays: number[] = [];
  let next = 0;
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
  const fire = (): void => {
    const [entry] = armed;
    if (entry === undefined) throw new Error("No timer is armed");
    armed.delete(entry[0]);
    entry[1].task();
  };
  return { host, delays, fire, armed: () => armed.size };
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
    const { host, delays, fire, armed } = manualTimers();
    let runs = 0;
    createTimerScheduler(host).schedule(2 * LONGEST_TIMER + 5, () => {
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
    const { host, delays, fire } = manualTimers();
    let runs = 0;
    createTimerScheduler(host).schedule(LONGEST_TIMER, () => {
      runs += 1;
    });
    fire();
    expect(runs).toBe(1);
    expect(delays).toEqual([LONGEST_TIMER]);
  });

  it("never runs a task after an infinite delay", () => {
    const { host, fire, armed } = manualTimers();
    let runs = 0;
    const cancel = createTimerScheduler(host).schedule(Infinity, () => {
      runs += 1;
    });
    for (let turn = 0; turn < 10; turn += 1) fire();
    expect(runs).toBe(0);
    cancel();
    expect(armed()).toBe(0);
  });

  it("cancels a long delay between two timers", () => {
    const { host, fire, armed } = manualTimers();
    const cancel = createTimerScheduler(host).schedule(LONGEST_TIMER + 1, () => {
      throw new Error("The canceled task ran");
    });
    fire();
    expect(armed()).toBe(1);
    cancel();
    expect(armed()).toBe(0);
  });

  it("cancels one task only, however often, even once it has run", () => {
    const { host, fire, armed } = manualTimers();
    const scheduler = createTimerScheduler(host);
    const cancel = scheduler.schedule(1, () => {});
    fire();
    scheduler.schedule(1, () => {});
    cancel();
    cancel();
    expect(armed()).toBe(1);
  });

  it("rounds a fraction up and a negative delay to zero", () => {
    const { host, delays } = manualTimers();
    const scheduler = createTimerScheduler(host);
    scheduler.schedule(1.2, () => {});
    scheduler.schedule(-5, () => {});
    expect(delays).toEqual([2, 0]);
  });

  it("throws on a delay that is not a number", () => {
    const { host, armed } = manualTimers();
    expect(() => createTimerScheduler(host).schedule(Number.NaN, () => {})).toThrow(RangeError);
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
