// The replies that a session sends without a check, on demand (#426, ADR 0023). The
// replies that it checks are those of rpc-inbound and session-validation.
import { describe, expect, it } from "vite-plus/test";
import { callError, onCall, onEvent } from "../src/index.js";
import { onInvalidCall, uncheckedCallError, uncheckedResponse } from "../src/rpc/testing.js";
import type { InboundOutcome, Middleware, SessionEvent } from "../src/index.js";
import { forgeries, openPeer, untyped } from "./session-peer.js";

type Version = "1.6" | "2.0.1" | "2.1";
const editions = ["1.6", "2.0.1", "2.1"] as const;
const accepted = { status: "Accepted" };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function open(version: Version, middleware: readonly Middleware[] = [], maxBytes?: number) {
  const written: unknown[] = [];
  const errors: SessionEvent[] = [];
  const { session, listener } = openPeer(
    version,
    "station",
    async (raw) => void written.push(JSON.parse(raw)),
    { middleware, ...(maxBytes !== undefined && { limits: { maxBytes } }) },
  );
  onEvent(session, "handler-error", (event) => void errors.push(event));
  const type = version === "1.6" ? "Soft" : "Immediate";
  let last = 0;
  return {
    errors,
    /** What the peer gets of a Reset that the handler answers with `given`. */
    async answer(given: unknown) {
      const remove = untyped(onCall, session, "Reset", () => given) as () => void;
      listener.message(JSON.stringify([2, `a-${++last}`, "Reset", { type }]));
      await turn();
      remove();
      const [kind, , ...content] = written.pop() as unknown[];
      return [kind, ...content];
    },
  };
}

describe.each(editions)("a reply that is not checked, on %s", (version) => {
  it("is sent as it is given, valid or not, and is no error of the handler", async () => {
    const { answer, errors } = open(version);
    for (const payload of [
      { status: "Perhaps" },
      { status: "Accepted", more: [1] },
      {},
      accepted,
    ]) {
      expect(await answer(uncheckedResponse(payload))).toEqual([3, payload]);
    }
    expect(await answer(uncheckedCallError("Custom"))).toEqual([4, "Custom", "", {}]);
    const long = "é".repeat(300);
    const details = JSON.parse('{"a":[null],"__proto__":1}') as unknown;
    expect(await answer(uncheckedCallError("", long, details))).toEqual([4, "", long, details]);
    expect(await answer(uncheckedCallError("InternalError", "why"))).toEqual([
      4,
      "InternalError",
      "why",
      {},
    ]);
    expect(errors).toEqual([]);
  });

  it("is an error of the handler when the frame cannot carry it", async () => {
    const { answer, errors } = open(version, [], 200);
    const given = [
      ...[null, [], 7, { status: undefined }].map(uncheckedResponse),
      uncheckedResponse({ status: "x".repeat(300) }),
      ...[null, [], { a: 1n }].map((details) => uncheckedCallError("Custom", "", details)),
      untyped(uncheckedCallError, 7),
      untyped(uncheckedCallError, "Custom", 7),
    ];
    for (const reply of given) expect(await answer(reply)).toEqual([4, "InternalError", "", {}]);
    expect(errors).toHaveLength(given.length);
    expect(errors).toMatchObject(given.map(() => ({ reason: "response" })));
  });

  it("is what its functions gave, and no copy of it", async () => {
    const { answer } = open(version);
    const response = uncheckedResponse({ status: "Perhaps" });
    expect(Object.isFrozen(response)).toBe(true);
    const copies = forgeries(response).filter(([name]) => name !== "structured clone");
    for (const [, copy] of copies) expect((await answer(copy))[1]).toBe("InternalError");
    expect(await answer(callError("Custom" as never))).toEqual([4, "InternalError", "", {}]);
  });

  it("goes through the middleware, which may give one too", async () => {
    const seen: InboundOutcome[] = [];
    let replaced: ((inner: InboundOutcome) => unknown) | undefined;
    const outer: Middleware = async (_, next) => {
      const outcome = await next();
      seen.push(outcome);
      return outcome;
    };
    const inner: Middleware = async (_, next) => {
      const outcome = await next();
      return (replaced ? replaced(outcome) : outcome) as InboundOutcome;
    };
    const { answer } = open(version, [outer, inner]);
    expect(await answer(uncheckedResponse({ status: "Perhaps" }))).toEqual([
      3,
      { status: "Perhaps" },
    ]);
    expect(await answer(uncheckedCallError("Custom", "why", { a: 1 }))).toEqual([
      4,
      "Custom",
      "why",
      { a: 1 },
    ]);
    replaced = () => uncheckedResponse({ status: "Never" });
    expect(await answer(accepted)).toEqual([3, { status: "Never" }]);
    expect(seen).toEqual([
      { kind: "unchecked-response", payload: { status: "Perhaps" } },
      { kind: "unchecked-call-error", code: "Custom", description: "why", details: { a: 1 } },
      { kind: "unchecked-response", payload: { status: "Never" } },
    ]);
    expect(Object.isFrozen((seen[0] as { payload: object }).payload)).toBe(true);
    // A copy with another payload is a response like any other.
    replaced = (outcome) => ({ ...outcome, kind: "response" });
    expect((await answer(uncheckedResponse({ status: "Perhaps" })))[1]).toBe("InternalError");
  });

  it("answers a CALL that validation refuses too", async () => {
    const written: unknown[] = [];
    const { session, listener } = openPeer(version, "station", async (raw) => {
      written.push(JSON.parse(raw));
    });
    onInvalidCall(session, () => uncheckedCallError("Custom"));
    listener.message('[2,"b","Reset",{"type":"?"}]');
    await turn();
    expect(written).toEqual([[4, "b", "Custom", "", {}]]);
  });
});
