// The capture every Lab exchange shares (#32): a bounded ring of what was sent
// and received, what it lost per direction, and waits that say when they cannot
// answer instead of answering wrong.
import type { Result } from "../model/index.js";
import { systemClock } from "../rpc/ports.js";
import type { Clock, Scheduler } from "../rpc/ports.js";

/** What every captured entry carries, in the order of its exchange. */
export interface LabEntry {
  /** From 1, one per entry, both directions. */
  readonly sequence: number;
  readonly direction: "sent" | "received";
  /**
   * The monotonic clock of the exchange, `now()`, when the entry was sent or
   * read: for durations, not a timestamp.
   */
  readonly at: number;
  /** The wall-clock time of the same moment, `date()`, in ISO 8601 and UTC. It may go back. */
  readonly timestamp: string;
}

/** The time of the clock, or of the system when the clock given gives none. */
export function timestampOf(clock: Clock): string {
  try {
    return Date.prototype.toISOString.call(clock.date());
  } catch {
    return systemClock.date().toISOString();
  }
}

/** Gives `entry` to a listener, whose throw or rejection goes nowhere. */
async function tell<F>(listener: (entry: F) => unknown, entry: F): Promise<void> {
  try {
    await listener(entry);
  } catch {
    // A listener observes: the exchange goes on without it.
  }
}

/**
 * The entries a capture no longer holds: always the oldest, so every entry up
 * to `through` is lost and every later one is kept.
 */
export interface LabLost {
  readonly sent: number;
  readonly received: number;
  /** The highest sequence lost, `0` when none was. */
  readonly through: number;
  /** The highest sequence of a received entry lost, `0` when none was. */
  readonly receivedThrough: number;
}

/**
 * A received entry the wait would have had to read is no longer kept: the
 * capture cannot tell what came first, so the wait answers nothing.
 */
export interface LabCaptureOverflow {
  readonly kind: "capture-overflow";
  /** The highest sequence of a received entry lost. */
  readonly receivedThrough: number;
}

export interface LabWaitOptions<F extends LabEntry = LabEntry> {
  /** Milliseconds to wait, on the scheduler of the exchange: finite and above 0. */
  readonly timeoutMs: number;
  /**
   * Which received entry counts. Default: any. A predicate that throws rejects
   * this wait with its error and no other.
   */
  readonly match?: (entry: F) => boolean;
  /**
   * Only entries after this sequence count. Default: after the last entry a
   * wait returned, so that successive waits read in order. The cursor is
   * shared: two waits in flight at once start from the same entry, and the
   * later to settle moves it, so give `after` to waits run concurrently.
   */
  readonly after?: number;
}

/**
 * Bounds of what a capture keeps. Past either, the oldest entries are evicted;
 * an entry larger than `maxCapturedBytes` alone is lost with every entry before
 * it. A capture holds what was on the wire, credentials and personal data
 * included: treat it as such.
 */
export interface LabCaptureLimits {
  /** Entries kept, both directions. Default 1,024. */
  readonly maxCapturedFrames?: number;
  /** UTF-8 bytes of the texts kept. Default 1,048,576. */
  readonly maxCapturedBytes?: number;
}

const DEFAULT_MAX_FRAMES = 1024;
const DEFAULT_MAX_BYTES = 1_048_576;

export function checkCaptureLimits(limits: LabCaptureLimits | undefined) {
  const maxFrames = limits?.maxCapturedFrames ?? DEFAULT_MAX_FRAMES;
  const maxBytes = limits?.maxCapturedBytes ?? DEFAULT_MAX_BYTES;
  for (const [name, value] of [
    ["maxCapturedFrames", maxFrames],
    ["maxCapturedBytes", maxBytes],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(`${name} must be a positive integer`);
    }
  }
  return { maxFrames, maxBytes };
}

/** The fields of an entry its capture does not set, member by member of a union. */
type EntryFields<F> = F extends unknown ? Omit<F, "sequence" | "at" | "timestamp"> : never;

type Stop<E> = { readonly ended: E } | LabCaptureOverflow | "timeout";
type Outcome<F, E> = F | Stop<E>;

/** How a wait ended without an entry. */
export type LabWaitEnd<E> =
  | { readonly kind: "timeout" }
  | ({ readonly kind: "ended" } & { readonly ended: E })
  | LabCaptureOverflow;

interface Waiter<F> {
  readonly after: number;
  readonly match: (entry: F) => boolean;
  readonly settle: (outcome: Outcome<F, never> | { readonly ended: unknown }) => void;
  readonly fail: (error: unknown) => void;
}

export interface Capture<F extends LabEntry, E> {
  /** Records an entry, freezing it; a received one reaches the waits in flight. */
  record(fields: EntryFields<F>, bytes: number): F;
  held(): readonly F[];
  lost(): LabLost;
  /** Ends the exchange: every wait in flight, and every later one, ends with `ended`. */
  end(ended: E): void;
  readonly ended: E | undefined;
  /** The first received entry that matches, or how the wait ended. */
  next(options: LabWaitOptions<F>): Promise<Result<F, LabWaitEnd<E>>>;
  /** Succeeds when no received entry matched within the time and the exchange went on. */
  silence(
    options: LabWaitOptions<F>,
  ): Promise<Result<void, { readonly kind: "entry"; readonly entry: F } | LabWaitEnd<E>>>;
}

/** A capture on the clock and scheduler of its exchange. */
export function createCapture<F extends LabEntry, E>(
  ports: { readonly clock: Clock; readonly scheduler: Scheduler },
  limits: LabCaptureLimits | undefined,
  /** Given each entry once, in the order of the sequences, after the waits. */
  listener?: (entry: F) => unknown,
): Capture<F, E> {
  const { maxFrames, maxBytes } = checkCaptureLimits(limits);
  // A ring: `kept[head]` is the oldest entry held; every slot before `head` is
  // `undefined`, released at eviction.
  const kept: (F | undefined)[] = [];
  const sizes: number[] = [];
  let head = 0;
  let keptBytes = 0;
  const lostCount = { sent: 0, received: 0 };
  let lostThrough = 0;
  let lostReceivedThrough = 0;
  let sequence = 0;
  let cursor = 0;
  let ended: { readonly ended: E } | undefined;
  const waiters = new Set<Waiter<F>>();
  // The listener may send, close or have an entry received at once. It runs after
  // the waits, whose outcome it cannot change then. What is recorded while it runs,
  // or while a predicate does, waits: it gets the entries in order, and is never
  // entered again.
  const untold: F[] = [];
  let busy = false;
  const thenTell = (entry: F, dispatch: () => void) => {
    if (listener === undefined) return dispatch();
    untold.push(entry);
    if (busy) return dispatch();
    busy = true;
    try {
      dispatch();
    } finally {
      for (let next = untold.shift(); next !== undefined; next = untold.shift()) {
        void tell(listener, next);
      }
      busy = false;
    }
  };
  /** Gives a received entry to the waits in flight. */
  const dispatch = (entry: F) => {
    for (const waiter of waiters) {
      if (entry.sequence <= waiter.after) continue;
      let matched: boolean;
      try {
        matched = waiter.match(entry);
      } catch (error) {
        // The caller's predicate: its error is that wait's, never the exchange's.
        waiter.fail(error);
        continue;
      }
      if (matched) waiter.settle(entry);
    }
  };

  const lose = (entry: F) => {
    lostCount[entry.direction] += 1;
    lostThrough = entry.sequence;
    if (entry.direction === "received") lostReceivedThrough = entry.sequence;
  };
  const evict = () => {
    lose(kept[head]!);
    keptBytes -= sizes[head]!;
    // Released now, not at the next compaction: what the capture references is
    // what its bounds say it holds.
    kept[head] = undefined;
    head += 1;
    // Compact once half the array is gone: amortized O(1) per entry.
    if (head > 64 && head * 2 > kept.length) {
      kept.splice(0, head);
      sizes.splice(0, head);
      head = 0;
    }
  };

  const record = (fields: EntryFields<F>, bytes: number): F => {
    sequence += 1;
    const { clock } = ports;
    const times = { at: clock.now(), timestamp: timestampOf(clock) };
    const entry = Object.freeze({ sequence, ...times, ...fields }) as F;
    if (bytes > maxBytes) {
      // Kept, it would leave a gap in the sequences: everything before goes too.
      while (head < kept.length) evict();
      lose(entry);
    } else {
      while (kept.length - head >= maxFrames || keptBytes + bytes > maxBytes) evict();
      kept.push(entry);
      sizes.push(bytes);
      keptBytes += bytes;
    }
    thenTell(entry, () => {
      if (entry.direction === "received") dispatch(entry);
    });
    return entry;
  };

  const wait = (options: LabWaitOptions<F>): Promise<Outcome<F, E>> => {
    const { timeoutMs } = options;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError("timeoutMs must be a finite number above 0");
    }
    if (options.after !== undefined && !Number.isSafeInteger(options.after)) {
      throw new TypeError("after must be a sequence");
    }
    if (options.match !== undefined && typeof options.match !== "function") {
      throw new TypeError("match must be a function");
    }
    const after = options.after ?? cursor;
    const match = options.match ?? (() => true);
    const isReceived = (entry: F) => entry.direction === "received" && match(entry);
    if (lostReceivedThrough > after) {
      return Promise.resolve({ kind: "capture-overflow", receivedThrough: lostReceivedThrough });
    }
    for (let index = head; index < kept.length; index += 1) {
      const entry = kept[index]!;
      if (entry.sequence > after && isReceived(entry)) return Promise.resolve(entry);
    }
    if (ended !== undefined) return Promise.resolve(ended);
    return new Promise((resolve, reject) => {
      const done = () => {
        if (!waiters.delete(waiter)) return false;
        unschedule();
        return true;
      };
      const waiter: Waiter<F> = {
        after,
        match: isReceived,
        settle: (outcome) => {
          if (done()) resolve(outcome as Outcome<F, E>);
        },
        fail: (error) => {
          if (done()) reject(error);
        },
      };
      waiters.add(waiter);
      const unschedule = ports.scheduler.schedule(timeoutMs, () => waiter.settle("timeout"));
    });
  };

  const isStop = (outcome: Outcome<F, E>): outcome is Stop<E> =>
    typeof outcome !== "object" || !("sequence" in outcome);
  const end = (outcome: Stop<E>): LabWaitEnd<E> =>
    outcome === "timeout"
      ? { kind: "timeout" }
      : "kind" in outcome
        ? outcome
        : { kind: "ended", ended: outcome.ended };

  return {
    record,
    held: () => kept.slice(head) as F[],
    lost: () =>
      Object.freeze({
        sent: lostCount.sent,
        received: lostCount.received,
        through: lostThrough,
        receivedThrough: lostReceivedThrough,
      }),
    end(value) {
      if (ended !== undefined) return;
      ended = Object.freeze({ ended: value });
      for (const waiter of waiters) waiter.settle(ended);
    },
    get ended() {
      return ended?.ended;
    },
    async next(options) {
      const outcome = await wait(options);
      if (isStop(outcome)) return { ok: false, error: end(outcome) };
      cursor = Math.max(cursor, outcome.sequence);
      return { ok: true, value: outcome };
    },
    async silence(options) {
      const outcome = await wait(options);
      if (outcome === "timeout") return { ok: true, value: undefined };
      if (isStop(outcome)) return { ok: false, error: end(outcome) };
      cursor = Math.max(cursor, outcome.sequence);
      return { ok: false, error: { kind: "entry", entry: outcome } };
    },
  };
}
