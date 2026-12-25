// What a session makes of the faults of its peer, on every JSON edition and on
// both sides.
import { describe, expect, it } from "vite-plus/test";
import { connect, deferred, editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Edition, Side } from "./rpc-integration-pair.js";

watchRejections();

const accepted = { status: "Accepted" };

/** An action that each side receives. */
const actions = {
  station: (version: Edition) => ({
    action: "Reset",
    request: { type: version === "1.6" ? "Soft" : "Immediate" },
    response: accepted,
  }),
  csms: (version: Edition) => ({
    action: "Authorize",
    request: version === "1.6" ? { idTag: "TAG" } : { idToken: { idToken: "TAG", type: "eMAID" } },
    response: version === "1.6" ? { idTagInfo: accepted } : { idTokenInfo: accepted },
  }),
};
const cases = editions.flatMap((version) =>
  (["station", "csms"] as const).map((to) => ({ version, to, ...actions[to](version) })),
);

describe.each(cases)("on $version, a $to", ({ version, to, action, request, response }) => {
  const legacy = version === "1.6";
  const open = () => {
    const { time, link, ...sides } = connect(version);
    return { time, link, receiver: sides[to], sender: sides[peerOf[to]] };
  };
  const error = (code: string, id = "a-1") => [4, id, code, "", {}];
  const remote = (code: string, description = "") => ({
    ok: false,
    error: { kind: "remote", code, description, details: {} },
  });
  const unmatched = (messageType: 3 | 4, messageId: string) => ({
    type: "late-response",
    messageType,
    messageId,
    reply: "unmatched",
  });
  const duplicate = (messageType: 3 | 4, messageId: string) => ({
    ...unmatched(messageType, messageId),
    action,
    reply: "duplicate",
  });
  const invalidResponse = expect.objectContaining({ kind: "invalid-response" });

  /** The connection still works, in the direction of `action`. */
  async function expectCall(sender: Side) {
    expect(await sender.call(action, request)).toEqual({ ok: true, value: response });
  }

  it("answers an unknown action with NotImplemented, which its sender ignores", async () => {
    const { receiver, sender } = open();
    await sender.inject([2, "a-1", "Nothing", {}]);
    expect(receiver.sent()).toEqual([error("NotImplemented")]);
    expect(sender.sent()).toHaveLength(1);
    expect(sender.faults()).toEqual([unmatched(4, "a-1")]);
    receiver.handle(action, () => response);
    await expectCall(sender);
  });

  it("answers a known action without a handler with NotSupported", async () => {
    const { sender } = open();
    expect(await sender.call(action, request)).toEqual(remote("NotSupported"));
  });

  it("refuses an invalid request with the code of the edition, unhandled", async () => {
    const { receiver, sender } = open();
    const handled: unknown[] = [];
    receiver.handle(action, (given) => {
      handled.push(given);
      return response;
    });
    const [key] = Object.keys(request);
    const payloads: readonly (readonly [unknown, string])[] = [
      [{}, legacy ? "OccurenceConstraintViolation" : "OccurrenceConstraintViolation"],
      [{ ...request, extra: 1 }, legacy ? "FormationViolation" : "ProtocolError"],
      [{ [key!]: 1 }, "TypeConstraintViolation"],
      [[], legacy ? "FormationViolation" : "ProtocolError"],
    ];
    for (const [payload] of payloads) await sender.inject([2, "a-1", action, payload]);
    expect(receiver.sent()).toEqual(payloads.map(([, code]) => error(code)));
    expect(handled).toEqual([]);
    await expectCall(sender);
    expect(handled).toEqual([request]);
  });

  it.each<[string, () => unknown]>([
    [
      "throws",
      () => {
        throw new Error("secret");
      },
    ],
    ["rejects", async () => Promise.reject(new Error("secret"))],
    ["gives an invalid response", () => ({ status: "secret" })],
  ])("answers InternalError, and no more, for a handler that %s", async (how, handler) => {
    const { receiver, sender } = open();
    receiver.handle(action, handler);
    const { messageId, outcome } = sender.submit(action, request);
    expect(await outcome).toEqual(remote("InternalError"));
    expect(receiver.sent()).toEqual([error("InternalError", messageId)]);
    const reason = how.startsWith("gives") ? "response" : "exception";
    const failure = how === "gives an invalid response" && {
      failure: expect.objectContaining({ version, action, kind: "response" }),
    };
    expect(receiver.faults()).toEqual([
      { type: "handler-error", reason, messageId, action, ...failure },
    ]);
    expect(sender.faults()).toEqual([]);
  });

  it("settles the call of its peer as an invalid response when its CALLRESULT is", async () => {
    const { receiver, sender } = open();
    const pending = sender.submit(action, request);
    const { messageId } = pending;
    // Its session answers NotSupported afterwards, which settles nothing more.
    const forged = receiver.inject([3, messageId, {}]);
    expect(await pending.outcome).toEqual({ ok: false, error: invalidResponse });
    await forged;
    // Even though the peer, which did not write this CALLRESULT, remembers none.
    const code = "OccurrenceConstraintViolation";
    const answers = version === "2.1" ? [[5, messageId, code, "", {}]] : [];
    expect(sender.sent().slice(1)).toEqual(answers);
    expect(receiver.faults()).toMatchObject(
      answers.map(() => ({ type: "call-result-error", messageId, code })),
    );
    expect(sender.faults()).toEqual([
      { type: "invalid-response", messageId, action },
      duplicate(4, messageId),
    ]);
    receiver.handle(action, () => response);
    await expectCall(sender);
  });

  it("answers a malformed frame on 2.x only", async () => {
    const { receiver, sender } = open();
    const malformed = ["[2,", "{}", JSON.stringify([2, 1, action, request])];
    for (const raw of malformed) await sender.inject(raw);
    expect(receiver.sent()).toEqual(
      legacy ? [] : malformed.map(() => error("RpcFrameworkError", "-1")),
    );
    expect(receiver.faults()).toMatchObject(malformed.map(() => ({ type: "refused-frame" })));
    expect(sender.faults()).toEqual(legacy ? [] : malformed.map(() => unmatched(4, "-1")));
    receiver.handle(action, () => response);
    await expectCall(sender);
  });

  it("has no unmatched or repeated reply settle a call", async () => {
    const { receiver, sender } = open();
    const handled = deferred();
    receiver.handle(action, () => handled.promise);
    const { messageId, outcome } = sender.submit(action, request);
    const replies = (id: string) => [
      [4, id, "InternalError", "", {}],
      [3, id, response],
    ];
    for (const reply of replies("other")) await receiver.inject(reply);
    handled.resolve(response);
    expect(await outcome).toEqual({ ok: true, value: response });
    for (const reply of replies(messageId)) await receiver.inject(reply);
    expect(sender.sent()).toHaveLength(1);
    expect(sender.faults()).toEqual([
      unmatched(4, "other"),
      unmatched(3, "other"),
      duplicate(4, messageId),
      duplicate(3, messageId),
    ]);
    expect(receiver.faults()).toEqual([]);
    await expectCall(sender);
  });

  it("ignores a signed CALL on 2.x, the only editions that have them", async () => {
    const { receiver, sender } = open();
    const handled: unknown[] = [];
    receiver.handle(action, (given) => {
      handled.push(given);
      return response;
    });
    await sender.inject([2, "a-1", request, `${action}-Signed`, { payload: "x" }]);
    expect(receiver.sent()).toEqual(legacy ? [error("FormationViolation")] : []);
    expect(receiver.faults()).toHaveLength(legacy ? 1 : 0);
    expect(handled).toEqual([]);
    await expectCall(sender);
  });

  it("is refused an over-long description on 2.x, and not on 1.6, which has no limit", async () => {
    const { receiver, sender } = open();
    const long = "x".repeat(256);
    const { messageId, outcome } = sender.submit(action, request);
    const forged = receiver.inject([4, messageId, "InternalError", long, {}]);
    expect(await outcome).toEqual(
      legacy ? remote("InternalError", long) : { ok: false, error: invalidResponse },
    );
    await forged;
    const types = sender.faults().map(({ type }) => type);
    // Then the reply of its own session, which settles nothing more.
    const settled = legacy ? [] : ["refused-frame", "invalid-response"];
    expect(types).toEqual([...settled, "late-response"]);
    expect(sender.sent()).toHaveLength(1);
  });

  it("gives its end to its callers, and makes no reply of the handlers it aborted", async () => {
    const { time, link, receiver, sender } = open();
    const reply = deferred();
    receiver.handle(action, () => reply.promise);
    const { outcome } = sender.submit(action, request);
    await time.advance(0);
    const cause = new Error("cable cut");
    link.disconnect(cause);
    reply.resolve(response);
    await time.advance(0);
    // Its handler was aborted: there is no reply to hand over.
    expect(receiver.faults()).toEqual([]);

    expect(time.pending).toBe(0);
    expect(await outcome).toEqual({
      ok: false,
      error: { kind: "outcome-unknown", reason: "closed", cause },
    });
    const next = await sender.call(action, request);
    expect(next).toEqual({ ok: false, error: { kind: "closed", cause } });
    expect([sender.sent().length, receiver.sent().length]).toEqual([1, 0]);
  });
});
