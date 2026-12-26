// What an application knows of a received message, and what it gives back.
import type { ProtocolProfile } from "../model/index.js";
import { expect } from "../validation/extensions.js";
import type { ValidationFailure } from "../validation/index.js";
import { isObject } from "../wire/frames.js";
import type { AfterReplyTask } from "./after-reply.js";
import type { ConnectionContext, InboundOutcome } from "./inbound.js";
import type { NegotiatedSession } from "./session.js";

export type { AfterReplyTask, ReplyOutcome } from "./after-reply.js";
export type { ConnectionContext, InboundOutcome } from "./inbound.js";

/** What a handler knows of the CALL or SEND it handles. Frozen. */
export interface HandlerContext<
  S extends NegotiatedSession = NegotiatedSession,
  A extends string = string,
> {
  /** The session that received the message. */
  readonly session: S;
  readonly messageId: string;
  readonly action: A;
  /** The same object for all the messages of a connection. */
  readonly connection: ConnectionContext;
  /**
   * Aborts when the message is no longer waited for: with a `TimeoutError` at its
   * deadline, and with the cause of the end of its connection, an `AbortError`
   * when that has none. What its handler gives from there on is ignored.
   */
  readonly signal: AbortSignal;
  /** Time of the message by the clock of the endpoint, in ISO 8601 and UTC. */
  readonly receivedAt: string;
  /**
   * Runs `task` once the reply to the message has been handed over to the
   * transport, to send what must come after it: a `call` made in the handler
   * itself goes before the reply. The task always runs, once, with what became of
   * the reply: check it, for the session may have answered an error instead, or
   * the connection may have ended. Tasks start in the order they were given; one
   * given after the reply starts soon. They are outside the limits and the
   * deadline of the handlers. One that throws or rejects gives a `handler-error`
   * event, `after-reply`.
   */
  readonly afterReply: (task: AfterReplyTask) => void;
  /**
   * Why the validation refuses the request, paths included, for a CALL that the
   * handler of `onInvalidCall` takes. Absent from every other one, whose request is
   * valid: only a middleware sees it here.
   */
  readonly failure?: ValidationFailure<ProtocolProfile["version"]>;
}

/** What the handler of `onInvalidCall` knows of the CALL it handles. Frozen. */
export interface InvalidCallContext<
  S extends NegotiatedSession = NegotiatedSession,
> extends HandlerContext<S> {
  /** Why the validation refuses the request, paths included. */
  readonly failure: ValidationFailure<ProtocolProfile["version"]>;
}

/**
 * Runs around the handler of each received CALL and SEND, once the session has
 * authorized and validated it, or once the handler of `onInvalidCall` takes it, which
 * its context tells with `failure`. `next` runs what is inside, at most once; without
 * it the handler does not run. Either way the outcome is checked as that of a
 * handler, and that of a SEND is dropped.
 *
 * `next` never rejects: what throws inside gives a call error. It throws a
 * `TypeError` when it is called again, or once its middleware has ended.
 */
export type Middleware = (
  context: HandlerContext,
  next: () => Promise<InboundOutcome>,
) => Promise<InboundOutcome>;

/** The limits of the handlers of a session, middleware included. */
export interface HandlerLimits {
  /**
   * The CALLs and SENDs handled at a time, an integer of at least 1: `Infinity`
   * is refused. Default: 16.
   */
  readonly maxInFlight?: number | undefined;
  /**
   * The handlers past their deadline that have not ended yet, an integer of at
   * least 1: `Infinity` is refused, as for `maxInFlight`. JavaScript cannot stop them: while at least this many are overdue, the
   * session refuses new CALLs and SENDs as at `maxInFlight`. The messages
   * admitted before may still pass their deadline: up to
   * `maxOverdue + maxInFlight - 1` handlers can be overdue, and as many run at
   * most in a session, overdue or not. Default: 64.
   */
  readonly maxOverdue?: number | undefined;
  /**
   * The handlers that outlived their connection and have not ended yet, of all
   * the connections of one station identity, an integer of at least 1:
   * `Infinity` is refused. While at least this many are left, counted with the
   * handlers still running in the other open sessions of that identity, a
   * session of that identity refuses new CALLs and SENDs as at `maxInFlight`.
   * The handlers of the refusing session itself are not counted: its own
   * bounds hold them, so the identity may pass this bound by up to
   * `maxInFlight + maxOverdue - 1`, however many sessions it opens at once.
   * Default: 64.
   */
  readonly maxOrphanedPerIdentity?: number | undefined;
  /**
   * As `maxOrphanedPerIdentity`, of all the connections of the endpoint: while at
   * least this many are left, all its sessions refuse new CALLs and SENDs, those
   * of every identity. Only orphaned handlers count here. Not a hard limit:
   * each session open at once may add up to `maxInFlight + maxOverdue - 1`
   * beyond it when its connection ends. Default: 4096.
   */
  readonly maxOrphaned?: number | undefined;
  /**
   * Milliseconds to handle a message, more than 0. `null` or `Infinity` for no
   * deadline. Default: 30000.
   */
  readonly deadlineMs?: number | null | undefined;
}

/** A frozen copy of the limits, each read once. */
export function limitsOf(given: HandlerLimits | undefined): {
  readonly maxInFlight: number;
  readonly maxOverdue: number;
  readonly maxOrphanedPerIdentity: number;
  readonly maxOrphaned: number;
  readonly deadlineMs: number | null;
} {
  expect(given === undefined || isObject(given), "The limits of handlers must be an object");
  const {
    maxInFlight = 16,
    maxOverdue = 64,
    maxOrphanedPerIdentity = 64,
    maxOrphaned = 4096,
    deadlineMs = 30_000,
  } = given ?? {};
  expect(
    Number.isInteger(maxInFlight) && maxInFlight >= 1,
    "The handlers in flight must be an integer of at least 1",
  );
  expect(
    Number.isInteger(maxOverdue) && maxOverdue >= 1,
    "The overdue handlers must be an integer of at least 1",
  );
  expect(
    Number.isInteger(maxOrphanedPerIdentity) && maxOrphanedPerIdentity >= 1,
    "The orphaned handlers of an identity must be an integer of at least 1",
  );
  expect(
    Number.isInteger(maxOrphaned) && maxOrphaned >= 1,
    "The orphaned handlers must be an integer of at least 1",
  );
  expect(
    deadlineMs === null || (typeof deadlineMs === "number" && deadlineMs > 0),
    "The deadline of handlers must be null or a number above 0",
  );
  return Object.freeze({
    maxInFlight,
    maxOverdue,
    maxOrphanedPerIdentity,
    maxOrphaned,
    deadlineMs,
  });
}

/** A frozen copy of the list. */
export function middlewareOf(given: readonly Middleware[] = []): readonly Middleware[] {
  expect(Array.isArray(given), "The middleware of an endpoint must be a list");
  const list = Array.from(given);
  expect(
    list.every((middleware) => typeof middleware === "function"),
    "The middleware of an endpoint must be functions",
  );
  return Object.freeze(list);
}
