// The received CALLs and SENDs that are being handled.
import type { Scheduler } from "./ports.js";

/** A message in flight: from its admission to its settlement, deadline or abort. */
interface InFlightEntry {
  /** Aborts at the deadline and with the registry, never when the message settles. */
  readonly signal: AbortSignal;
  /** Whether the message is still in flight. */
  readonly active: boolean;
  /**
   * Frees the slot and the id of the message.
   *
   * @returns Whether the message was in flight: false from the second call on,
   * after the deadline and after the abort. Nothing may come of it then.
   */
  settle(): boolean;
}

type Admission =
  | { readonly kind: "admitted"; readonly entry: InFlightEntry }
  /** The bound is reached. */
  | { readonly kind: "full" }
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
    /** Called at the deadline, once the signal is aborted. Must not throw. */
    readonly expired: () => void;
  }): Admission;
  /** Whether a CALL in flight has this id. */
  hasCall(messageId: string): boolean;
  /** Ends every message in flight, without a word, and admits none afterwards. */
  abortAll(cause?: unknown): void;
}

interface Held {
  readonly controller: AbortController;
  cancel?: () => void;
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

/** `deadlineMs` is positive; `null` or `Infinity` for no deadline. */
export function createInFlight({
  scheduler,
  maxInFlight,
  deadlineMs,
}: {
  readonly scheduler: Scheduler;
  readonly maxInFlight: number;
  readonly deadlineMs: number | null;
}): InFlight {
  const messages = new Set<Held>();
  const calls = new Set<string>();
  let closed = false;

  return {
    get size() {
      return messages.size;
    },
    admit({ callId, expired }) {
      if (closed) return { kind: "closed" };
      if (messages.size >= maxInFlight) return { kind: "full" };
      const held: Held = { controller: new AbortController() };
      const { signal } = held.controller;
      const settle = (): boolean => {
        if (!messages.delete(held)) return false;
        if (callId !== undefined) calls.delete(callId);
        cancelDeadline(held);
        return true;
      };
      let scheduling = true;
      const expire = (): void => {
        // While it is being scheduled, the message is not admitted yet.
        if (!settle() || scheduling) return;
        abort(held, new DOMException("The message was not handled in time", "TimeoutError"));
        // A listener of the signal may have ended the registry.
        if (!closed) expired();
      };
      // Before the deadline is scheduled, which may have a message admitted.
      messages.add(held);
      if (callId !== undefined) calls.add(callId);
      try {
        if (deadlineMs !== null && deadlineMs !== Infinity) {
          held.cancel = scheduler.schedule(deadlineMs, expire);
        }
      } catch {
        settle();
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
      return { kind: closed ? "closed" : "failed" };
    },
    hasCall: (messageId) => calls.has(messageId),
    abortAll(cause) {
      closed = true;
      const ended = [...messages];
      // Complete before any listener runs.
      messages.clear();
      calls.clear();
      for (const held of ended) cancelDeadline(held);
      for (const held of ended) abort(held, cause);
    },
  };
}
