// What a handler asked to run once its reply has left (ADR 0015).
import { expect } from "../validation/extensions.js";

/** What became of the reply to a message, as the tasks of `afterReply` get it. Frozen. */
export type ReplyOutcome =
  /** A CALLRESULT was handed over to the transport. */
  | { readonly kind: "result" }
  /**
   * A CALLERROR was, with this code: the one that the handler gave, or that of the
   * session, for a response that it refuses, an exception or a deadline.
   */
  | { readonly kind: "error"; readonly code: string }
  /** The message is a SEND, which has no reply: its handler has ended. */
  | { readonly kind: "none" }
  /** The handler or a middleware gave `noReply`: nothing was written, by design. */
  | { readonly kind: "withheld" }
  /**
   * No reply is known to have been handed over: the connection ended, or the
   * transport failed. The peer may still have it when a write had started.
   */
  | { readonly kind: "failed" };

/** Runs after the reply. */
export type AfterReplyTask = (outcome: ReplyOutcome) => unknown;

interface AfterReply {
  /** Runs `task` once the outcome is known, never at once. */
  add(task: AfterReplyTask): void;
  /** Gives the outcome. Does nothing from the second call on. */
  settle(outcome: ReplyOutcome): void;
}

/** `failed` is told of each task that throws or rejects. It must not throw. */
export function createAfterReply(failed: () => void): AfterReply {
  const tasks: AfterReplyTask[] = [];
  let settled: ReplyOutcome | undefined;

  async function run(task: AfterReplyTask, outcome: ReplyOutcome): Promise<void> {
    // Not in the turn of what settles the reply, nor in that of `add`.
    await Promise.resolve();
    try {
      await task(outcome);
    } catch {
      failed();
    }
  }

  return {
    add(task) {
      expect(typeof task === "function", "What runs after a reply must be a function");
      if (settled) void run(task, settled);
      else tasks.push(task);
    },
    settle(outcome) {
      if (settled) return;
      settled = Object.freeze(outcome);
      for (const task of tasks.splice(0)) void run(task, settled);
    },
  };
}
