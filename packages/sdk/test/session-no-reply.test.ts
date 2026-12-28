// A CALL that a handler leaves unanswered on demand (#482, ADR 0023): no frame, and
// its place is free. The replies that it sends unchecked are those of
// session-unchecked-replies.
import { describe, expect, it } from "vite-plus/test";
import { onCall, onEvent, onSend } from "../src/index.js";
import { noReply, sendRaw, uncheckedResponse } from "../src/rpc/testing.js";
import type { Middleware, ReplyOutcome, SessionEvent } from "../src/index.js";
import { openPeer, untyped } from "./session-peer.js";

const editions = ["1.6", "2.0.1", "2.1"] as const;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function open(version: (typeof editions)[number], middleware: readonly Middleware[] = []) {
  const written: unknown[] = [];
  const errors: SessionEvent[] = [];
  const { session, listener } = openPeer(
    version,
    "station",
    async (raw) => void written.push(JSON.parse(raw)),
    // One place: a CALL left in flight would refuse the next one.
    { middleware, handlers: { maxInFlight: 1, deadlineMs: null } },
  );
  onEvent(session, "handler-error", (event) => void errors.push(event));
  const type = version === "1.6" ? "Soft" : "Immediate";
  const reset = (id: string) => listener.message(JSON.stringify([2, id, "Reset", { type }]));
  return { session, written, errors, reset };
}

describe.each(editions)("a CALL left unanswered, on %s", (version) => {
  it("gets no frame, frees its place and tells afterReply", async () => {
    const { session, written, errors, reset } = open(version);
    const outcomes: ReplyOutcome[] = [];
    let silent = true;
    untyped(onCall, session, "Reset", (_: unknown, { afterReply }: never) => {
      (afterReply as (task: (outcome: ReplyOutcome) => void) => void)(
        (outcome) => void outcomes.push(outcome),
      );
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
