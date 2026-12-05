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
  readonly sequence: number;
  readonly run: () => void;
  /** Its place in the heap, -1 once run or canceled. */
  index: number;
}

const before = (a: Task, b: Task): boolean =>
  a.due < b.due || (a.due === b.due && a.sequence < b.sequence);

let channel: { readonly receiver: MessagePort; readonly sender: MessagePort } | undefined;
const waiting: (() => void)[] = [];
/** Resolves once the microtasks queued so far, and those they queue, have run. */
function settleMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    if (channel === undefined) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        const next = waiting.shift();
        // An idle port must not keep the process alive, a waiting one must.
        if (waiting.length === 0) (port1 as { unref?: () => void }).unref?.();
        next?.();
      };
      channel = { receiver: port1, sender: port2 };
    }
    if (waiting.length === 0) (channel.receiver as { ref?: () => void }).ref?.();
    waiting.push(resolve);
    channel.sender.postMessage(undefined);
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
  // A binary heap by due time, then scheduling order.
  const heap: Task[] = [];
  let sequence = 0;
  const place = (task: Task, index: number) => {
    heap[index] = task;
    task.index = index;
  };
  const up = (index: number) => {
    const task = heap[index]!;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!before(task, heap[parent]!)) break;
      place(heap[parent]!, index);
      index = parent;
    }
    place(task, index);
  };
  const down = (index: number) => {
    const task = heap[index]!;
    for (;;) {
      let child = 2 * index + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && before(heap[child + 1]!, heap[child]!)) child += 1;
      if (!before(heap[child]!, task)) break;
      place(heap[child]!, index);
      index = child;
    }
    place(task, index);
  };
  const remove = (task: Task) => {
    const index = task.index;
    if (index < 0) return;
    task.index = -1;
    const last = heap.pop()!;
    if (last === task) return;
    place(last, index);
    up(index);
    down(last.index);
  };
  let now = 0;
  let lastAdvance: Promise<void> = Promise.resolve();

  const nextDue = (limit: number): Task | undefined => {
    const next = heap[0];
    return next !== undefined && next.due <= limit ? next : undefined;
  };

  const run = async (ms: number): Promise<void> => {
    const end = now + ms;
    if (!Number.isFinite(end)) throw new RangeError("The time must remain a finite number");
    for (;;) {
      await settleMicrotasks();
      const task = nextDue(end);
      if (task === undefined) break;
      remove(task);
      now = task.due;
      task.run();
    }
    now = end;
  };

  return Object.freeze({
    clock: Object.freeze({ now: () => now, date: () => new Date(start + now) }),
    scheduler: Object.freeze({
      schedule(delayMs: number, task: () => void) {
        const scheduled: Task = {
          due: now + normalizeDelay(delayMs),
          sequence: sequence++,
          run: task,
          index: heap.length,
        };
        heap.push(scheduled);
        up(scheduled.index);
        return () => {
          remove(scheduled);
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
      return heap.length;
    },
  });
}
