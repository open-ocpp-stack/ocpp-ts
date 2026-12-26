// The received CALLs and SENDs that are being handled.
import type { HeldHandler, OrphanBound, Orphans } from "./orphans.js";
import type { Scheduler } from "./ports.js";

/** A message in flight: from its admission to its settlement, deadline or abort. */
interface InFlightEntry {
  /** Aborts at the deadline and with the registry, never when the message settles. */
  readonly signal: AbortSignal;
  /** Whether the message is still in flight. */
  readonly active: boolean;
  /**
   * Frees the slot and the id of the message. Called when its handler has
   * ended, past its deadline too: it is then overdue no more.
   *
   * @returns Whether the message was in flight: false from the second call on,
   * after the deadline and after the abort. Nothing may come of it then.
   */
  settle(): boolean;
}

/** What a CALL in flight asked for, to tell a copy of it from another CALL. */
interface HeldRequest {
  readonly action: string;
  /** As `reread` of a received CALL. */
  readonly reread?: (() => unknown) | undefined;
}

type Admission =
  | { readonly kind: "admitted"; readonly entry: InFlightEntry }
  /**
   * A bound is reached: of the messages in flight, of those past their deadline
   * whose handler has not ended, or of the handlers that outlived their
   * connection.
   */
  | { readonly kind: "full"; readonly bound: "in-flight" | "overdue" | OrphanBound }
  /** The registry was aborted. */
  | { readonly kind: "closed" }
  /** The scheduler did not take the deadline. */
  | { readonly kind: "failed" };

/** The messages in flight of one session. */
interface InFlight {
  /** The number of messages in flight. */
  readonly size: number;
  admit(message: {
    /** The id of a CALL, which must not be that of a CALL in flight. */
    readonly callId?: string;
    /** What that CALL asks for. */
    readonly request?: HeldRequest;
    /** Called at the deadline, once the signal is aborted. Must not throw. */
    readonly expired: () => void;
    /**
     * Called at once when the registry ends with the message in flight, or in the
     * abort at its deadline: `expired` is not called then. Told here and not by the
     * signal, whose listeners the application can order and stop. Must not throw.
     */
    readonly dropped?: () => void;
  }): Admission;
  /** Whether a CALL in flight has this id. */
  hasCall(messageId: string): boolean;
  /** The `request` of the CALL in flight that has this id. */
  requestOf(messageId: string): HeldRequest | undefined;
  /**
   * Ends every message in flight, without a word, and admits none afterwards.
   * The handlers that have not ended, overdue ones included, are orphaned then.
   */
  abortAll(cause?: unknown): void;
}

interface Held {
  readonly controller: AbortController;
  readonly dropped: (() => void) | undefined;
  cancel?: () => void;
  /** The count of its handler by its station identity, until it ends. */
  readonly count: HeldHandler | undefined;
}

/** A deadline that cannot be canceled finds its message ended. */
function cancelDeadline({ cancel }: Held): void {
  try {
    // A cancel function may be async.
    void Promise.resolve(cancel?.()).catch(() => {});
  } catch {
    // Nothing depends on it.
  }
}

function abort({ controller }: Held, reason: unknown): void {
  try {
    controller.abort(reason);
  } catch {
    // An error of the application, which holds the signal. What a listener of
    // it throws does not come here: the runtime reports it.
  }
}

/**
 * `deadlineMs` is positive; `null` or `Infinity` for no deadline. Without
 * `orphans`, the handlers that outlive the registry are not counted.
 */
export function createInFlight({
  scheduler,
  maxInFlight,
  maxOverdue,
  deadlineMs,
  orphans,
}: {
  readonly scheduler: Scheduler;
  readonly maxInFlight: number;
  readonly maxOverdue: number;
  readonly deadlineMs: number | null;
  readonly orphans?: Orphans | undefined;
}): InFlight {
  const messages = new Set<Held>();
  const calls = new Map<string, HeldRequest | undefined>();
  /** Past their deadline, until their handler ends: JavaScript cannot stop it. */
  const overdue = new Set<Held>();
  let closed = false;

  return {
    get size() {
      return messages.size;
    },
    admit({ callId, request, expired, dropped }) {
      if (closed) return { kind: "closed" };
      if (messages.size >= maxInFlight) return { kind: "full", bound: "in-flight" };
      if (overdue.size >= maxOverdue) return { kind: "full", bound: "overdue" };
      // The handlers of this registry that have not ended: its own bounds hold them.
      const orphaned = orphans?.full(messages.size + overdue.size);
      if (orphaned !== undefined) return { kind: "full", bound: orphaned };
      const held: Held = { controller: new AbortController(), dropped, count: orphans?.hold() };
      const { signal } = held.controller;
      const free = (): boolean => {
        if (!messages.delete(held)) return false;
        if (callId !== undefined) calls.delete(callId);
        cancelDeadline(held);
        return true;
      };
      const settle = (): boolean => {
        held.count?.release();
        overdue.delete(held);
        return free();
      };
      let scheduling = true;
      const expire = (): void => {
        // While it is being scheduled, the message is not admitted yet: no
        // handler runs.
        if (!free() || scheduling) return;
        // Before the abort, whose listeners may end the registry.
        overdue.add(held);
        abort(held, new DOMException("The message was not handled in time", "TimeoutError"));
        // A listener of the signal may have ended the registry.
        if (closed) dropped?.();
        else expired();
      };
      // Before the deadline is scheduled, which may have a message admitted.
      messages.add(held);
      if (callId !== undefined) calls.set(callId, request);
      try {
        if (deadlineMs !== null && deadlineMs !== Infinity) {
          held.cancel = scheduler.schedule(deadlineMs, expire);
        }
      } catch {
        free();
      }
      scheduling = false;
      if (messages.has(held)) {
        return {
          kind: "admitted",
          entry: Object.freeze({
            signal,
            get active() {
              return messages.has(held);
            },
            settle,
          }),
        };
      }
      cancelDeadline(held);
      // No handler runs, orphaned by a scheduler that ended the registry or not.
      held.count?.release();
      return { kind: closed ? "closed" : "failed" };
    },
    hasCall: (messageId) => calls.has(messageId),
    requestOf: (messageId) => calls.get(messageId),
    abortAll(cause) {
      closed = true;
      const ended = [...messages];
      // Complete before any listener runs, whose handler may end at once.
      for (const held of [...ended, ...overdue]) held.count?.orphan();
      messages.clear();
      overdue.clear();
      calls.clear();
      for (const held of ended) held.dropped?.();
      for (const held of ended) cancelDeadline(held);
      for (const held of ended) abort(held, cause);
    },
  };
}
