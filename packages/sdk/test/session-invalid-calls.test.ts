// A session that hands invalid CALLs to the application, and sends invalid ones, on
// demand (#426, ADR 0023). Without either, nothing changes: rpc-inbound, session-frames
// and session-validation check the strict refusals.
import { describe, expect, it } from "vite-plus/test";
import { callError, onCall, onEvent } from "../src/index.js";
import { onInvalidCall, submitUnchecked } from "../src/rpc/testing.js";
import type { HandlerLimits, Middleware, Role, SessionEvent } from "../src/index.js";
import type { InvalidCallContext } from "../src/rpc/testing.js";
import { deferred } from "./rpc-integration-pair.js";
import { refusedWith } from "./refused-payload.js";
import { openPeer, reported, untyped } from "./session-peer.js";

type Version = "1.6" | "2.0.1" | "2.1";
const editions = ["1.6", "2.0.1", "2.1"] as const;
const accepted = { status: "Accepted" };
const structure = (version: Version) =>
  version === "1.6" ? "FormationViolation" : "ProtocolError";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function open(
  version: Version,
  role: Role = "station",
  middleware: readonly Middleware[] = [],
  handlers: HandlerLimits = {},
) {
  const written: unknown[] = [];
  const events: SessionEvent[] = [];
  const { session, listener } = openPeer(
    version,
    role,
    async (raw) => void written.push(JSON.parse(raw)),
    { middleware, handlers },
  );
  for (const type of ["invalid-payload", "handler-error", "duplicate-call", "overload"] as const) {
    onEvent(session, type, (event) => void events.push(event));
  }
  return {
    session,
    written,
    told: () => events.map(reported),
    receive: async (frame: unknown) => {
      listener.message(JSON.stringify(frame));
      await turn();
    },
  };
}

const invalid = { type: "Sideways", secret: "s3cret" };

describe.each(editions)("a CALL that validation refuses, on %s", (version) => {
  it("reaches the handler that takes them, with its failure, and is answered by it", async () => {
    const station = open(version);
    const seen: [unknown, InvalidCallContext][] = [];
    onInvalidCall(station.session, (request, context) => {
      seen.push([request, context]);
      return accepted;
    });
    const nominal: unknown[] = [];
    untyped(onCall, station.session, "Reset", (request: unknown) => {
      nominal.push(request);
      return accepted;
    });
    await station.receive([2, "a-1", "Reset", invalid]);
    expect(nominal).toEqual([]);
    expect(station.written).toEqual([[3, "a-1", accepted]]);
    const [[request, context] = expect.fail("not handled")] = seen;
    expect(request).toEqual(invalid);
    expect(context).toMatchObject({ messageId: "a-1", action: "Reset", session: station.session });
    expect(Object.isFrozen(context.failure.diagnostics)).toBe(true);
    expect(context.failure.diagnostics).toContainEqual({
      instancePath: "/type",
      keyword: "enum",
      category: "value",
      code: "PropertyConstraintViolation",
    });
    // The event has the failure without its paths, and nothing of the payload.
    const [event] = station.told();
    expect(event).toEqual({
      type: "invalid-payload",
      messageType: 2,
      messageId: "a-1",
      action: "Reset",
      ...refusedWith(context.failure.code),
      delivered: true,
    });
    expect(JSON.stringify(event)).not.toMatch(/s3cret|secret|Sideways|instancePath/);
  });

  it("is refused as without the handler when that gives nothing", async () => {
    const [strict, station] = [open(version), open(version)];
    onInvalidCall(station.session, () => undefined);
    for (const frame of [
      [2, "a-1", "Reset", invalid],
      [2, "a-2", "Reset", null],
    ]) {
      await strict.receive(frame);
      await station.receive(frame);
    }
    expect(strict.written).toHaveLength(2);
    expect(station.written).toEqual(strict.written);
    expect(station.told().map((event) => event.type)).toEqual([
      "invalid-payload",
      "invalid-payload",
    ]);
  });

  it("reaches it with a null payload, which is no structure", async () => {
    const station = open(version);
    const seen: unknown[] = [];
    onInvalidCall(station.session, (request, { failure }) => {
      seen.push(request, failure);
      return accepted;
    });
    await station.receive([2, "a-1", "Reset", null]);
    const diagnostic = { instancePath: "", keyword: "type", category: "structure" };
    const code = structure(version);
    expect(seen).toEqual([
      null,
      { version, action: "Reset", kind: "request", code, diagnostics: [{ ...diagnostic, code }] },
    ]);
    expect(station.written).toEqual([[3, "a-1", accepted]]);
  });

  it("may be answered with a call error, and its response is checked as any other", async () => {
    const station = open(version);
    const outcomes = [callError("SecurityError"), { status: "Perhaps" }, null];
    onInvalidCall(station.session, () => outcomes.shift());
    for (const id of ["a-1", "a-2", "a-3"]) await station.receive([2, id, "Reset", invalid]);
    onInvalidCallThrows(station.session);
    expect(station.written).toEqual([
      [4, "a-1", "SecurityError", "", {}],
      [4, "a-2", "InternalError", "", {}],
      [4, "a-3", "InternalError", "", {}],
    ]);
    const errors = station.told().filter(({ type }) => type === "handler-error");
    expect(errors).toMatchObject([
      { reason: "response", messageId: "a-2", failure: { kind: "response" } },
      { reason: "response", messageId: "a-3" },
    ]);
  });

  it("does not reach it when the session refuses more than its payload", async () => {
    const station = open(version);
    const seen: unknown[] = [];
    onInvalidCall(station.session, (request) => void seen.push(request));
    await station.receive([2, "a-1", "Unknown", {}]);
    await station.receive([2, "a-2", "Reset", []]);
    await station.receive([2, "a-3", "Reset", { type: version === "1.6" ? "Soft" : "Immediate" }]);
    expect(seen).toEqual([]);
    expect(station.written).toEqual([
      [4, "a-1", "NotImplemented", "", {}],
      [4, "a-2", structure(version), "", {}],
      [4, "a-3", "NotSupported", "", {}],
    ]);
    expect(station.told()).toMatchObject([{ messageId: "a-2", delivered: false }]);
  });

  it("ignores a copy, and refuses its id for another one, while it is handled", async () => {
    const station = open(version);
    const { promise, resolve } = deferred();
    onInvalidCall(station.session, () => promise);
    await station.receive([2, "a-1", "Reset", invalid]);
    await station.receive([2, "a-1", "Reset", invalid]);
    await station.receive([2, "a-1", "Reset", { type: "Other" }]);
    resolve(accepted);
    await turn();
    expect(station.written).toEqual([
      [4, "a-1", "GenericError", "", {}],
      [3, "a-1", accepted],
    ]);
    expect(station.told()).toMatchObject([
      { type: "invalid-payload", delivered: true },
      { type: "duplicate-call" },
    ]);
  });
});

function onInvalidCallThrows(session: ReturnType<typeof open>["session"]) {
  expect(() => onInvalidCall(session, () => undefined)).toThrow("already registered");
}

describe("the handler of the invalid CALLs", () => {
  it("is one, removed by what its registration gave, and no other", async () => {
    const station = open("1.6");
    const remove = onInvalidCall(station.session, () => accepted);
    onInvalidCallThrows(station.session);
    remove();
    const second = onInvalidCall(station.session, () => accepted);
    remove();
    onInvalidCallThrows(station.session);
    second();
    await station.receive([2, "a-1", "Reset", invalid]);
    expect(station.written).toEqual([[4, "a-1", "PropertyConstraintViolation", "", {}]]);
    expect(() => untyped(onInvalidCall, station.session, "Reset")).toThrow(TypeError);
    expect(() => untyped(onInvalidCall, {}, () => undefined)).toThrow(TypeError);
  });

  it("gets the first CALL of an id, whatever a listener of its event has received", async () => {
    const station = open("1.6");
    const seen: unknown[] = [];
    onInvalidCall(station.session, (request) => {
      seen.push(request);
      return new Promise(() => {});
    });
    // The first event has another CALL of the id received, once the first is admitted.
    let nested: Promise<void> | undefined;
    const other = [2, "a-1", "Reset", { type: "Other" }];
    onEvent(station.session, "invalid-payload", () => {
      nested ??= station.receive(other);
    });
    await station.receive([2, "a-1", "Reset", invalid]);
    await nested;
    expect(seen).toEqual([invalid]);
    expect(station.written).toEqual([[4, "a-1", "GenericError", "", {}]]);
  });

  it("is told as delivered only once the CALL is admitted", async () => {
    const limits = { maxInFlight: 1 };
    const station = open("1.6", "station", [], limits);
    const seen: unknown[] = [];
    onInvalidCall(station.session, (request) => {
      seen.push(request);
      return new Promise(() => {});
    });
    await station.receive([2, "a-1", "Reset", invalid]);
    await station.receive([2, "a-2", "Reset", invalid]);
    expect(seen).toHaveLength(1);
    expect(station.told()).toMatchObject([
      { type: "invalid-payload", messageId: "a-1", delivered: true },
      { type: "invalid-payload", messageId: "a-2", delivered: false },
      { type: "overload", messageId: "a-2", bound: "in-flight" },
    ]);
    expect(station.written).toEqual([[4, "a-2", "GenericError", "", {}]]);
  });

  it("runs inside the middleware, which the context tells of the failure", async () => {
    const seen: unknown[] = [];
    const station = open("1.6", "station", [
      async (context, next) => {
        seen.push(context.failure?.code);
        const outcome = await next();
        seen.push(outcome.kind);
        return outcome;
      },
    ]);
    onCall(station.session as never, "Reset" as never, (() => accepted) as never);
    onInvalidCall(station.session, () => undefined);
    await station.receive([2, "a-1", "Reset", { type: "Soft" }]);
    await station.receive([2, "a-2", "Reset", { type: "Other" }]);
    expect(seen).toEqual([undefined, "response", "PropertyConstraintViolation", "call-error"]);
    expect(station.written).toEqual([
      [3, "a-1", accepted],
      [4, "a-2", "PropertyConstraintViolation", "", {}],
    ]);
  });

  it("answers a DataTransfer without a readable vendor", async () => {
    const station = open("1.6");
    onInvalidCall(station.session, () => accepted);
    const requests = [null, {}, { vendorId: 7 }, { vendorId: "acme", messageId: 7 }];
    for (const [index, request] of requests.entries()) {
      await station.receive([2, `a-${index}`, "DataTransfer", request]);
    }
    expect(station.written).toEqual(requests.map((_, index) => [3, `a-${index}`, accepted]));
  });

  it("gets no SEND", async () => {
    const csms = open("2.1", "csms");
    const seen: unknown[] = [];
    onInvalidCall(csms.session, (request) => void seen.push(request));
    await csms.receive([6, "s-1", "NotifyPeriodicEventStream", {}]);
    expect(seen).toEqual([]);
    expect(csms.told()).toMatchObject([{ messageType: 6, delivered: false }]);
    expect(csms.written).toEqual([]);
  });
});

describe.each(editions)("submitUnchecked on %s", (version) => {
  it("sends an invalid request, tells its failure and checks its response", async () => {
    const csms = open(version, "csms");
    const operation = submitUnchecked(csms.session as never, "Reset" as never, invalid);
    expect(Object.isFrozen(operation)).toBe(true);
    expect(operation.failure).toMatchObject({ version, action: "Reset", kind: "request" });
    await turn();
    expect(csms.written).toEqual([[2, "1", "Reset", invalid]]);
    expect([operation.messageId, operation.state]).toEqual(["1", "awaiting-response"]);
    await csms.receive([3, "1", { status: "Perhaps" }]);
    await expect(operation.outcome).resolves.toMatchObject({
      error: { kind: "invalid-response" },
    });
    expect(operation.state).toBe("failed");

    const canceled = submitUnchecked(csms.session as never, "Reset" as never, null);
    canceled.cancel("reason");
    await expect(canceled.outcome).resolves.toMatchObject({ ok: false });
  });

  it("sends a valid one as submit does, without a failure", async () => {
    const csms = open(version, "csms");
    const request = { type: version === "1.6" ? "Soft" : "Immediate" };
    const operation = submitUnchecked(csms.session as never, "Reset" as never, request);
    expect("failure" in operation).toBe(false);
    await turn();
    await csms.receive([3, "1", accepted]);
    await expect(operation.outcome).resolves.toEqual({ ok: true, value: accepted });
  });

  it("sends neither what JSON cannot write nor an action of the peer", async () => {
    const csms = open(version, "csms");
    const outcomes = [
      submitUnchecked(csms.session as never, "Reset" as never, { type: undefined }),
      submitUnchecked(csms.session as never, "Reset" as never, []),
      submitUnchecked(csms.session as never, "BootNotification" as never, {}),
    ].map(({ outcome }) => outcome);
    await expect(Promise.all(outcomes)).resolves.toMatchObject([
      { error: { kind: "transport" } },
      { error: { kind: "transport" } },
      { error: { kind: "unsupported-action" } },
    ]);
    expect(csms.written).toEqual([]);
  });
});
