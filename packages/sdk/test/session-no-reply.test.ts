// A CALL that a handler leaves unanswered on demand (#482, ADR 0023): no frame, and
// its place is free. The replies that it sends unchecked are those of
// session-unchecked-replies.
import { describe, expect, it } from "vite-plus/test";
import { onCall, onEvent, onSend } from "../src/index.js";
import { noReply, onInvalidCall, sendRaw, uncheckedResponse } from "../src/rpc/testing.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { AfterReplyTask, Middleware, ReplyOutcome, SessionEvent } from "../src/index.js";
import { openPeer, untyped } from "./session-peer.js";

const editions = ["1.6", "2.0.1", "2.1"] as const;
/** What a handler of these tests takes from its context. */
type HandlerTools = { readonly afterReply: (task: AfterReplyTask) => void };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function open(
  version: (typeof editions)[number],
  middleware: readonly Middleware[] = [],
  deadlineMs: number | null = null,
) {
  const texts: string[] = [];
  const written: unknown[] = [];
  const time = createVirtualTime();
  const errors: SessionEvent[] = [];
  const { session, listener } = openPeer(
    version,
    "station",
    async (raw) => {
      texts.push(raw);
      // A text that is no JSON is in `texts` alone.
      if (raw.startsWith("[")) written.push(JSON.parse(raw));
    },
    {
      middleware,
      // One place: a CALL left in flight would refuse the next one.
      handlers: { maxInFlight: 1, deadlineMs },
      scheduler: time.scheduler,
    },
  );
  onEvent(session, "handler-error", (event) => void errors.push(event));
  const type = version === "1.6" ? "Soft" : "Immediate";
  const reset = (id: string) => listener.message(JSON.stringify([2, id, "Reset", { type }]));
  return { session, listener, written, texts, errors, reset, time };
}

describe.each(editions)("a CALL left unanswered, on %s", (version) => {
  it("gets no frame, frees its place and tells afterReply", async () => {
    const { session, written, errors, reset } = open(version);
    const outcomes: ReplyOutcome[] = [];
    let silent = true;
    untyped(onCall, session, "Reset", (_: unknown, { afterReply }: HandlerTools) => {
      afterReply((outcome) => void outcomes.push(outcome));
      return silent ? noReply() : { status: "Accepted" };
    });
    reset("a");
    await turn();
    expect(written).toEqual([]);
    expect(outcomes).toEqual([{ kind: "withheld" }]);
    // The next CALL is admitted: the first one holds no place.
    silent = false;
    reset("b");
    await turn();
    expect(written).toEqual([[3, "b", { status: "Accepted" }]]);
    expect(errors).toEqual([]);
  });

  it("may be answered by a raw frame, the next CALL still admitted", async () => {
    const { session, written, reset } = open(version);
    untyped(onCall, session, "Reset", () => noReply());
    reset("a");
    await turn();
    await sendRaw(session, JSON.stringify([3, "a", { status: "Rejected" }]));
    reset("b");
    await turn();
    expect(written).toEqual([[3, "a", { status: "Rejected" }]]);
  });

  it("never fills the bound of the handlers, however many are ignored", async () => {
    const { session, written, errors, reset } = open(version);
    const outcomes: ReplyOutcome[] = [];
    let ignored = 0;
    untyped(onCall, session, "Reset", (_: unknown, { afterReply }: HandlerTools) => {
      afterReply((outcome) => void outcomes.push(outcome));
      return ++ignored <= 40 ? noReply() : { status: "Accepted" };
    });
    // More than the 16 places that a session has by default, here with one.
    for (let index = 0; index < 40; index += 1) {
      reset(`i${index}`);
      await turn();
    }
    expect(written).toEqual([]);
    expect(outcomes).toEqual(Array.from({ length: 40 }, () => ({ kind: "withheld" })));
    reset("last");
    await turn();
    expect(written).toEqual([[3, "last", { status: "Accepted" }]]);
    expect(errors).toEqual([]);
  });

  it.each(["not JSON", '[3,"other",{}]', '[3,"a"]'])(
    "adds no reply of its own to the malformed text %s that the handler sends",
    async (text) => {
      const { session, texts, reset } = open(version);
      const outcomes: ReplyOutcome[] = [];
      untyped(onCall, session, "Reset", async (_: unknown, { afterReply }: HandlerTools) => {
        afterReply((outcome) => void outcomes.push(outcome));
        expect((await sendRaw(session, text)).ok).toBe(true);
        return noReply();
      });
      reset("a");
      await turn();
      await turn();
      expect(texts).toEqual([text]);
      expect(outcomes).toEqual([{ kind: "withheld" }]);
    },
  );

  it("comes too late once the deadline has answered InternalError", async () => {
    const { session, written, errors, reset, time } = open(version, [], 1000);
    const outcomes: ReplyOutcome[] = [];
    let release!: () => void;
    untyped(onCall, session, "Reset", async (_: unknown, { afterReply }: HandlerTools) => {
      afterReply((outcome) => void outcomes.push(outcome));
      await new Promise<void>((resolve) => (release = resolve));
      return noReply();
    });
    reset("a");
    await turn();
    await time.advance(1000);
    release();
    await turn();
    expect(written).toEqual([[4, "a", "InternalError", "", {}]]);
    expect(outcomes).toEqual([{ kind: "error", code: "InternalError" }]);
    expect(errors).toMatchObject([{ reason: "deadline" }]);
  });

  it("lets a CALL of the same id be handled again: the session kept none of it", async () => {
    const { session, written, reset } = open(version);
    let calls = 0;
    untyped(onCall, session, "Reset", () => (++calls === 1 ? noReply() : { status: "Accepted" }));
    reset("a");
    await turn();
    reset("a");
    await turn();
    expect(written).toEqual([[3, "a", { status: "Accepted" }]]);
  });

  it("may come from the handler of the invalid CALLs", async () => {
    const { session, listener, written, errors } = open(version);
    const actions: string[] = [];
    onInvalidCall(session, (_, { action }) => {
      actions.push(action);
      return noReply();
    });
    for (const id of ["a", "b"]) {
      listener.message(JSON.stringify([2, id, "Reset", { type: "Sideways" }]));
      await turn();
    }
    expect(actions).toEqual(["Reset", "Reset"]);
    expect(written).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("may come from a middleware, whatever the handler gave", async () => {
    const seen: unknown[] = [];
    const silence: Middleware = async (_, next) => {
      seen.push(await next());
      return noReply();
    };
    const { session, written, errors, reset } = open(version, [silence]);
    untyped(onCall, session, "Reset", () => uncheckedResponse({ status: "Perhaps" }));
    reset("a");
    await turn();
    expect(seen).toEqual([{ kind: "unchecked-response", payload: { status: "Perhaps" } }]);
    expect(written).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("may come from a middleware that never calls the handler", async () => {
    const outcomes: ReplyOutcome[] = [];
    let silent = true;
    const silence: Middleware = async ({ afterReply }, next) => {
      afterReply((outcome) => void outcomes.push(outcome));
      return silent ? noReply() : next();
    };
    const { session, written, errors, reset } = open(version, [silence]);
    let handled = 0;
    untyped(onCall, session, "Reset", () => {
      handled += 1;
      return { status: "Accepted" };
    });
    reset("a");
    await turn();
    expect(handled).toBe(0);
    expect(written).toEqual([]);
    expect(outcomes).toEqual([{ kind: "withheld" }]);
    // Its place is free.
    silent = false;
    reset("b");
    await turn();
    expect(written).toEqual([[3, "b", { status: "Accepted" }]]);
    expect(outcomes).toEqual([{ kind: "withheld" }, { kind: "result" }]);
    expect(errors).toEqual([]);
  });

  it.each(["the handler", "an inner middleware"])(
    "is replaced by the valid response of an outer middleware, given by %s",
    async (from) => {
      const outcomes: ReplyOutcome[] = [];
      const seen: unknown[] = [];
      const answers: Middleware = async ({ afterReply }, next) => {
        afterReply((outcome) => void outcomes.push(outcome));
        seen.push(await next());
        return { kind: "response", payload: { status: "Rejected" } };
      };
      const inner: Middleware = async (_, next) => {
        const outcome = await next();
        return from === "the handler" ? outcome : noReply();
      };
      const { session, written, errors, reset } = open(version, [answers, inner]);
      untyped(onCall, session, "Reset", (_: unknown, { afterReply }: HandlerTools) => {
        afterReply((outcome) => void outcomes.push(outcome));
        return from === "the handler" ? noReply() : { status: "Accepted" };
      });
      // Twice: the first one frees its place.
      for (const id of ["a", "b"]) {
        reset(id);
        await turn();
      }
      expect(seen).toEqual([noReply(), noReply()]);
      expect(written).toEqual([
        [3, "a", { status: "Rejected" }],
        [3, "b", { status: "Rejected" }],
      ]);
      // Once for each task of each CALL.
      expect(outcomes).toEqual(Array.from({ length: 4 }, () => ({ kind: "result" })));
      expect(errors).toEqual([]);
    },
  );

  it.each([
    ["a handler", "response"],
    ["a handler, under a middleware", "response"],
    ["a middleware", "middleware"],
  ])("refuses a copy of it from %s as any invalid outcome", async (from, reason) => {
    const outcomes: ReplyOutcome[] = [];
    const layer: Middleware = async (_, next) => {
      const outcome = await next();
      return from === "a middleware" ? ({ ...noReply() } as never) : outcome;
    };
    const { session, written, errors, reset } = open(version, from === "a handler" ? [] : [layer]);
    // What the handler gives in place of a response: the reference of what is refused.
    let given: () => unknown = () => ({ ...noReply() });
    untyped(onCall, session, "Reset", (_: unknown, { afterReply }: HandlerTools) => {
      afterReply((outcome) => void outcomes.push(outcome));
      return from === "a middleware" ? { status: "Accepted" } : given();
    });
    reset("a");
    await turn();
    given = () => ({ kind: "no such kind" });
    reset("b");
    await turn();
    expect(written).toEqual([
      [4, "a", "InternalError", "", {}],
      [4, "b", "InternalError", "", {}],
    ]);
    expect(errors).toHaveLength(2);
    for (const [index, messageId] of ["a", "b"].entries()) {
      expect(errors[index]).toMatchObject({
        type: "handler-error",
        reason,
        messageId,
        action: "Reset",
      });
    }
    expect(outcomes).toEqual([
      { kind: "error", code: "InternalError" },
      { kind: "error", code: "InternalError" },
    ]);
  });

  it("is no unchecked reply, and a copy of it is no withheld reply", async () => {
    const { session, written, reset } = open(version);
    const given = noReply();
    expect(Object.isFrozen(given)).toBe(true);
    expect(noReply()).toBe(given);
    untyped(onCall, session, "Reset", () => ({ ...given }));
    reset("a");
    await turn();
    expect(written).toEqual([[4, "a", "InternalError", "", {}]]);
  });
});

describe("a SEND whose handler gives noReply", () => {
  it("is a SEND handled", async () => {
    const errors: SessionEvent[] = [];
    const written: unknown[] = [];
    const { session, listener } = openPeer("2.1", "csms", async (raw) => {
      written.push(JSON.parse(raw));
    });
    onEvent(session, "handler-error", (event) => void errors.push(event));
    const received: number[] = [];
    onSend(session, "NotifyPeriodicEventStream", ({ id }) => {
      received.push(id);
      return noReply() as never;
    });
    const data = [{ t: 0, v: "10" }];
    const payload = { id: 4, pending: 0, basetime: "2026-01-01T00:00:00Z", data };
    listener.message(JSON.stringify([6, "s", "NotifyPeriodicEventStream", payload]));
    await turn();
    expect(received).toEqual([4]);
    expect(written).toEqual([]);
    expect(errors).toEqual([]);
  });
});
