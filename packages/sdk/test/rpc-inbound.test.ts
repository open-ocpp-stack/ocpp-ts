import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { call, defineOffer, onCall, onEvent, onSend } from "../src/index.js";
import type { Role, SessionEvent } from "../src/index.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { createInbound } from "../src/rpc/inbound.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { systemClock } from "../src/rpc/ports.js";
import { createVirtualTime } from "../src/testing/index.js";
import { handling, offer21, openPeer, reported, untyped } from "./session-peer.js";

type Version = "1.6" | "2.0.1" | "2.1";
const editions = ["1.6", "2.0.1", "2.1"] as const;
const modern = ["2.0.1", "2.1"] as const;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const stream = "NotifyPeriodicEventStream";

const ports = { clock: systemClock, scheduler: createVirtualTime().scheduler, handling };

const unhandled: unknown[] = [];
const probe = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => void process.on("unhandledRejection", probe));
afterEach(async () => {
  await turn();
  await turn();
  process.off("unhandledRejection", probe);
  expect(unhandled.splice(0)).toEqual([]);
});

const types = [
  "call-result-error",
  "duplicate-call",
  "frame",
  "handler-error",
  "invalid-payload",
  "invalid-response",
  "late-response",
  "overload",
  "receive-error",
  "refused-frame",
  "write-failure",
] as const satisfies readonly SessionEvent["type"][];

function open(
  version: Version,
  role: Role = "station",
  options: { readonly offer?: unknown; readonly write?: (raw: string) => Promise<void> } = {},
) {
  const written: unknown[] = [];
  const events: ReturnType<typeof reported>[] = [];
  const write = async (raw: string) => void written.push(JSON.parse(raw));
  const { session, listener } = openPeer(version, role, options.write ?? write, {
    offer: options.offer as OfferInternals<Version>,
  });
  for (const type of types) onEvent(session, type, (event) => void events.push(reported(event)));
  return {
    session,
    written,
    events,
    /** The events but those of the frames. */
    faults: () => events.filter(({ type }) => type !== "frame"),
    receive: async (frame: unknown) => {
      listener.message(typeof frame === "string" ? frame : JSON.stringify(frame));
      await turn();
    },
    call: (action: string, request: unknown) =>
      untyped(call, session, action, request) as Promise<unknown>,
    handle: (handler: (request: never) => unknown, action = "Reset") =>
      untyped(onCall, session, action, handler),
  };
}

const accepted = { status: "Accepted" };
const resetOf = (version: Version) => ({ type: version === "1.6" ? "Soft" : "Immediate" });
const reset = (version: Version, id = "a-1") => [2, id, "Reset", resetOf(version)];
const error = (code: string, id = "a-1") => [4, id, code, "", {}];
const unmatched = (messageType: 3 | 4, messageId: string) => ({
  type: "late-response",
  messageType,
  messageId,
  reply: "unmatched",
});
const streamed = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };
const longId = "x".repeat(37);
const longText = "x".repeat(256);
// `longId` as a `refused-frame` event carries it.
const cutId = `${"x".repeat(36)}…`;

describe.each(editions)("incoming messages on %s", (version) => {
  const wrapperCode = version === "1.6" ? "FormationViolation" : "RpcFrameworkError";
  const unreadable = version === "1.6" ? [] : [error("RpcFrameworkError", "-1")];
  // Dropped on 2.0.1 (P4-201 §4.2.3, "allowed to drop"), a CALLRESULTERROR on 2.1 (FR.06).
  const unreadableResult = version === "2.1" ? [[5, "-1", "RpcFrameworkError", "", {}]] : [];
  const longResult = { reason: "invalid-arity", messageType: 3, messageId: "1" };
  const resultError = (code: string) => (version === "2.1" ? [[5, "1", code, "", {}]] : []);

  it.each<[string, unknown]>(
    [4, 5].flatMap((type): [string, unknown][] => [
      [`a valid ${type}`, [type, "1", "InternalError", "", {}]],
      [`a ${type} with a long description`, [type, "1", "InternalError", longText, {}]],
      [`a ${type} with null details`, [type, "1", "InternalError", "", null]],
      [`a short ${type}`, [type, "1"]],
      [`a ${type} without an id`, [type, 1, "InternalError", "", {}]],
      [`a ${type} with a long id`, [type, longId, "InternalError", "", {}]],
      [`a ${type} with the id "-1"`, [type, "-1", "RpcFrameworkError", "", {}]],
    ]),
  )("are not answered: %s", async (_, frame) => {
    const { written, receive } = open(version);
    await receive(frame);
    expect(written).toEqual([]);
  });

  it.each<[string, readonly unknown[]]>([
    ["valid", [6, "a-1", stream, streamed]],
    ["invalid", [6, "a-1", stream, {}]],
    ["without a payload", [6, "a-1", stream, null]],
    ["with an array", [6, "a-1", stream, []]],
    ["of a CALL action", [6, "a-1", "BootNotification", {}]],
    ["without an action", [6, "a-1", "", {}]],
    ["short", [6, "a-1"]],
    ["without an id", [6, 1, stream, {}]],
  ])("are not answered: a SEND %s", async (name, frame) => {
    const { written, session, receive } = open(version, "csms");
    const received: unknown[] = [];
    if (version === "2.1") {
      untyped(onSend, session, stream, (payload: unknown) => void received.push(payload));
    }
    await receive(frame);
    expect(written).toEqual([]);
    expect(received).toEqual(version === "2.1" && name === "valid" ? [streamed] : []);
  });

  it.each<[string, unknown, object, readonly unknown[]]>([
    ["no JSON", "[2,", { reason: "invalid-json" }, unreadable],
    ["no array", {}, { reason: "not-an-array" }, unreadable],
    ["no id", [2, 1, "Reset", {}], { reason: "invalid-message-id", messageType: 2 }, unreadable],
    [
      "a long id",
      [2, longId, "Reset", {}],
      { reason: "invalid-message-id", messageType: 2, messageId: cutId },
      [error(wrapperCode, longId)],
    ],
    [
      "a CALLRESULT without an id",
      [3, 1, accepted],
      { reason: "invalid-message-id", messageType: 3 },
      unreadableResult,
    ],
    [
      "a CALLRESULT with a long id",
      [3, longId, accepted],
      { reason: "invalid-message-id", messageType: 3, messageId: cutId },
      version === "2.1" ? [[5, longId, "RpcFrameworkError", "", {}]] : [],
    ],
    [
      "a short CALL",
      [2, "1", "Reset"],
      { reason: "invalid-arity", messageType: 2, messageId: "1" },
      [error(wrapperCode, "1")],
    ],
    ["no type", [null, "1"], { reason: "unknown-message-type", messageId: "1" }, []],
    ["an unknown type", [7, "1", {}], { reason: "unknown-message-type", messageId: "1" }, []],
    ["a long CALLRESULT", [3, "1", {}, {}], longResult, []],
  ])("are reported and answered as due when refused: %s", async (_, frame, refusal, answers) => {
    const { written, events, faults, receive } = open(version);
    await receive(frame);
    expect(written).toEqual(answers);
    expect(events[0]).toEqual({ type: "refused-frame", ...refusal });
    const late = refusal === longResult ? [unmatched(3, "1")] : [];
    expect(faults().slice(1)).toEqual(late);
    expect(events).toHaveLength(1 + late.length + answers.length);
  });

  // "-1" read from the peer is a message id like any other, not the one of an unreadable frame.
  it('read a malformed CALLRESULT whose id is "-1" as a reply to no CALL', async () => {
    const { written, faults, receive } = open(version);
    await receive([3, "-1", {}, {}]);
    expect(written).toEqual([]);
    expect(faults()).toEqual([
      { type: "refused-frame", reason: "invalid-arity", messageType: 3, messageId: "-1" },
      unmatched(3, "-1"),
    ]);
  });

  it("settle no CALL with a CALLRESULT whose id cannot be read", async () => {
    const csms = open(version, "csms");
    const outcome = csms.call("Reset", resetOf(version));
    let settled = false;
    void outcome.then(() => (settled = true));
    for (const id of [1, null, "", longId]) await csms.receive([3, id, accepted]);
    expect(settled).toBe(false);
    await csms.receive([3, "1", accepted]);
    await expect(outcome).resolves.toEqual({ ok: true, value: accepted });
  });

  // The peer's id is cut to the 36 code units of J16 and P4 §4.1.4, then marked.
  it.each([
    ["an over-long", `${"x".repeat(36)}yz`, cutId],
    ["a surrogate pair across the limit of an", `${"x".repeat(35)}😀`, `${"x".repeat(35)}…`],
    ["a 36-unit", "y".repeat(36), "y".repeat(36)],
    ["a short", "1", "1"],
    ["an empty", "", ""],
  ])("report %s id of a refused frame cut to the limit", async (_, id, reported) => {
    const { events, receive } = open(version);
    await receive([7, id, {}]);
    expect(events).toEqual([
      { type: "refused-frame", reason: "unknown-message-type", messageId: reported },
    ]);
  });

  // An action reaches an event only once the offer admits it (`refusalOf`).
  it.each([
    ["valid", {}],
    ["refused for its payload", []],
  ])("report no event with an action the offer lacks: a CALL %s", async (_, payload) => {
    const { session, written, events, faults, receive } = open(version);
    const compatibility: unknown[] = [];
    onEvent(session, "compatibility", (event) => void compatibility.push(event));
    const action = "A".repeat(65);
    await receive([2, "1", action, payload]);
    expect(written).toEqual([error("NotImplemented", "1")]);
    expect([...events, ...compatibility]).not.toContainEqual(expect.objectContaining({ action }));
    expect(faults().map(({ type }) => type)).toEqual(
      Array.isArray(payload) ? ["refused-frame"] : [],
    );
  });

  it.each<[string, (id: string) => unknown, readonly unknown[]]>([
    ["a CALLRESULT of an array", (id) => [3, id, []], resultError("ProtocolError")],
    ["a long CALLRESULT", (id) => [3, id, accepted, {}], resultError(wrapperCode)],
    ["a short CALLERROR", (id) => [4, id, "InternalError"], []],
    ["a CALLERROR whose code is a number", (id) => [4, id, 1, "", {}], []],
    ["a CALLERROR whose description is a number", (id) => [4, id, "InternalError", 1, {}], []],
    ["a CALLERROR whose details are null", (id) => [4, id, "InternalError", "", null], []],
    ["a CALLERROR whose details are an array", (id) => [4, id, "InternalError", longText, []], []],
  ])("settle their CALL when refused: %s", async (_, frame, answers) => {
    const csms = open(version, "csms");
    const outcome = csms.call("Reset", resetOf(version));
    await csms.receive(frame("other"));
    await csms.receive(frame("1"));
    await expect(outcome).resolves.toEqual({
      ok: false,
      error: { kind: "invalid-response", message: expect.stringMatching(/./) },
    });
    expect(csms.written.slice(1)).toEqual(answers);
    const [type] = frame("other") as [3 | 4];
    expect(csms.faults()).toEqual([
      expect.objectContaining({ type: "refused-frame", messageId: "other" }),
      unmatched(type, "other"),
      expect.objectContaining({ type: "refused-frame", messageId: "1" }),
      { type: "invalid-response", messageId: "1", action: "Reset" },
    ]);
  });

  it.each([
    [{}, "OccurrenceConstraintViolation"],
    [null, "ProtocolError"],
  ])("settle their CALL, answered once, with payload %j", async (payload, code) => {
    const csms = open(version, "csms");
    const outcome = csms.call("Reset", resetOf(version));
    await csms.receive([3, "1", payload]);
    await csms.receive([3, "1", payload]);
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    expect(csms.written.slice(1)).toEqual(resultError(code));
    const late = { type: "late-response", messageType: 3, messageId: "1", action: "Reset" };
    expect(csms.faults()).toEqual([
      { type: "invalid-response", messageId: "1", action: "Reset" },
      { ...late, reply: "duplicate" },
    ]);
  });

  it("report no invalid response for a CALL that settles otherwise", async () => {
    const csms = open(version, "csms");
    const outcomes = [1, 2].map(() => csms.call("Reset", resetOf(version)));
    await csms.receive([3, "1", accepted]);
    await csms.receive([4, "2", "InternalError", "", {}]);
    await expect(Promise.all(outcomes)).resolves.toMatchObject([
      { ok: true },
      { error: { kind: "remote" } },
    ]);
    expect(csms.faults()).toEqual([]);
  });

  it("never make two sessions answer each other's errors for ever", async () => {
    const refused = ["[", "{}", "[2,1]", '[2,"a"]', "[3,1,{}]", '[3,"a"]', '[4,"a"]', '[4,"",1]'];
    let replies = 0;
    for (const text of [...refused, '[5,"a"]', '[5,"",1]', '[6,"a"]', "[6,1]", '[2,"a","",{}]']) {
      const peers: ReturnType<typeof openPeer>[] = [];
      let frames = 0;
      const wire = (to: number) => async (raw: string) => {
        if (++frames < 50) peers[to]!.listener.message(raw);
      };
      peers.push(openPeer(version, "station", wire(1)), openPeer(version, "csms", wire(0)));
      peers[0]!.listener.message(text);
      await turn();
      expect(frames).toBeLessThanOrEqual(1);
      replies += frames;
    }
    expect(replies).toBeGreaterThan(1);
  });

  it("refuse the id of a CALL that is being handled, and free it once answered", async () => {
    const { written, handle, receive, faults } = open(version);
    const pending: ((value: unknown) => void)[] = [];
    handle(() => new Promise((resolve) => pending.push(resolve)));
    await receive(reset(version));
    // Before its authorization and its payload.
    await receive([2, "a-1", "Nothing", resetOf(version)]);
    await receive([2, "a-1", "Reset", { type: "Other" }]);
    await receive([2, "a-1", "Reset", []]);
    await receive(reset(version, "a-2"));
    expect(pending).toHaveLength(2);
    expect(written).toEqual([1, 2, 3].map(() => error("GenericError")));
    expect(faults().map(({ type }) => type)).toEqual(["refused-frame"]);
    pending[0]!(accepted);
    await turn();
    expect(written[3]).toEqual([3, "a-1", accepted]);
    await receive(reset(version));
    pending[2]!(accepted);
    await turn();
    expect(written.slice(4)).toEqual([[3, "a-1", accepted]]);
  });

  it("ignore a copy of a CALL that is being handled, whatever the order of its properties", async () => {
    const { written, handle, receive, faults } = open(version, "csms");
    const requests: Record<string, unknown>[] = [];
    let answer!: (value: unknown) => void;
    handle((request) => {
      requests.push({ ...(request as object) });
      // What a handler does to its request does not change what the copy is compared with.
      Object.assign(request, { vendorId: "changed" });
      return new Promise((resolve) => (answer = resolve));
    }, "DataTransfer");
    const data = '"data":"d","vendorId":"v"';
    await receive('[2,"a-1","DataTransfer",{"vendorId":"v","data":"d"}]');
    await receive('[2,"a-1","DataTransfer",{"vendorId":"v","data":"d"}]');
    await receive(`[ 2, "a-1", "DataTransfer", {${data}} ]`);
    expect(requests).toEqual([{ vendorId: "v", data: "d" }]);
    expect(written).toEqual([]);
    const copy = { type: "duplicate-call", messageId: "a-1", action: "DataTransfer" };
    expect(faults()).toEqual([copy, copy]);
    // What the handler made of its request is another CALL.
    await receive([2, "a-1", "DataTransfer", { vendorId: "changed", data: "d" }]);
    expect(written).toEqual([error("GenericError")]);
    answer(accepted);
    await turn();
    // One reply for all of them, and the id is free: a later copy is handled again.
    expect(written.slice(1)).toEqual([[3, "a-1", accepted]]);
    await receive('[2,"a-1","DataTransfer",{"vendorId":"v","data":"d"}]');
    expect(requests).toHaveLength(2);
  });

  it("get the code of the codec when it refuses a CALL whose id is being handled", async () => {
    const { written, handle, receive } = open(version);
    let answer!: (value: unknown) => void;
    handle(() => new Promise((resolve) => (answer = resolve)));
    await receive(reset(version));
    const malformed = [
      [2, "a-1", "Reset"],
      [2, "a-1", "Reset", {}, {}, {}],
      [2, "a-1", "", {}],
      [2, "a-1", 1, {}],
    ];
    for (const frame of malformed) await receive(frame);
    expect(written).toEqual(malformed.map(() => error(wrapperCode)));
    // The id is still that of the first CALL, which gets its own answer.
    await receive([2, "a-1", "ClearCache", {}]);
    answer(accepted);
    await turn();
    expect(written.slice(malformed.length)).toEqual([error("GenericError"), [3, "a-1", accepted]]);
  });

  it.each(["__proto__", "constructor", "toString"])("take the id %s as any other", async (id) => {
    const { written, handle, call: submit, receive, faults } = open(version, "csms");
    const pending: ((value: unknown) => void)[] = [];
    handle(() => new Promise((resolve) => pending.push(resolve)), "Heartbeat");
    const outcome = submit("Reset", resetOf(version));
    await receive([3, id, accepted]);
    await receive([4, id, "InternalError", "", {}]);
    await receive([2, id, "Heartbeat", {}]);
    await receive([2, id, "Authorize", {}]);
    expect(pending).toHaveLength(1);
    expect(written.slice(1)).toEqual([error("GenericError", id)]);
    const response = { currentTime: "2026-01-01T00:00:00Z" };
    pending[0]!(response);
    await turn();
    expect(written.slice(2)).toEqual([[3, id, response]]);
    await receive([2, id, "Heartbeat", {}]);
    expect(pending).toHaveLength(2);
    await receive([3, "1", accepted]);
    await expect(outcome).resolves.toEqual({ ok: true, value: accepted });
    expect(faults()).toEqual([unmatched(3, id), unmatched(4, id)]);
  });

  it.each(["__proto__", "constructor", "toString"])(
    "take the action %s as any other unknown one",
    async (action) => {
      const { written, handle, receive, faults, call: submit } = open(version);
      expect(() => handle(() => accepted, action)).toThrow(TypeError);
      await expect(submit(action, {})).resolves.toEqual({
        ok: false,
        error: { kind: "unsupported-action" },
      });
      await receive([2, "a-1", action, {}]);
      await receive([2, "a-2", action, []]);
      await receive([6, "a-3", action, {}]);
      expect(written).toEqual(["a-1", "a-2"].map((id) => error("NotImplemented", id)));
      // The array, and the SEND that 1.6 and 2.0.1 do not define.
      expect(faults().map(({ type }) => type)).toEqual([
        "refused-frame",
        ...(version === "2.1" ? [] : ["refused-frame"]),
      ]);
    },
  );

  it("free the id of a CALL before its reply is written", async () => {
    const written: unknown[] = [];
    const peer = openPeer(version, "station", async (raw) => {
      written.push(JSON.parse(raw));
      if (written.length === 1) peer.listener.message(JSON.stringify(reset(version)));
    });
    untyped(onCall, peer.session, "Reset", () => accepted);
    peer.listener.message(JSON.stringify(reset(version)));
    await turn();
    expect(written).toEqual([1, 2].map(() => [3, "a-1", accepted]));
  });

  // ADR 0021: a copy is ignored while the handler runs, not until the peer has its reply.
  it("handle a copy again while the reply to the first one waits to be written", async () => {
    const written: unknown[] = [];
    const releases: (() => void)[] = [];
    const { receive, faults, handle } = open(version, "station", {
      write: (raw) => {
        written.push(JSON.parse(raw));
        return new Promise((resolve) => releases.push(resolve));
      },
    });
    let handled = 0;
    handle(() => {
      handled += 1;
      return accepted;
    });
    // The write of another reply holds the turn: that of a-1 is queued, not written.
    await receive([2, "a-0", "Reset", resetOf(version)]);
    await receive(reset(version));
    expect([handled, written]).toEqual([2, [[3, "a-0", accepted]]]);
    await receive(reset(version));
    expect([handled, written]).toEqual([3, [[3, "a-0", accepted]]]);
    releases[0]!();
    await turn();
    // Now the transport has it, and has not taken it yet.
    expect(written.slice(1)).toEqual([[3, "a-1", accepted]]);
    await receive(reset(version));
    expect(handled).toBe(4);
    for (const index of [1, 2, 3]) {
      releases[index]!();
      await turn();
    }
    // Each has its own reply, with the same id.
    expect(written.slice(1)).toEqual([1, 2, 3].map(() => [3, "a-1", accepted]));
    expect(faults()).toEqual([]);
  });

  it("are authorized before their payload is validated", async () => {
    const station = open(version);
    await station.receive([2, "a-1", "BootNotification", { status: 1 }]);
    await station.receive([2, "a-2", "Nothing", { status: 1 }]);
    expect(station.written).toEqual([error("NotSupported"), error("NotImplemented", "a-2")]);
    expect(station.faults()).toEqual([]);
  });

  it("are handled at once, in order of arrival", async () => {
    const { session, listener } = openPeer(version, "station", async () => {});
    const order: unknown[] = [];
    untyped(onCall, session, "Reset", () => void order.push("Reset"));
    untyped(onCall, session, "ClearCache", () => void order.push("ClearCache"));
    listener.message(JSON.stringify([2, "a-0", "ClearCache", {}]));
    listener.message(JSON.stringify(reset(version)));
    order.push("returned");
    expect(order).toEqual(["ClearCache", "Reset", "returned"]);
  });

  it.each<[string, () => unknown]>([
    [
      "throws",
      () => {
        throw new Error("secret");
      },
    ],
    ["rejects", () => Promise.reject(new Error("secret"))],
    ["gives nothing", () => undefined],
    ["gives null", () => null],
    ["gives an array", () => []],
    ["gives an invalid response", async () => ({ status: "secret" })],
    ["gives what cannot be encoded", () => ({ status: 1n })],
    [
      "gives a proxy that is revoked before it is read",
      () => {
        const { proxy, revoke } = Proxy.revocable({ ...accepted }, {});
        queueMicrotask(revoke);
        return proxy;
      },
    ],
  ])("get InternalError from a handler that %s, and free their id", async (how, handler) => {
    const { written, handle, faults, receive } = open(version);
    handle(handler);
    await receive(reset(version));
    await receive(reset(version));
    expect(written).toEqual([1, 2].map(() => error("InternalError")));
    const reason = how.startsWith("gives") ? "response" : "exception";
    const fault = {
      type: "handler-error",
      reason,
      messageId: "a-1",
      action: "Reset",
      // Its paths, and never a value.
      ...(how === "gives an invalid response" && {
        failure: {
          version,
          action: "Reset",
          kind: "response",
          code: expect.any(String),
          diagnostics: [
            {
              instancePath: "/status",
              keyword: "enum",
              category: "value",
              code: expect.any(String),
            },
          ],
        },
      }),
    };
    expect(faults()).toEqual([fault, fault]);
    expect(JSON.stringify(faults())).not.toContain("secret");
    expect(faults().every((event) => !("failure" in event) || Object.isFrozen(event.failure))).toBe(
      true,
    );
  });

  it.each<[string, () => Promise<void>]>([
    ["rejects", () => Promise.reject(new Error("gone"))],
    [
      "throws",
      () => {
        throw new Error("gone");
      },
    ],
  ])("report each reply that a transport that %s does not take", async (_, write) => {
    const { session, events, handle, receive } = open(version, "station", { write });
    for (const type of types) {
      onEvent(session, type, () => {
        throw new Error("observer failure");
      });
      onEvent(session, type, () => Promise.reject(new Error("observer failure")) as never);
    }
    handle(() => accepted);
    const failures: readonly [unknown, number][] = [
      [reset(version), 3],
      [[2, "a-1", "Nothing", {}], 4],
    ];
    for (const [frame, messageType] of failures) {
      events.length = 0;
      await receive(frame);
      expect(events.slice(1)).toEqual([{ type: "write-failure", messageType, messageId: "a-1" }]);
    }
  });
});

// P4-201 and P4-21 Table 7 `string[255]`.
it.each(modern)("a %s CALLERROR with a long description settles its CALL only", async (version) => {
  const csms = open(version, "csms");
  const outcomes = [1, 2].map(() => csms.call("Reset", resetOf(version)));
  const settled: number[] = [];
  outcomes.forEach((outcome, index) => void outcome.then(() => settled.push(index)));
  await csms.receive([3, "1", accepted]);
  const long = (id: unknown) => [4, id, "InternalError", longText, { at: 1 }];
  for (const id of ["other", "", longId, 2, null, "2"]) await csms.receive(long(id));
  expect(settled).toEqual([0, 1]);
  await expect(outcomes[1]).resolves.toEqual({
    ok: false,
    error: { kind: "invalid-response", message: expect.stringMatching(/./) },
  });
  expect(csms.written).toHaveLength(2);
  const refusal = { type: "refused-frame", messageType: 4 };
  expect(csms.faults()).toEqual([
    { ...refusal, reason: "invalid-error", messageId: "other" },
    unmatched(4, "other"),
    { ...refusal, reason: "invalid-message-id", messageId: "" },
    { ...refusal, reason: "invalid-message-id", messageId: cutId },
    { ...refusal, reason: "invalid-message-id" },
    { ...refusal, reason: "invalid-message-id" },
    { ...refusal, reason: "invalid-error", messageId: "2" },
    { type: "invalid-response", messageId: "2", action: "Reset" },
  ]);
});

it.each(modern)("a signed CALL on %s is neither reported nor answered", async (version) => {
  const { written, events, receive } = open(version);
  await receive([2, "a-1", {}, "Reset-Signed", { payload: "x" }]);
  await receive([2, "a-1", [], "Reset-Signed", null]);
  expect([written, events]).toEqual([[], []]);
  await receive([2, "a-1", {}, "Reset", { payload: "x" }]);
  expect(written).toEqual([error("RpcFrameworkError")]);
});

describe("a validator that throws", () => {
  const malformed = { $schema: "http://json-schema.org/draft-06/schema#", type: 1 };
  const withReset = (kind: "request" | "response", schema: object = malformed) =>
    offerInternals(
      defineOffer({
        version: "2.1",
        binding: "json",
        schemas: { ...schemas21, [kind]: { ...schemas21[kind], Reset: schema } } as never,
      }),
    );

  it("on a request, gives InternalError and frees the id", async () => {
    const { written, handle, faults, receive } = open("2.1", "station", {
      offer: withReset("request"),
    });
    handle(() => accepted);
    await receive(reset("2.1"));
    await receive(reset("2.1"));
    expect(written).toEqual([1, 2].map(() => error("InternalError")));
    expect(faults()).toEqual([{ type: "receive-error" }, { type: "receive-error" }]);
  });

  it("on a response, settles the CALL as an invalid response", async () => {
    const csms = open("2.1", "csms", { offer: withReset("response") });
    const outcome = csms.call("Reset", resetOf("2.1"));
    await csms.receive([3, "1", accepted]);
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
    expect(csms.faults()).toEqual([{ type: "invalid-response", messageId: "1", action: "Reset" }]);
  });

  it("is not all that refuses a response without an object", async () => {
    const offer = withReset("response", { $schema: malformed.$schema });
    const [station, csms] = [open("2.1", "station", { offer }), open("2.1", "csms", { offer })];
    station.handle(() => null);
    await station.receive(reset("2.1"));
    expect(station.written).toEqual([error("InternalError")]);
    const outcome = csms.call("Reset", resetOf("2.1"));
    await csms.receive([3, "1", null]);
    await expect(outcome).resolves.toMatchObject({ error: { kind: "invalid-response" } });
  });

  it("on the response of a handler, gives InternalError and frees the id", async () => {
    const { written, handle, receive } = open("2.1", "station", { offer: withReset("response") });
    handle(() => accepted);
    await receive(reset("2.1"));
    await receive(reset("2.1"));
    expect(written).toEqual([1, 2].map(() => error("InternalError")));
  });
});

it.each<[string, readonly object[], () => unknown]>([
  [
    "throws",
    [{ type: "handler-error", reason: "exception", messageId: "a-1", action: stream }],
    () => {
      throw new Error("secret");
    },
  ],
  [
    "rejects",
    [{ type: "handler-error", reason: "exception", messageId: "a-1", action: stream }],
    () => Promise.reject(new Error("secret")),
  ],
  ["gives a response", [], () => accepted],
])("a SEND is not answered for a handler that %s", async (_, expected, handler) => {
  const { session, written, events, faults, receive } = open("2.1", "csms");
  const received: unknown[] = [];
  untyped(onSend, session, stream, (payload: unknown) => {
    received.push(payload);
    return handler();
  });
  await receive([6, "a-1", stream, streamed]);
  expect(received).toEqual([streamed]);
  expect(written).toEqual([]);
  expect(faults()).toEqual(expected);
  expect(events).toHaveLength(1 + expected.length);
});

it("a SEND takes no id from the CALLs", async () => {
  const { session, written, receive } = open("2.1", "csms");
  const received: unknown[] = [];
  untyped(onSend, session, stream, (payload: unknown) => {
    received.push(payload);
    return new Promise(() => {});
  });
  for (const _ of [1, 2]) await receive([6, "a-1", stream, streamed]);
  await receive([2, "a-1", "Heartbeat", {}]);
  expect(received).toEqual([streamed, streamed]);
  expect(written).toEqual([error("NotSupported")]);
});

it("a CALL whose handling fails frees its id", async () => {
  const events: unknown[] = [];
  const posted: unknown[] = [];
  let handled = 0;
  const handler = () => {
    handled += 1;
    throw new Error("handler failure");
  };
  const { receive } = createInbound({
    scope: {
      version: "2.1",
      binding: "json",
      role: "station",
      offer: offerInternals(offer21) as never,
    },
    handlers: new Map([["Reset", handler]]),
    encode: () => ({ ok: true, value: { raw: "", payload: {} } }),
    post: async (message) => {
      posted.push(message);
      return { ok: true, value: undefined };
    },
    settle: () => ({ kind: "unmatched" }),
    fits: () => true,
    ended: () => false,
    emit: (occurrence) => {
      if (occurrence.type === "handler-error") throw new Error("emit failure");
      events.push(occurrence.type);
    },
    ...ports,
  });
  for (const _ of [1, 2]) {
    void receive({ kind: "call", messageId: "a-1", action: "Reset", payload: resetOf("2.1") });
    await turn();
  }
  expect([handled, posted]).toEqual([2, []]);
  expect(events).toEqual(["frame", "receive-error", "frame", "receive-error"]);
});

it("a reply that cannot be encoded is a receive error", async () => {
  const events: unknown[] = [];
  const { receive } = createInbound({
    scope: {
      version: "2.1",
      binding: "json",
      role: "station",
      offer: offerInternals(offer21) as never,
    },
    handlers: new Map(),
    encode: () => ({ ok: false, error: new TypeError("unencodable") }),
    post: async () => ({ ok: true, value: undefined }),
    settle: () => ({ kind: "unmatched" }),
    fits: () => true,
    ended: () => false,
    emit: (occurrence) => events.push(occurrence),
    ...ports,
  });
  void receive({ kind: "call", messageId: "a-1", action: "Nothing", payload: {} });
  await turn();
  expect(events.slice(1)).toEqual([{ type: "receive-error" }]);
});

it("a CALL whose channel cannot read it again has no copy: its id is refused", async () => {
  const posted: unknown[] = [];
  const { receive } = createInbound({
    scope: {
      version: "2.1",
      binding: "json",
      role: "station",
      offer: offerInternals(offer21) as never,
    },
    handlers: new Map([["Reset", () => new Promise(() => {})]]),
    encode: () => ({ ok: true, value: { raw: "", payload: {} } }),
    post: async (message) => {
      posted.push(message);
      return { ok: true, value: undefined };
    },
    settle: () => ({ kind: "unmatched" }),
    fits: () => true,
    ended: () => false,
    emit: () => {},
    ...ports,
  });
  for (const _ of [1, 2]) {
    void receive({ kind: "call", messageId: "a-1", action: "Reset", payload: resetOf("2.1") });
  }
  await turn();
  expect(posted).toMatchObject([{ kind: "error", messageId: "a-1", code: "GenericError" }]);
});
