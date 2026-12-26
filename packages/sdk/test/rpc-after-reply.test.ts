// `afterReply` of the context of a handler (#449): what is sent once the reply has
// left, and what its tasks are told when there is none.
import { describe, expect, it } from "vite-plus/test";

import { call, callError, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { HandlerContext, ReplyOutcome } from "../src/index.js";
import { uncheckedCallError } from "../src/rpc/testing.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { turn } from "./call-result-error-peer.js";
import { openHandlers, sides, stream, streamed } from "./handler-peer.js";
import { watchRejections } from "./rpc-integration-pair.js";
import { offer16, reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

/** Has the handler ask for one task, and gives the outcomes it gets. */
function told({ handle, response }: ReturnType<typeof openHandlers>, given?: () => unknown) {
  const outcomes: ReplyOutcome[] = [];
  const contexts: HandlerContext[] = [];
  handle((_, context: HandlerContext) => {
    contexts.push(context);
    context.afterReply((outcome) => void outcomes.push(outcome));
    return given ? given() : response;
  });
  return { outcomes, contexts };
}

describe.each(sides)("afterReply on %s at a %s", (version, role) => {
  it("sends after the reply what the handler alone would send before", async () => {
    const x = openHandlers(version, role);
    const ownAction = role === "station" ? "Heartbeat" : "GetVariables";
    const own = () => void untyped(call, x.session, version === "1.6" && role === "csms" ? "ClearCache" : ownAction, role === "station" || version === "1.6" ? {} : { getVariableData: [{ component: { name: "a" }, variable: { name: "b" } }] }); // prettier-ignore
    x.handle((_, { afterReply }: HandlerContext) => {
      afterReply(own);
      return x.response;
    });
    await x.receive(x.frame());
    expect(x.raws.map((raw) => (JSON.parse(raw) as unknown[])[0])).toEqual([3, 2]);
  });

  it("tells a result, the error that the handler gives, and the one of the session", async () => {
    for (const [given, outcome] of [
      [undefined, { kind: "result" }],
      [() => callError("GenericError"), { kind: "error", code: "GenericError" }],
      [() => uncheckedCallError("Mine"), { kind: "error", code: "Mine" }],
      [() => ({ status: 7 }), { kind: "error", code: "InternalError" }],
      [() => Promise.reject(new Error("no")), { kind: "error", code: "InternalError" }],
    ] as const) {
      const x = openHandlers(version, role);
      const { outcomes } = told(x, given);
      await x.receive(x.frame());
      expect(outcomes).toEqual([outcome]);
      expect(Object.isFrozen(outcomes[0])).toBe(true);
    }
  });
});

describe("the tasks of afterReply", () => {
  it("start in order, once, and not in the turn that gives them", async () => {
    const x = openHandlers("1.6", "station");
    const steps: string[] = [];
    let context!: HandlerContext;
    x.handle((_, given: HandlerContext) => {
      context = given;
      given.afterReply(() => new Promise(() => steps.push("one")));
      given.afterReply(() => void steps.push("two"));
      steps.push("handler");
      return x.response;
    });
    await x.receive(x.frame());
    expect(steps).toEqual(["handler", "one", "two"]);
    context.afterReply(({ kind }) => void steps.push(`late ${kind}`));
    expect(steps).toHaveLength(3);
    await x.time.advance(0);
    expect(steps.slice(3)).toEqual(["late result"]);
  });

  it("refuse what is no function, as an exception of the handler", async () => {
    const x = openHandlers("1.6", "station");
    x.handle((_, { afterReply }: HandlerContext) => {
      afterReply("later" as never);
      return x.response;
    });
    await x.receive(x.frame());
    expect(x.written()).toEqual([[4, "a-1", "InternalError", "", {}]]);
  });

  it("give a handler-error when they throw or reject, and stop no other", async () => {
    const x = openHandlers("1.6", "station");
    let ran = 0;
    x.handle((_, { afterReply }: HandlerContext) => {
      afterReply(() => {
        throw new Error("no");
      });
      afterReply(() => Promise.reject(new Error("no")));
      afterReply(() => void (ran += 1));
      return x.response;
    });
    await x.receive(x.frame());
    const error = { type: "handler-error", reason: "after-reply", messageId: "a-1", action: "Reset" }; // prettier-ignore
    expect(x.faults).toEqual([error, error]);
    expect(ran).toBe(1);
  });

  it("run after the deadline has answered, also when given later by the handler", async () => {
    const x = openHandlers("1.6", "station", { handlers: { deadlineMs: 10 } });
    const { outcomes, contexts } = told(x, () => new Promise(() => {}));
    await x.receive(x.frame());
    await x.time.advance(9);
    expect(outcomes).toEqual([]);
    await x.time.advance(1);
    const outcome = { kind: "error", code: "InternalError" };
    expect(outcomes).toEqual([outcome]);
    contexts[0]?.afterReply((given) => void outcomes.push(given));
    await x.time.advance(0);
    expect(outcomes).toEqual([outcome, outcome]);
  });

  it("are told of a write that fails", async () => {
    const x = openHandlers("1.6", "station", {
      wrote: () => {
        throw new Error("no");
      },
    });
    const { outcomes } = told(x);
    await x.receive(x.frame());
    expect(outcomes).toEqual([{ kind: "failed" }]);
    expect(x.faults).toMatchObject([{ type: "write-failure" }]);
  });

  it("run once a SEND is handled, which has no reply", async () => {
    const x = openHandlers("2.1", "csms");
    const outcomes: ReplyOutcome[] = [];
    let end!: () => void;
    x.handleSend((_, { afterReply }: HandlerContext) => {
      afterReply((outcome) => void outcomes.push(outcome));
      return new Promise<void>((resolve) => (end = resolve));
    });
    await x.receive([6, "s-1", stream, streamed]);
    expect(outcomes).toEqual([]);
    end();
    await x.time.advance(0);
    expect(outcomes).toEqual([{ kind: "none" }]);
  });
});

describe("afterReply at the end of the connection", () => {
  it("is told when a listener of the deadline ends the connection", async () => {
    const x = openHandlers("1.6", "station", { handlers: { deadlineMs: 10 } });
    const { outcomes, contexts } = told(x, () => {
      contexts[0]?.signal.addEventListener("abort", x.disconnect);
      return new Promise(() => {});
    });
    await x.receive(x.frame());
    await x.time.advance(10);
    expect(outcomes).toEqual([{ kind: "failed" }]);
    contexts[0]?.afterReply((outcome) => void outcomes.push(outcome));
    await x.time.advance(0);
    expect(outcomes).toEqual([{ kind: "failed" }, { kind: "failed" }]);
    expect(x.raws).toEqual([]);
  });

  it("is told whatever the listeners of the application stop", async () => {
    const x = openHandlers("1.6", "station");
    const outcomes: ReplyOutcome[] = [];
    x.handle((_, { signal, afterReply }: HandlerContext) => {
      signal.addEventListener("abort", (event) => event.stopImmediatePropagation());
      afterReply((outcome) => void outcomes.push(outcome));
      return new Promise(() => {});
    });
    await x.receive(x.frame());
    x.disconnect();
    await x.time.advance(0);
    expect(outcomes).toEqual([{ kind: "failed" }]);
  });

  it("is told at once of the handlers that it gives up, and of what they ask then", async () => {
    const link = createMemoryLink();
    const csms = createCsms({ offers: [offer16] });
    const sessions = unwrap(connectMemory(createStation({ offers: [offer16] }), csms, { link }));
    const outcomes: string[] = [];
    let finish!: () => void;
    const errors: unknown[] = [];
    onEvent(sessions.station, "handler-error", (event) => void errors.push(reported(event)));
    onCall(sessions.station, "Reset", async (_, { afterReply }) => {
      afterReply(({ kind }) => void outcomes.push(`first ${kind}`));
      await new Promise<void>((resolve) => (finish = resolve));
      afterReply(({ kind }) => void outcomes.push(`second ${kind}`));
      return { status: "Accepted" };
    });
    const reply = call(sessions.csms, "Reset", { type: "Soft" });
    await turn();
    link.disconnect();
    expect((await reply).ok).toBe(false);
    expect(outcomes).toEqual(["first failed"]);
    finish();
    await turn();
    expect(outcomes).toEqual(["first failed", "second failed"]);
    expect(errors).toEqual([]);
  });
});
