import type { Result } from "../model/index.js";
import { expect } from "../validation/extensions.js";
import { isObject, unreadableMessageId } from "../wire/frames.js";
import { createHistory } from "./history.js";
import type { History } from "./history.js";
import type { OperationState, OutboundFailure } from "./operations.js";
import type { MessageHead } from "./messages.js";
import { NotTransmittedError } from "./ports.js";
import type { IdGenerator, Scheduler } from "./ports.js";

/**
 * Bounds of the messages that wait for their turn, not of the one being written
 * or of the CALL in flight. They apply to the CALLs, the SENDs and the replies
 * separately, so that no kind takes the room of another (implementation policy).
 */
export interface QueueLimits {
  /** 64 by default. */
  readonly maxMessages: number;
  /**
   * Bytes of the frames in UTF-8. 1 MiB by default. A larger frame is refused
   * even if it would not wait.
   */
  readonly maxBytes: number;
}

/**
 * Deadlines in milliseconds. An omitted one takes the default; `null` and
 * `Infinity` set none.
 */
export interface Deadlines {
  /** Until the write starts. 60 s by default. */
  readonly queueMs?: number | null | undefined;
  /**
   * To the end of the write. 10 s by default. From its start for a CALL, and from
   * the submission for a SEND or a reply.
   */
  readonly writeMs?: number | null | undefined;
  /**
   * From the end of the write to the reply. 30 s by default. Without one, only
   * a reply or a disconnection lets the next CALL start, even after a cancellation.
   */
  readonly responseMs?: number | null | undefined;
  /** From the submission to the reply. None by default. */
  readonly totalMs?: number | null | undefined;
}

export interface CallOptions {
  /** Cancels the operation, with its reason as the cause. */
  readonly signal?: AbortSignal | undefined;
  readonly deadlines?: Deadlines | undefined;
}

export interface SendOptions {
  /** Gives up, with its reason as the cause. The peer may have a SEND whose write started. */
  readonly signal?: AbortSignal | undefined;
  /**
   * The only deadline of a SEND, which waits for no reply. `writeMs` runs from
   * the submission to the end of the write. The default `writeMs` if omitted.
   */
  readonly deadlines?: Pick<Deadlines, "writeMs"> | undefined;
}

interface OutboundOperation<Value, Failure = never> {
  readonly state: OperationState;
  /** Never rejects. */
  readonly outcome: Promise<Result<Value, Failure | OutboundFailure>>;
  /** Gives up. Once the write has started, the peer is not told and may still act. */
  cancel(reason?: unknown): void;
}

interface OutboundCall<Context> extends CallOptions {
  readonly messageId: string;
  readonly raw: string;
  /** Handed to the write. */
  readonly head?: MessageHead | undefined;
  /** As those of {@link OutboundText}. */
  readonly queued?: (() => void) | undefined;
  readonly refused?: OutboundText["refused"];
  readonly written?: (() => void) | undefined;
  /**
   * Called as the operation ends without a reply, before `abandoned` and for one
   * that `queue-full` ends too. What it throws is ignored.
   */
  readonly unanswered?: ((failure: OutboundFailure) => void) | undefined;
  /** What reading the reply takes. The history keeps it from the start of the write. */
  readonly context: Context;
}

/** A text that waits for no reply: a SEND, or a reply to the peer. */
export interface OutboundText {
  readonly raw: string;
  /** Handed to the write. */
  readonly head?: MessageHead | undefined;
  /**
   * The id of a SEND. A reply has the id of the peer's CALL, and none here, which
   * tells the bounds that apply to it.
   */
  readonly messageId?: string | undefined;
  /** For a text of the application, which is no message of the session: it has bounds of its own. */
  readonly isRaw?: boolean;
  /**
   * Called once the text is taken into the queue, before its write starts: never
   * for one refused or after the end. What it throws is ignored.
   */
  readonly queued?: (() => void) | undefined;
  /**
   * Called once the queue refused the text (`queue-full`), after its operation
   * ended: with `bytes` when the text alone exceeds `maxBytes` or the bytes of
   * those that wait would, `messages` otherwise. What it throws is ignored.
   */
  readonly refused?: ((bound: "messages" | "bytes") => void) | undefined;
  /** Called when the write starts, before the transport has the text. As {@link written}. */
  readonly started?: (() => void) | undefined;
  /**
   * Called once the transport took the text, whatever became of the operation
   * meanwhile. What it throws is ignored. What it sends waits its turn, which
   * comes once it has returned.
   */
  readonly written?: (() => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  /** From the submission to the end of the write. The default `writeMs` if omitted. */
  readonly writeMs?: number | null | undefined;
}

/** What the history of the ids this side gave remembers of each one. */
export type IdPurpose = "call" | "send";

/** A CALL of one connection whose write started: what a reply is matched against. */
export interface OutboundExchange<Context> {
  readonly context: Context;
  readonly answered: boolean;
}

/** What a reply was the reply to. */
type ReplyMatch<Context> =
  | { readonly kind: "settled" }
  /** The first reply to a CALL of this connection that had ended without one. */
  | { readonly kind: "late"; readonly context: Context }
  /** A CALL of this connection that already had a reply. */
  | { readonly kind: "duplicate"; readonly context: Context }
  /**
   * No CALL of this connection, in flight or among its exchanges: an id that
   * only another connection used is one too.
   */
  | { readonly kind: "unmatched" };

export interface OutboundOptions<Context> {
  /** Hands a text over, as `Transport.write` does, and fails as it does. */
  readonly write: (raw: string, head: MessageHead | undefined) => Promise<void>;
  readonly scheduler: Scheduler;
  readonly ids: IdGenerator;
  /**
   * Shared by the connections to a peer, overlapping ones included: the ids "MUST
   * be different" on any of them (P4-201 and P4-21 §4.1.4). It gets the id of a
   * CALL or of a SEND when its write starts, and again when its operation ends.
   * It only tells which ids are used: no reply is matched against it.
   */
  readonly history: History<IdPurpose>;
  /**
   * The CALLs of this connection alone, recorded as the history is: what a reply
   * is matched against (implementation policy). A new history of 256 if omitted.
   */
  readonly exchanges?: History<OutboundExchange<Context>> | undefined;
  readonly limits?: Partial<QueueLimits> | undefined;
  /** The defaults of the CALLs. */
  readonly deadlines?: Deadlines | undefined;
  /**
   * Called once a CALL whose write started has ended without its reply. What it
   * throws is ignored.
   */
  readonly abandoned?: ((messageId: string) => void) | undefined;
}

/**
 * The outgoing side of one connection. At most one CALL is in flight in every
 * edition (J16 §4.1.1 "SHOULD NOT", P4-201 and P4-21 §4.1.1 "SHALL NOT"), and
 * CALLs start in submission order. Texts are written one at a time, and those
 * that wait for no reply go ahead of the waiting CALLs.
 *
 * The CALL in flight gives its place to the next one when its reply arrives,
 * when its response deadline elapses or when the transport proves that its
 * write did not leave ({@link NotTransmittedError}). Canceling it does not, nor
 * does another failure of its write: the peer may have the CALL, and has
 * neither answered nor timed out.
 */
export interface Outbound<Context, Value, Failure> {
  /**
   * Throws an `Error` on an id already used, a `RangeError` on an invalid deadline.
   * A CALL or a SEND whose id another connection of the history takes before its
   * write ends as `transport`, and is not written.
   */
  submit(call: OutboundCall<Context>): OutboundOperation<Value, Failure> & {
    readonly messageId: string;
  };
  /**
   * Writes a reply or a SEND, in submission order. One there is no room for ends
   * as `queue-full`, a reply too: the peer then gets none. Throws as `submit` does.
   */
  post(message: OutboundText): OutboundOperation<void>;
  /**
   * Takes a CALLRESULT or a CALLERROR. `read` runs only for the CALL in flight,
   * which its result settles; what it throws is thrown, and changes nothing.
   */
  receive(
    messageId: string,
    read: (context: Context) => Result<Value, Failure>,
  ): ReplyMatch<Context>;
  /** Whether a text of this size is taken at all: `queue-full` otherwise. */
  fits(raw: string): boolean;
  /** Whether this id is in use or in the history. */
  isUsed(messageId: string): boolean;
  /**
   * Gives an id that is not used, and never the reserved `"-1"`, which it treats as
   * used. Throws an `Error` on a generator that repeats itself.
   */
  nextId(): string;
  /**
   * The exchange of the CALL in flight `messageId` ended without its reply: it
   * fails as `transport` on a `NotTransmittedError`, as `outcome-unknown`
   * otherwise, unless it has ended, and gives its place to the next CALL.
   * Whether `messageId` was the CALL in flight.
   */
  lose(messageId: string, cause: unknown): boolean;
  /** The connection ended: settles every operation and clears every timer. */
  close(cause?: unknown): void;
  /** Takes no more CALL nor SEND: each fails as after the end. Replies still go. */
  refuse(): void;
}

type DeadlineName = "queue" | "write" | "response" | "total";
type UnknownFailure = Extract<OutboundFailure, { kind: "outcome-unknown" }>;

/** The jobs of one kind that wait, counted apart from those of another kind. */
interface Backlog {
  /** The order of writing. All but the CALLs share one. */
  readonly lane: Set<Job>;
  messages: number;
  bytes: number;
}

/** A text to write, and the operation that follows it. */
interface Job {
  readonly raw: string;
  readonly head: MessageHead | undefined;
  readonly bytes: number;
  /** Where it waits. */
  readonly backlog: Backlog;
  readonly timers: Map<DeadlineName, () => void>;
  state: OperationState;
  /** Whether its id was taken while it waited. */
  isTaken(): boolean;
  started(): void;
  written(): void;
  /** The write failed, and the peer may have the text: as {@link written}, untold. */
  unconfirmed(): void;
  /** Ends the operation, which has not ended, with a failure. */
  fail(failure: OutboundFailure): void;
}

interface SlotHolder<Context, Value, Failure> {
  readonly job: Job;
  readonly messageId: string;
  readonly context: Context;
  /** Ends the operation, which has not ended, with its reply. */
  reply(result: Result<Value, Failure>): void;
}

const MAX_ID_COLLISIONS = 16;

/**
 * The first id of `ids` that is not used.
 *
 * @throws Error when `ids` gives {@link MAX_ID_COLLISIONS} used ids in a row,
 * and what `ids` throws.
 */
export function drawUnused(ids: IdGenerator, isUsed: (id: string) => boolean): string {
  for (let attempt = 0; attempt < MAX_ID_COLLISIONS; attempt += 1) {
    const id = ids.next();
    if (!isUsed(id)) return id;
  }
  throw new Error(`The id generator gave ${MAX_ID_COLLISIONS} ids in a row already used`);
}

const defaultLimits: QueueLimits = { maxMessages: 64, maxBytes: 2 ** 20 };

const defaultDeadlines: ResolvedDeadlines = {
  queueMs: 60_000,
  writeMs: 10_000,
  responseMs: 30_000,
  totalMs: null,
};

/** Deadlines that were checked, each with a value. */
export type ResolvedDeadlines = Readonly<Record<keyof Deadlines, number | null>>;

/** Throws a `TypeError` on what is not an object. */
function checkDeadlines(given: Deadlines | undefined): void {
  expect(given === undefined || isObject(given), "The deadlines must be an object");
}

function resolveDeadline(given: number | null | undefined, byDefault: number | null) {
  const deadlineMs = given === undefined ? byDefault : given;
  // `!(>=)` also refuses NaN. A timer would refuse a bigint too late.
  if (deadlineMs !== null && (typeof deadlineMs !== "number" || !(deadlineMs >= 0))) {
    throw new RangeError("A deadline must be a number of milliseconds from 0, or null");
  }
  return deadlineMs;
}

/** Reads each deadline once. Throws a `TypeError` on what is not an object. */
export function resolveDeadlines(
  given?: Deadlines,
  byDefault: ResolvedDeadlines = defaultDeadlines,
): ResolvedDeadlines {
  checkDeadlines(given);
  return {
    queueMs: resolveDeadline(given?.queueMs, byDefault.queueMs),
    writeMs: resolveDeadline(given?.writeMs, byDefault.writeMs),
    responseMs: resolveDeadline(given?.responseMs, byDefault.responseMs),
    totalMs: resolveDeadline(given?.totalMs, byDefault.totalMs),
  };
}

function resolveLimit(given: number | undefined, byDefault: number): number {
  const limit = given === undefined ? byDefault : given;
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError("A queue limit must be a safe integer from 0");
  }
  return limit;
}

/** Reads each limit once. Throws a `TypeError` on what is not an object. */
export function resolveLimits(given?: Partial<QueueLimits>): QueueLimits {
  expect(given === undefined || isObject(given), "The limits must be an object");
  return {
    maxMessages: resolveLimit(given?.maxMessages, defaultLimits.maxMessages),
    maxBytes: resolveLimit(given?.maxBytes, defaultLimits.maxBytes),
  };
}

/** Reads each option once, and no deadline. Throws a `TypeError`. */
function readOptions<Options extends CallOptions>(given: Options | undefined, name: string) {
  expect(given === undefined || isObject(given), `The options of a ${name} must be an object`);
  const { signal, deadlines } = given ?? {};
  // By its members: a signal may come from another realm.
  expect(
    signal === undefined ||
      (isObject(signal) &&
        typeof signal.aborted === "boolean" &&
        [signal.addEventListener, signal.removeEventListener].every(
          (method) => typeof method === "function",
        )),
    `The signal of a ${name} must be an AbortSignal`,
  );
  return { signal, deadlines };
}

/** Reads each option once. Throws a `TypeError`, or a `RangeError` on a deadline. */
export function resolveCallOptions(
  given: CallOptions | undefined,
  byDefault: ResolvedDeadlines,
): { readonly signal: AbortSignal | undefined; readonly deadlines: ResolvedDeadlines } {
  const { signal, deadlines } = readOptions(given, "CALL");
  return { signal, deadlines: resolveDeadlines(deadlines, byDefault) };
}

/** As {@link resolveCallOptions}. Reads no deadline but `writeMs`. */
export function resolveSendOptions(
  given: SendOptions | undefined,
  byDefault: ResolvedDeadlines,
): Required<Pick<OutboundText, "signal" | "writeMs">> {
  const { signal, deadlines } = readOptions(given, "SEND");
  checkDeadlines(deadlines);
  return { signal, writeMs: resolveDeadline(deadlines?.writeMs, byDefault.writeMs) };
}

const utf8 = new TextEncoder();
/** The UTF-8 length of `raw`, as the queue and the event streams count it. */
export const sizeOf = (raw: string): number => utf8.encode(raw).length;

function failedState(failure: OutboundFailure): OperationState {
  return failure.kind === "canceled" || failure.kind === "outcome-unknown"
    ? failure.kind
    : "failed";
}

/** For what is told and need not obey: a timer or a listener that stays has no effect. */
function ignoreErrors(tell: (() => void) | undefined): void {
  try {
    // A cancel function may be async.
    void Promise.resolve(tell?.()).catch(() => {});
  } catch {
    // What ends must settle all the same.
  }
}

export function createOutbound<Context, Value, Failure>(
  options: OutboundOptions<Context>,
): Outbound<Context, Value, Failure> {
  const { write, scheduler, ids, history, abandoned } = options;
  const exchanges = options.exchanges ?? createHistory<OutboundExchange<Context>>();
  const { maxMessages, maxBytes } = resolveLimits(options.limits);
  const defaults = resolveDeadlines(options.deadlines);

  const direct = new Set<Job>();
  const calls: Backlog = { lane: new Set(), messages: 0, bytes: 0 };
  const sends: Backlog = { lane: direct, messages: 0, bytes: 0 };
  const replies: Backlog = { lane: direct, messages: 0, bytes: 0 };
  const raws: Backlog = { lane: direct, messages: 0, bytes: 0 };
  // The jobs whose operation has not ended, and their ids.
  const live = new Set<Job>();
  const liveIds = new Set<string>();
  let writing = false;
  // The CALL in flight, which its operation may have given up on.
  let slot: SlotHolder<Context, Value, Failure> | undefined;
  let closed: { readonly cause: unknown } | undefined;
  let refusing = false;

  const arm = (job: Job, name: DeadlineName, deadlineMs: number | null, task: () => void): void => {
    if (deadlineMs === null || deadlineMs === Infinity) return;
    let armed = true;
    let cancel: (() => void) | undefined;
    // Before the timer is set: what the scheduler does then may disarm it.
    job.timers.set(name, () => {
      armed = false;
      ignoreErrors(cancel);
    });
    cancel = scheduler.schedule(deadlineMs, () => {
      if (armed) task();
    });
    if (!armed) ignoreErrors(cancel);
  };

  const disarm = (job: Job, ...names: DeadlineName[]): void => {
    for (const name of names) job.timers.get(name)?.();
  };

  const dequeue = (job: Job): void => {
    const { backlog, bytes } = job;
    if (!backlog.lane.delete(job)) return;
    backlog.messages -= 1;
    backlog.bytes -= bytes;
  };

  const interrupt = (job: Job, notWritten: OutboundFailure, unknown: UnknownFailure): void => {
    if (live.has(job)) job.fail(job.state === "queued" ? notWritten : unknown);
  };

  const stop = (job: Job, reason: "canceled" | "closed", cause: unknown): void =>
    interrupt(job, { kind: reason, cause }, { kind: "outcome-unknown", reason, cause });

  const expire = (job: Job, deadline: "write" | "total"): void =>
    interrupt(
      job,
      { kind: "deadline", deadline },
      { kind: "outcome-unknown", reason: `${deadline}-deadline` },
    );

  const release = (holder: typeof slot): void => {
    if (holder === undefined || slot !== holder) return;
    disarm(holder.job, "response");
    slot = undefined;
  };

  /** Ends a job that the transport never had: the peer owes no answer. */
  const giveUp = (job: Job, cause: unknown): void => {
    if (live.has(job)) job.fail({ kind: "transport", cause });
    if (slot?.job === job) release(slot);
  };

  /**
   * The write of a job. The transport may call back, or throw, before it returns.
   * Undefined when the write did not start: the job has ended.
   */
  const handOver = (job: Job): Promise<void> | undefined => {
    try {
      job.started();
    } catch (cause) {
      // At once: a reply in the same turn finds no CALL in flight.
      giveUp(job, cause);
      return undefined;
    }
    // What the scheduler or a callback did meanwhile may have ended it: it is not written.
    if (!live.has(job)) {
      giveUp(job, undefined);
      return undefined;
    }
    job.state = "writing";
    try {
      return Promise.resolve(write(job.raw, job.head));
    } catch (cause) {
      return Promise.reject(cause);
    }
  };

  const start = (job: Job): void => {
    writing = true;
    const handed = handOver(job);
    // The pump goes on with the next text.
    if (handed === undefined) {
      writing = false;
      return;
    }
    // At once when the write ends: events follow the order of the exchange. What
    // is sent while they are told still waits, and is bounded: `writing` is true
    // until the next text can start.
    handed.then(
      () => {
        job.written();
        writing = false;
        pump();
      },
      (error: unknown) => {
        if (error instanceof NotTransmittedError) {
          giveUp(job, error);
        } else {
          // Perhaps handed over, in part or whole (implementation policy).
          if (live.has(job)) {
            job.fail({ kind: "outcome-unknown", reason: "transport", cause: error });
          }
          job.unconfirmed();
        }
        writing = false;
        pump();
      },
    );
  };

  const pump = (): void => {
    while (!writing) {
      const [job] = direct.size > 0 || slot !== undefined ? direct : calls.lane;
      if (job === undefined) return;
      dequeue(job);
      if (job.isTaken()) {
        const cause = new Error("Another connection took the message id");
        job.fail({ kind: "transport", cause });
      } else start(job);
    }
  };

  const isUsed = (messageId: string): boolean =>
    liveIds.has(messageId) || slot?.messageId === messageId || history.has(messageId);

  function checkUnused(messageId: string | undefined): void {
    if (messageId !== undefined && isUsed(messageId)) {
      throw new Error(`The message id ${JSON.stringify(messageId)} is already used`);
    }
  }

  function createOperation<T, E>(
    message: Pick<OutboundText, "raw" | "head" | "messageId" | "signal" | "written">,
    backlog: Backlog,
    record: (messageId: string, answered: boolean) => void,
    on: Pick<Job, "started" | "written"> & {
      readonly ended?: (() => void) | undefined;
      readonly unanswered?: ((failure: OutboundFailure) => void) | undefined;
    },
  ) {
    const { raw, messageId, signal, written } = message;
    let resolve: (result: Result<T, E | OutboundFailure>) => void;
    const outcome = new Promise<Result<T, E | OutboundFailure>>((resolveOutcome) => {
      resolve = resolveOutcome;
    });
    // Whether its write started.
    let used = false;
    const end = (
      state: OperationState,
      result: Result<T, E | OutboundFailure>,
      answered = false,
      tell?: () => void,
    ): void => {
      dequeue(job);
      job.state = state;
      live.delete(job);
      if (messageId !== undefined) {
        liveIds.delete(messageId);
        if (used) record(messageId, answered);
      }
      // Before the scheduler and the transport hear of it: either may end the
      // connection at once, and the end of a CALL is told before that of its session.
      ignoreErrors(tell);
      disarm(job, "queue", "write", "total");
      ignoreErrors(() => signal?.removeEventListener("abort", abort));
      resolve(result);
      if (used && !answered && on.ended) ignoreErrors(on.ended);
    };
    const job: Job = {
      raw,
      head: message.head,
      bytes: sizeOf(raw),
      backlog,
      timers: new Map(),
      state: "queued",
      isTaken: () => messageId !== undefined && history.has(messageId),
      started() {
        on.started();
        // Ended meanwhile, it is not written: its id stays free.
        if (!live.has(job)) return;
        used = true;
        if (messageId !== undefined) record(messageId, false);
      },
      written() {
        if (written) ignoreErrors(written);
        on.written();
      },
      unconfirmed: () => on.written(),
      fail(error) {
        const { unanswered } = on;
        end(
          failedState(error),
          { ok: false, error },
          false,
          unanswered && (() => unanswered(error)),
        );
      },
    };
    const abort = (): void => stop(job, "canceled", signal?.reason);
    const operation: OutboundOperation<T, E> = Object.freeze({
      get state() {
        return job.state;
      },
      outcome,
      cancel: (reason?: unknown) => stop(job, "canceled", reason),
    });
    return { job, end, operation, abort };
  }

  /** Takes a job in, unless it fails at once. Leaves nothing of it when it throws. */
  function enqueue(
    { job, abort }: { readonly job: Job; readonly abort: () => void },
    {
      messageId,
      signal,
      queued,
      refused,
    }: Pick<OutboundText, "messageId" | "signal" | "queued" | "refused">,
    armTimers: () => void,
  ): void {
    if (closed !== undefined || (refusing && job.backlog !== replies)) {
      return job.fail({ kind: "closed", cause: closed?.cause });
    }
    if (signal?.aborted) return job.fail({ kind: "canceled", cause: signal.reason });
    const { backlog, bytes } = job;
    // Behind the SENDs and the replies, even if nothing is written yet. Only a CALL
    // waits behind the CALLs, and for the one in flight. Anything submitted while a
    // CALL taken and not yet started sets its deadlines counts as waiting, for the
    // bound only: a SEND or a reply is still written before that CALL.
    const waits =
      writing ||
      direct.size > 0 ||
      (calls.messages > 0 && slot === undefined) ||
      (backlog === calls && (backlog.messages > 0 || slot !== undefined));
    const overBytes = backlog.bytes + bytes > maxBytes;
    if (bytes > maxBytes || (waits && (overBytes || backlog.messages >= maxMessages))) {
      job.fail({ kind: "queue-full" });
      const bound = overBytes ? "bytes" : "messages";
      if (refused) ignoreErrors(() => refused(bound));
      return;
    }
    // First, since it throws on what is not a signal.
    signal?.addEventListener("abort", abort);
    live.add(job);
    if (messageId !== undefined) liveIds.add(messageId);
    backlog.lane.add(job);
    backlog.messages += 1;
    backlog.bytes += bytes;
    try {
      armTimers();
    } catch (error) {
      // The caller gets no operation: the job leaves with what it had taken.
      job.fail({ kind: "canceled", cause: error });
      throw error;
    }
    // Before the write may start. It may have ended meanwhile, as the scheduler can.
    if (queued && live.has(job)) ignoreErrors(queued);
    pump();
  }

  return Object.freeze({
    submit(call: OutboundCall<Context>) {
      const { messageId, context } = call;
      const deadlines = resolveDeadlines(call.deadlines, defaults);
      checkUnused(messageId);
      const created = createOperation<Value, Failure>(
        call,
        calls,
        (id, answered) => {
          history.record(id, "call");
          exchanges.record(id, { context, answered });
        },
        {
          started() {
            disarm(job, "queue");
            arm(job, "write", deadlines.writeMs, () => expire(job, "write"));
            // Only now: a reply that comes while the deadline is set answers no CALL
            // that the peer has.
            if (live.has(job)) slot = holder;
          },
          written() {
            // The reply, or the end of the connection, came first.
            if (slot !== holder) return;
            disarm(job, "write");
            if (live.has(job)) job.state = "awaiting-response";
            const elapse = (): void => {
              if (live.has(job)) {
                job.fail({ kind: "outcome-unknown", reason: "response-deadline" });
              }
              release(holder);
              pump();
            };
            try {
              arm(job, "response", deadlines.responseMs, elapse);
            } catch {
              // The peer has the text: a deadline that cannot be set elapses at once.
              elapse();
            }
          },
          ended: abandoned && (() => abandoned(messageId)),
          unanswered: call.unanswered,
        },
      );
      const { job, end, operation } = created;
      const holder: SlotHolder<Context, Value, Failure> = {
        job,
        messageId,
        context,
        reply: (result) => end(result.ok ? "completed" : "failed", result, true),
      };
      enqueue(created, call, () => {
        arm(job, "queue", deadlines.queueMs, () => {
          // The write may have started while the scheduler set this timer.
          if (job.state === "queued") job.fail({ kind: "deadline", deadline: "queue" });
        });
        // The call may have ended while the scheduler set the queue deadline.
        if (live.has(job)) arm(job, "total", deadlines.totalMs, () => expire(job, "total"));
      });
      const { outcome, cancel } = operation;
      return Object.freeze({
        messageId,
        get state() {
          return job.state;
        },
        outcome,
        cancel,
      });
    },
    post(message: OutboundText) {
      const writeMs = resolveDeadline(message.writeMs, defaults.writeMs);
      checkUnused(message.messageId);
      const others = message.isRaw === true ? raws : replies;
      const backlog = message.messageId === undefined ? others : sends;
      const remember = (id: string) => history.record(id, "send");
      const created = createOperation<void, never>(message, backlog, remember, {
        started() {
          if (message.started) ignoreErrors(message.started);
        },
        written() {
          if (live.has(job)) end("completed", { ok: true, value: undefined });
        },
      });
      const { job, end, operation } = created;
      enqueue(created, message, () => arm(job, "write", writeMs, () => expire(job, "write")));
      return operation;
    },
    receive(messageId: string, read: (context: Context) => Result<Value, Failure>) {
      const holder = slot?.messageId === messageId ? slot : undefined;
      if (holder !== undefined && live.has(holder.job)) {
        const result = read(holder.context);
        // Unless reading it ended the operation.
        if (live.has(holder.job)) {
          holder.reply(result);
          release(holder);
          pump();
          return { kind: "settled" as const };
        }
      }
      // A CALL of this connection is among its exchanges from the start of its write.
      const record = exchanges.get(messageId);
      if (record === undefined) return { kind: "unmatched" as const };
      const { context, answered } = record;
      if (!answered) exchanges.record(messageId, { context, answered: true });
      release(holder);
      pump();
      return { kind: answered ? ("duplicate" as const) : ("late" as const), context };
    },
    lose(messageId: string, cause: unknown) {
      const holder = slot?.messageId === messageId ? slot : undefined;
      if (holder === undefined) return false;
      if (live.has(holder.job)) {
        holder.job.fail(
          cause instanceof NotTransmittedError
            ? { kind: "transport", cause }
            : { kind: "outcome-unknown", reason: "transport", cause },
        );
      }
      release(holder);
      pump();
      return true;
    },
    fits: (raw: string) => sizeOf(raw) <= maxBytes,
    isUsed,
    // A reply "-1" may answer a frame whose id could not be read: never a CALL's.
    nextId: () => drawUnused(ids, (id) => id === unreadableMessageId || isUsed(id)),
    close(cause?: unknown) {
      if (closed !== undefined) return;
      closed = { cause };
      for (const job of live) stop(job, "closed", cause);
      release(slot);
    },
    refuse: () => void (refusing = true),
  });
}
