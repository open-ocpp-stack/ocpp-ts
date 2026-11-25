import type { Clock, Scheduler } from "../rpc/index.js";
import { normalizeDelay } from "../rpc/ports.js";

/** A time that only moves when it is told to. */
export interface VirtualTime {
  /** Starts at 0 ms. `date()` gives the start date plus `now()`. */
  readonly clock: Clock;
  /** Runs its tasks during `advance` only. */
  readonly scheduler: Scheduler;
  /**
   * Moves the time forward by `ms` milliseconds and runs the tasks that fall
   * due, tasks scheduled meanwhile included, by due time and then in scheduling
   * order. Each task runs at its own due time.
   *
   * Microtasks settle before the first task, between two tasks and before the
   * returned promise resolves: `advance` then waits for a message on a
   * `MessageChannel`, which the runtime delivers once the microtask queue is
   * empty, however long the promise chains are. It waits for no time and
   * replaces no global. What it does not wait for: timers of the runtime, I/O,
   * and promises that depend on them (`fetch`, `crypto.subtle`). A chain of
   * microtasks, or of tasks without delay, that never ends never lets it resolve.
   *
   * Concurrent calls run one after the other. Rejects with the error of a task
   * that throws: the time stays at that task, and the tasks left stay pending.
   * Rejects with a `RangeError` when `ms` is not a finite number from 0, or when
   * the time would no longer be finite once the calls before it have run: the
   * time does not move then.
   */
  advance(ms: number): Promise<void>;
  /** The number of tasks scheduled, neither run nor canceled. */
  readonly pending: number;
}

interface Task {
  readonly due: number;
  readonly run: () => void;
}

/** Resolves once the microtasks queued so far, and those they queue, have run. */
function settleMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      // An open port would keep the process alive.
      port1.close();
      resolve();
    };
    port2.postMessage(undefined);
  });
}

/**
 * Creates a time under the control of a test, with the ports that read it.
 *
 * @param options.start The wall-clock date at 0 ms, the Unix epoch by default.
 * Throws a `RangeError` on an invalid date.
 */
export function createVirtualTime(options: { readonly start?: Date } = {}): VirtualTime {
  const start = options.start?.getTime() ?? 0;
  if (Number.isNaN(start)) throw new RangeError("The start must be a valid date");
  // In scheduling order.
  const tasks = new Set<Task>();
  let now = 0;
  let lastAdvance: Promise<void> = Promise.resolve();

  const nextDue = (limit: number): Task | undefined => {
    let next: Task | undefined;
    for (const task of tasks) {
      if (task.due <= limit && (next === undefined || task.due < next.due)) next = task;
    }
    return next;
  };

  const run = async (ms: number): Promise<void> => {
    const end = now + ms;
    if (!Number.isFinite(end)) throw new RangeError("The time must remain a finite number");
    for (;;) {
      await settleMicrotasks();
      const task = nextDue(end);
      if (task === undefined) break;
      tasks.delete(task);
      now = task.due;
      task.run();
    }
    now = end;
  };

  return Object.freeze({
    clock: Object.freeze({ now: () => now, date: () => new Date(start + now) }),
    scheduler: Object.freeze({
      schedule(delayMs: number, task: () => void) {
        const scheduled = { due: now + normalizeDelay(delayMs), run: task };
        tasks.add(scheduled);
        return () => {
          tasks.delete(scheduled);
        };
      },
    }),
    async advance(ms: number) {
      if (!Number.isFinite(ms) || ms < 0) {
        throw new RangeError("The time only advances by a finite number of milliseconds from 0");
      }
      const advance = lastAdvance.then(() => run(ms));
      lastAdvance = advance.catch(() => {});
      await advance;
    },
    get pending() {
      return tasks.size;
    },
  });
}
