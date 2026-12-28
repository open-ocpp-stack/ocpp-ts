import type { BindingDiagnostic } from "../validation/extensions.js";
/** Reads the time. The two readings are independent. */
export interface Clock {
  /** Monotonic time in milliseconds, for durations. Its origin is arbitrary. */
  now(): number;
  /**
   * Wall-clock time, for timestamps. It may go back. Not read for an event of a session that
   * no one gets: count neither on a call for each event, nor on what a call would do.
   */
  date(): Date;
}

/** Runs tasks later. */
export interface Scheduler {
  /**
   * Runs `task` once after `delayMs` milliseconds, and never synchronously. A
   * negative delay counts as 0. A task with an infinite delay never runs, and
   * does not keep the process alive. Throws a `RangeError` on `NaN`.
   *
   * @returns Cancels the task. Further calls, and calls once the task has run,
   * do nothing.
   */
  schedule(delayMs: number, task: () => void): () => void;
}

/**
 * Gives message ids.
 *
 * Contract: a generator must not give an id twice for the CALLs (and the SENDs
 * on 2.1) of one endpoint to one station identity, over all its connections. The
 * editions say so with MUST: J16 §4.1.4 as J16E §3.1 replaces it, P4-201 §4.1.4,
 * and P4-21 §4.1.4 for CALLs and SENDs. Their MAY for the id of a retried message
 * does not loosen this contract: a session never sends a message again.
 *
 * An endpoint only catches a repeat of the last 256 ids it gave to the identity,
 * and asks again then. An id repeated after 256 others is sent, and a late reply
 * to the first message with it may then settle the new CALL. Beyond 1,024
 * disconnected identities, it forgets those of the identity disconnected first,
 * which then starts again with nothing remembered (docs/rpc.md, "Message ids and
 * late replies").
 *
 * The default gives random version 4 UUIDs (`crypto.randomUUID()`): a repeat is
 * improbable, not excluded. `createSeededIds` of `/testing` is for tests only.
 */
export interface IdGenerator {
  /**
   * Gives a new id of 1 to 36 characters, the limits of `/wire` (docs/ocpp-j-codec.md).
   * `"-1"` is reserved for the answers to a frame whose id cannot be read: a session
   * asks again when given it, as for an id in use.
   */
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
 * of the text left: the peer cannot have it. Give the reason as `cause`. A
 * session recognizes it with `instanceof`: one from another installed copy of
 * this package is not recognized, and leaves the outcome unknown.
 */
export class NotTransmittedError extends Error {
  override readonly name = "NotTransmittedError";
}

/**
 * What a channel's `encode` gives when its binding cannot carry the payload of a
 * CALL (ADR 0020): the CALL is refused as `invalid-payload`, never as
 * `transport`. It names where and which constraint, never a value.
 */
export class PayloadRefusedError extends Error {
  override readonly name = "PayloadRefusedError";
  readonly diagnostic: BindingDiagnostic;

  constructor(diagnostic: BindingDiagnostic) {
    super(
      `The binding refuses the payload: ${diagnostic.keyword} at ${JSON.stringify(diagnostic.instancePath)}`,
    );
    const { instancePath, keyword, category } = diagnostic;
    this.diagnostic = Object.freeze({ instancePath, keyword, category });
  }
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
      // A timer would never run the task, and would keep the process alive.
      if (waitMs === Infinity) return () => {};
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
