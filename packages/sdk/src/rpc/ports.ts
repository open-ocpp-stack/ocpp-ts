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

/**
 * What a transport rejects a write with, or throws, when it knows that no part
 * of the text left: the peer cannot have it. Give the reason as `cause`.
 */
export class NotTransmittedError extends Error {
  override readonly name = "NotTransmittedError";
}

/** One connection to a peer, which carries texts. */
export interface Transport {
  /**
   * Hands a text over, and resolves once the transport has taken it. A write
   * that fails may have sent all or part of the text: a session then does not
   * know the outcome (`outcome-unknown`), unless the write rejects, or throws, a
   * {@link NotTransmittedError}, which proves that the peer cannot have the text.
   */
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

/**
 * Schedules on timers. A task never runs early by the clock given: a timer that
 * fires before the delay has passed is followed by one for the rest, whether the
 * runtime fired it early (Node.js does) or one timer could not take the
 * whole delay.
 */
export function createTimerScheduler(host: TimerHost, clock: Pick<Clock, "now">): Scheduler {
  return Object.freeze({
    schedule(delayMs: number, task: () => void) {
      const waitMs = normalizeDelay(delayMs);
      const deadline = clock.now() + waitMs;
      let timer: unknown;
      const arm = (remainingMs: number): void => {
        // Runtimes truncate a fraction, which would take a second timer. Rounded
        // up, the rest is at least 1 ms, however small the difference.
        timer = host.setTimeout(
          () => {
            const now = clock.now();
            if (now < deadline) arm(deadline - now);
            else task();
          },
          Math.min(Math.ceil(remainingMs), LONGEST_TIMER_MS),
        );
      };
      // Not from the deadline: deadline - now may differ from the delay by a
      // rounding error, which would round up to 1 ms more.
      arm(waitMs);
      return () => host.clearTimeout(timer);
    },
  });
}

export const systemScheduler: Scheduler = createTimerScheduler(globalThis, systemClock);

export const uuidIds: IdGenerator = Object.freeze({ next: () => crypto.randomUUID() });
