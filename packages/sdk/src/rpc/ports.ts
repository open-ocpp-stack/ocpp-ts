/** Reads the time. The two readings are independent. */
export interface Clock {
  /** Monotonic time in milliseconds, for durations. Its origin is arbitrary. */
  now(): number;
  /** Wall-clock time, for timestamps. It may go back. */
  date(): Date;
}

/** Runs tasks later. */
export interface Scheduler {
  /**
   * Runs `task` once after `delayMs` milliseconds, and never synchronously. A
   * negative delay counts as 0 and an infinite one never ends. Throws a
   * `RangeError` on `NaN`.
   *
   * @returns Cancels the task. Further calls, and calls once the task has run,
   * do nothing.
   */
  schedule(delayMs: number, task: () => void): () => void;
}

/** Gives message ids. */
export interface IdGenerator {
  /** Gives a new id of 1 to 36 characters, the limits of `/wire` (docs/ocpp-j-codec.md). */
  next(): string;
}

/** What a transport tells its user. */
export interface TransportListener {
  /** A text was received. */
  message(raw: string): void;
  /** The connection ended. */
  closed(cause?: unknown): void;
}

/** One connection to a peer, which carries texts. */
export interface Transport {
  /** Hands a text over. Rejects only if the text was not handed over. */
  write(raw: string): Promise<void>;
  /** Sets the listener of the connection. */
  subscribe(listener: TransportListener): void;
  /** Ends the connection. */
  close(): void;
}

/** The timers of a runtime. */
export interface TimerHost {
  setTimeout(task: () => void, delayMs: number): unknown;
  clearTimeout(id: unknown): void;
}

/** The longest delay a timer takes: a longer one would fire at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** The delay to wait for, never negative. Throws a `RangeError` on `NaN`. */
export function normalizeDelay(delayMs: number): number {
  if (Number.isNaN(delayMs)) throw new RangeError("The delay of a task must be a number");
  return Math.max(0, delayMs);
}

export const systemClock: Clock = Object.freeze({
  now: () => performance.now(),
  date: () => new Date(),
});

/** Schedules on timers, with several in a row for a delay that one cannot take. */
export function createTimerScheduler(host: TimerHost): Scheduler {
  return Object.freeze({
    schedule(delayMs: number, task: () => void) {
      let timer: unknown;
      const arm = (remainingMs: number): void => {
        const waitMs = Math.min(remainingMs, LONGEST_TIMER_MS);
        timer = host.setTimeout(() => {
          if (remainingMs > waitMs) arm(remainingMs - waitMs);
          else task();
        }, waitMs);
      };
      // Runtimes truncate a fraction, which would end the delay early.
      arm(Math.ceil(normalizeDelay(delayMs)));
      return () => host.clearTimeout(timer);
    },
  });
}

export const systemScheduler: Scheduler = createTimerScheduler(globalThis);

export const uuidIds: IdGenerator = Object.freeze({ next: () => crypto.randomUUID() });
