// The CALLs of a session while others wait, through its public API.
import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { onEvent, onSend, send, submit } from "../src/index.js";
import type { CallOptions, Deadlines, Role } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { SendPayloadOf } from "../src/model/index.js";
import type { VirtualTime } from "../src/testing/index.js";
import { connect, deferred, editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred, Edition, Settings } from "./rpc-integration-pair.js";
import { openPeer, reported, untyped } from "./session-peer.js";

watchRejections();

const times: VirtualTime[] = [];
function watched(time: VirtualTime): VirtualTime {
  times.push(time);
  return time;
}
afterEach(() => {
  // No test leaves a timer behind. Were none watched, this would prove nothing.
  expect(times).not.toEqual([]);
  for (const time of times.splice(0)) expect(time.pending).toBe(0);
});

const none: Deadlines = { queueMs: null, writeMs: null, responseMs: null, totalMs: null };
const request = (data: string) => ({ vendorId: "Scheduling", data });
const response = (data: string) => ({ status: "Accepted", data: `re ${data}` });
const replied = (data: string) => ({ ok: true, value: response(data) });
const stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = {
  id: 0,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [{ t: 0, v: "1" }],
};
const failed = (error: object) => ({ ok: false, error });
const unknown = (reason: string, rest: object = {}) =>
  failed({ kind: "outcome-unknown", reason, ...rest });
const expired = (deadline: string) => failed({ kind: "deadline", deadline });

/**
 * Both ends of a connection. `side` transfers data to its peer, which answers
 * when `answer` is called with the same data.
 */
function exchange(
  version: Edition,
  side: Role = "station",
  settings: Settings = {},
  other: Settings = {},
) {
  const peer = peerOf[side];
  const ends = connect(version, undefined, {
    [side]: settings,
    // Its answers come when a test says so.
    [peer]: { ...other, handlers: { deadlineMs: null } },
  });
  const { time } = ends;
  watched(time);
  const handled: string[] = [];
  const answers = new Map<string, Deferred>();
  ends[peer].handle("DataTransfer", ({ data }: { readonly data: string }) => {
    handled.push(data);
    const answer = deferred();
    answers.set(data, answer);
    return answer.promise;
  });
  return {
    ends,
    time,
    /** The data that reached the handler of the peer, in order. */
    handled,
    settle: () => time.advance(0),
    submit: (data: string, options?: CallOptions) =>
      ends[side].submit("DataTransfer", request(data), options),
    call: (data: string, options?: CallOptions) =>
      ends[side].call("DataTransfer", request(data), options),
    answer: async (data: string, value: unknown = response(data)) => {
      await time.advance(0);
      answers.get(data)!.resolve(value);
      await time.advance(0);
    },
    /** The outgoing messages of `side`: the type, and the data or the action. */
    sent: () =>
      (ends[side].sent() as readonly (readonly unknown[])[]).map(([type, , action]) =>
        type === 2 || type === 6 ? [type, action] : [type],
      ),
  };
}

describe.each(editions)("the simultaneous CALLs of OCPP %s", (version) => {
  it.each(["station", "csms"] as const)(
    "settle with their own outcomes, canceled ones included (%s)",
    async (side) => {
      const x = exchange(version, side);
      const submitted = ["a", "b", "c", "d"].map((data) => x.submit(data));
      const [, b, c] = submitted;
      await x.settle();
      expect(submitted.map(({ state }) => state)).toEqual([
        "awaiting-response",
        "queued",
        "queued",
        "queued",
      ]);
      b!.cancel("changed");
      await x.answer("a");
      expect(c!.state).toBe("awaiting-response");
      c!.cancel("bored");
      await x.answer("c");
      await x.answer("d");
      const outcomes = await Promise.all(submitted.map(({ outcome }) => outcome));
      expect(outcomes).toEqual([
        replied("a"),
        failed({ kind: "canceled", cause: "changed" }),
        unknown("canceled", { cause: "bored" }),
        replied("d"),
      ]);
      expect(submitted.map(({ state }) => state)).toEqual([
        "completed",
        "canceled",
        "outcome-unknown",
        "completed",
      ]);
      // The one that waited was never sent. The one in flight was, once.
      expect(x.handled).toEqual(["a", "c", "d"]);
      expect(new Set(submitted.map(({ messageId }) => messageId)).size).toBe(4);
      expect(x.ends[side].faults()).toEqual([
        {
          type: "late-response",
          messageType: 3,
          messageId: c!.messageId,
          action: "DataTransfer",
          reply: "late",
        },
      ]);
    },
  );

  it("leave at once from the two sides, one each", async () => {
    const x = exchange(version);
    x.ends.station.handle("DataTransfer", ({ data }: { readonly data: string }) => response(data));
    const own = x.submit("a");
    const other = x.ends.csms.call("DataTransfer", request("b"));
    await x.settle();
    // The reply leaves while the CALL of the same side waits for its own.
    expect(await other).toEqual(replied("b"));
    expect(own.state).toBe("awaiting-response");
    await x.answer("a");
    expect(await own.outcome).toEqual(replied("a"));
  });

  it("are followed on one handle", async () => {
    const x = exchange(version);
    const first = x.submit("a");
    const operation = x.submit("b");
    const states = [operation.state];
    await x.answer("a");
    states.push(operation.state);
    await x.answer("b");
    states.push(operation.state);
    expect(states).toEqual(["queued", "awaiting-response", "completed"]);
    expect(first.state).toBe("completed");
    operation.cancel();
    expect(operation.state).toBe("completed");
    expect(() => untyped(Reflect.set, operation, "state", "queued")).not.toThrow();
    expect(operation.state).toBe("completed");
  });

  it("let a reply to the peer pass while they wait", async () => {
    const x = exchange(version);
    x.ends.station.handle("DataTransfer", ({ data }: { readonly data: string }) => response(data));
    const waiting = ["a", "b"].map((data) => x.submit(data));
    await x.settle();
    expect(await x.ends.csms.call("DataTransfer", request("c"))).toEqual(replied("c"));
    expect(x.sent()).toEqual([[2, "DataTransfer"], [3]]);
    expect(waiting.map(({ state }) => state)).toEqual(["awaiting-response", "queued"]);
    await x.answer("a");
    await x.answer("b");
    expect(await waiting[1]!.outcome).toEqual(replied("b"));
  });
});

describe.each(editions)("a signal on a CALL of OCPP %s", (version) => {
  it.each(["submit", "call"] as const)(
    "prevents it when aborted before (%s)",
    async (operation) => {
      const x = exchange(version);
      const reason = new Error("too late");
      const given = x[operation]("a", { signal: AbortSignal.abort(reason) });
      const outcome = "outcome" in given ? given.outcome : given;
      const result = await outcome;
      expect(result).toEqual(failed({ kind: "canceled", cause: reason }));
      expect(!result.ok && result.error).toHaveProperty("cause", reason);
      await x.settle();
      expect([x.sent(), x.handled, x.time.pending]).toEqual([[], [], 0]);
    },
  );

  it.each(["submit", "call"] as const)("cancels it while it waits (%s)", async (operation) => {
    const x = exchange(version);
    const controller = new AbortController();
    const first = x.call("a");
    const given = x[operation]("b", { signal: controller.signal });
    const reason = new Error("changed");
    controller.abort(reason);
    const outcome = "outcome" in given ? given.outcome : given;
    expect(await outcome).toEqual(failed({ kind: "canceled", cause: reason }));
    await x.answer("a");
    expect(await first).toEqual(replied("a"));
    expect(x.handled).toEqual(["a"]);
  });

  it("does not undo what the peer does once it was sent", async () => {
    const x = exchange(version);
    const controller = new AbortController();
    const operation = x.submit("a", { signal: controller.signal });
    await x.settle();
    expect(operation.state).toBe("awaiting-response");
    controller.abort("bored");
    expect(operation.state).toBe("outcome-unknown");
    expect(await operation.outcome).toEqual(unknown("canceled", { cause: "bored" }));
    await x.answer("a");
    expect(x.handled).toEqual(["a"]);
    expect(await operation.outcome).toEqual(unknown("canceled", { cause: "bored" }));
  });

  it("changes nothing once it has settled, and is listened to no more", async () => {
    const x = exchange(version);
    const controller = new AbortController();
    const { signal } = controller;
    const operations = ["a", "b"].map((data) => x.submit(data, { signal }));
    expect(getEventListeners(signal, "abort")).toHaveLength(2);
    await x.answer("a");
    await x.answer("b");
    expect(getEventListeners(signal, "abort")).toEqual([]);
    controller.abort();
    expect(operations.map(({ state }) => state)).toEqual(["completed", "completed"]);
    const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
    expect(outcomes).toEqual([replied("a"), replied("b")]);
  });
});

describe.each(editions)("after the cancellation of the CALL in flight, OCPP %s", (version) => {
  it("sends the next one when the late reply arrives", async () => {
    const x = exchange(version, "station", { deadlines: { responseMs: 100 } });
    const first = x.submit("a");
    const next = x.submit("b");
    await x.settle();
    first.cancel();
    await x.time.advance(99);
    expect([next.state, x.handled]).toEqual(["queued", ["a"]]);
    await x.answer("a");
    expect([next.state, x.handled]).toEqual(["awaiting-response", ["a", "b"]]);
    await x.answer("b");
    expect(await next.outcome).toEqual(replied("b"));
  });

  it("sends the next one when the response deadline elapses", async () => {
    const x = exchange(version, "station", { deadlines: { responseMs: 100 } });
    const first = x.submit("a");
    const next = x.submit("b");
    await x.settle();
    first.cancel("bored");
    await x.time.advance(99);
    expect([next.state, x.handled]).toEqual(["queued", ["a"]]);
    await x.time.advance(1);
    expect([next.state, x.handled]).toEqual(["awaiting-response", ["a", "b"]]);
    // The reply that comes after all does not disturb the one in flight.
    await x.answer("a");
    expect(next.state).toBe("awaiting-response");
    await x.answer("b");
    expect(await first.outcome).toEqual(unknown("canceled", { cause: "bored" }));
    expect(await next.outcome).toEqual(replied("b"));
  });
});

describe.each(editions)("the deadlines of an endpoint of OCPP %s", (version) => {
  it("bound the wait of its CALLs, unless a CALL has its own", async () => {
    const x = exchange(version, "station", { deadlines: { queueMs: 50, responseMs: null } });
    const first = x.submit("a", { deadlines: { queueMs: 10 } });
    const queued = [{}, { queueMs: 80 }, { queueMs: null }, { queueMs: undefined }].map(
      (deadlines, index) => x.submit(String(index), { deadlines }),
    );
    const states = () => queued.map(({ state }) => state);
    await x.time.advance(49);
    expect(states()).toEqual(["queued", "queued", "queued", "queued"]);
    await x.time.advance(1);
    expect(states()).toEqual(["failed", "queued", "queued", "failed"]);
    await x.time.advance(30);
    expect(states()).toEqual(["failed", "failed", "queued", "failed"]);
    await x.time.advance(1_000_000);
    expect([first.state, queued[2]!.state]).toEqual(["awaiting-response", "queued"]);
    expect(x.handled).toEqual(["a"]);
    await x.answer("a");
    await x.answer("2");
    const outcomes = await Promise.all(queued.map(({ outcome }) => outcome));
    const late = expired("queue");
    expect(outcomes).toEqual([late, late, replied("2"), late]);
  });

  it.each<[string, Deadlines | undefined, number]>([
    ["of the endpoint", undefined, 50],
    ["of the endpoint, with another of the CALL", { queueMs: 1 }, 50],
    ["of the CALL, longer", { responseMs: 80 }, 80],
    ["of the CALL, shorter", { responseMs: 20 }, 20],
  ])("bound the wait for a reply: that %s", async (_, deadlines, ms) => {
    const x = exchange(version, "station", { deadlines: { responseMs: 50 } });
    const operation = x.submit("a", { deadlines });
    await x.time.advance(ms - 1);
    expect(operation.state).toBe("awaiting-response");
    await x.time.advance(1);
    expect(await operation.outcome).toEqual(unknown("response-deadline"));
    expect(x.handled).toEqual(["a"]);
  });

  it.each<[string, Deadlines | undefined, number]>([
    ["of the endpoint", undefined, 50],
    ["of the CALL, longer", { totalMs: 80 }, 80],
    ["of the CALL, shorter", { totalMs: 20 }, 20],
  ])("bound the whole CALL: that %s", async (_, deadlines, ms) => {
    const x = exchange(version, "station", { deadlines: { totalMs: 50 } });
    const sent = x.submit("a", { deadlines });
    const queued = x.submit("b", { deadlines });
    await x.time.advance(ms - 1);
    expect([sent.state, queued.state]).toEqual(["awaiting-response", "queued"]);
    await x.time.advance(1);
    expect(await sent.outcome).toEqual(unknown("total-deadline"));
    expect(await queued.outcome).toEqual(expired("total"));
    await x.answer("a");
    expect(x.handled).toEqual(["a"]);
  });

  it.each<[string, Settings, CallOptions | undefined]>([
    ["endpoint", { deadlines: none }, undefined],
    [
      "CALL",
      { deadlines: { queueMs: 1, writeMs: 1, responseMs: 1, totalMs: 1 } },
      { deadlines: none },
    ],
  ])("are none when null, on an %s", async (_, settings, options) => {
    const x = exchange(version, "station", settings);
    const operations = ["a", "b"].map((data) => x.submit(data, options));
    await x.settle();
    expect(x.time.pending).toBe(0);
    await x.time.advance(1e9);
    expect(operations.map(({ state }) => state)).toEqual(["awaiting-response", "queued"]);
    await x.answer("a");
    await x.answer("b");
    expect(await operations[1]!.outcome).toEqual(replied("b"));
  });

  it("are its own: those of its peer do not apply to it", async () => {
    const x = exchange(
      version,
      "csms",
      { deadlines: { responseMs: 80 } },
      { deadlines: { responseMs: 20 }, limits: { maxMessages: 0, maxBytes: 1_000 } },
    );
    const operations = ["a", "b"].map((data) => x.submit(data));
    const other = x.ends.station.submit("DataTransfer", request("c"));
    await x.time.advance(20);
    // A CSMS without a handler answers: the CALL did not wait.
    expect(await other.outcome).toMatchObject({ error: { kind: "remote" } });
    expect(operations.map(({ state }) => state)).toEqual(["awaiting-response", "queued"]);
    await x.time.advance(60);
    expect(await operations[0]!.outcome).toEqual(unknown("response-deadline"));
    await x.answer("b");
    expect(await operations[1]!.outcome).toEqual(replied("b"));
  });

  it("are 60 s for the wait and 30 s for the reply by default", async () => {
    const x = exchange(version);
    const operations = ["a", "b", "c"].map((data) => x.submit(data));
    await x.time.advance(29_999);
    expect(operations.map(({ state }) => state)).toEqual(["awaiting-response", "queued", "queued"]);
    await x.time.advance(1);
    expect(await operations[0]!.outcome).toEqual(unknown("response-deadline"));
    // The second CALL was still waiting when the first one timed out.
    await x.settle();
    expect(operations.map(({ state }) => state).slice(1)).toEqual(["awaiting-response", "queued"]);
    expect(x.handled).toEqual(["a", "b"]);
    await x.time.advance(29_999);
    expect(operations[2]!.state).toBe("queued");
    await x.time.advance(1);
    expect(await operations[2]!.outcome).toEqual(expired("queue"));
    expect(await operations[1]!.outcome).toEqual(unknown("response-deadline"));
  });
});

// #166 (b): reproduced, the first reply settled the CALL and was answered with a
// CALLRESULTERROR. Not reproduced: a second CALLRESULTERROR.
describe("a CALL whose write deadline cannot be set", () => {
  it("is never written, and the replies in the same turn are not answered", async () => {
    const time = watched(createVirtualTime());
    const raws: string[] = [];
    const scheduleError = new Error("schedule");
    const scheduler = {
      schedule(delayMs: number, task: () => void) {
        if (delayMs === 7) throw scheduleError;
        return time.scheduler.schedule(delayMs, task);
      },
    };
    const write = async (raw: string) => void raws.push(raw);
    // Only the CALL has that deadline: a CALLRESULTERROR would be written.
    const { session, listener } = openPeer("2.1", "station", write, { scheduler, deadlines: none });
    const late: unknown[] = [];
    onEvent(session, "late-response", (event) => void late.push(event.reply));
    const operation = submit(session, "Heartbeat", {}, { deadlines: { writeMs: 7 } });
    const invalid = JSON.stringify([3, operation.messageId, {}]);
    listener.message(invalid);
    listener.message(invalid);
    await time.advance(0);
    expect(raws).toEqual([]);
    expect(late).toEqual(["unmatched", "unmatched"]);
    expect(await operation.outcome).toEqual(failed({ kind: "transport", cause: scheduleError }));
  });
});

describe("a write that never ends", () => {
  const stuck = (deadlines: Deadlines) => {
    const time = watched(createVirtualTime());
    const raws: string[] = [];
    const write = (raw: string) => {
      raws.push(raw);
      return new Promise<void>(() => {});
    };
    const { session, listener } = openPeer("2.1", "station", write, {
      scheduler: time.scheduler,
      deadlines,
    });
    return { session, listener, time, raws };
  };

  it.each<[string, Deadlines, CallOptions | undefined]>([
    ["of the endpoint", { writeMs: 20 }, undefined],
    ["of the CALL", { writeMs: 5 }, { deadlines: { writeMs: 20 } }],
  ])("ends its CALL at the write deadline %s", async (_, deadlines, options) => {
    const { session, time, raws } = stuck({ queueMs: 40, ...deadlines });
    const operation = submit(session, "Heartbeat", {}, options);
    const next = submit(session, "Heartbeat", {});
    await time.advance(19);
    expect(operation.state).toBe("writing");
    await time.advance(1);
    expect(await operation.outcome).toEqual(unknown("write-deadline"));
    // It keeps the connection: what follows ends at its own deadline.
    expect(next.state).toBe("queued");
    await time.advance(20);
    expect(await next.outcome).toEqual(expired("queue"));
    expect(raws).toHaveLength(1);
  });

  it("ends a SEND and a reply at the write deadline of the endpoint", async () => {
    const { session, listener, time, raws } = stuck({ writeMs: 20 });
    const failures: unknown[] = [];
    onEvent(session, "write-failure", (event) => void failures.push(reported(event)));
    const sent = send(session, "NotifyPeriodicEventStream", stream);
    listener.message(JSON.stringify([2, "a-1", "Nothing", {}]));
    await time.advance(19);
    expect(failures).toEqual([]);
    await time.advance(1);
    expect(await sent).toEqual(unknown("write-deadline"));
    expect(failures).toEqual([{ type: "write-failure", messageType: 4, messageId: "a-1" }]);
    expect(raws).toHaveLength(1);
  });

  it("has no deadline when it is null", async () => {
    const { session, time } = stuck({ writeMs: null, queueMs: null });
    const operation = submit(session, "Heartbeat", {});
    await time.advance(1e9);
    expect(operation.state).toBe("writing");
    operation.cancel("bored");
    expect(await operation.outcome).toEqual(unknown("canceled", { cause: "bored" }));
  });
});

describe.each(editions)("the limits of an endpoint of OCPP %s", (version) => {
  const bytes = (data: string) =>
    new TextEncoder().encode(
      JSON.stringify([2, "00000000-0000-0000-0000-000000000000", "DataTransfer", request(data)]),
    ).length;

  it.each<[string, Settings]>([
    ["messages", { limits: { maxMessages: 2 } }],
    ["bytes", { limits: { maxBytes: 2 * bytes("é") } }],
  ])("bound the CALLs that wait, by %s", async (_, settings) => {
    const x = exchange(version, "station", settings);
    const operations = ["é", "ë", "è", "ê"].map((data) => x.submit(data));
    expect(operations.map(({ state }) => state).slice(1)).toEqual(["queued", "queued", "failed"]);
    expect(await operations[3]!.outcome).toEqual(failed({ kind: "queue-full" }));
    for (const data of ["é", "ë", "è"]) await x.answer(data);
    expect(await operations[2]!.outcome).toEqual(replied("è"));
    expect(x.handled).toEqual(["é", "ë", "è"]);
  });

  it("refuse a CALL that is too large on its own", async () => {
    const x = exchange(version, "station", { limits: { maxBytes: bytes("é") } });
    expect(await x.call("éa")).toEqual(failed({ kind: "queue-full" }));
    const operation = x.submit("é");
    await x.answer("é");
    expect(await operation.outcome).toEqual(replied("é"));
  });

  it("refuse a response that is too large: the peer gets InternalError", async () => {
    const x = exchange(version, "station", {}, { limits: { maxBytes: 300 } });
    const operation = x.submit("a");
    await x.answer("a", response("x".repeat(300)));
    expect(await operation.outcome).toEqual(
      failed({ kind: "remote", code: "InternalError", description: "", details: {} }),
    );
    const { messageId } = operation;
    expect(x.ends.csms.faults()).toEqual([
      expect.objectContaining({
        type: "handler-error",
        reason: "response",
        messageId,
        action: "DataTransfer",
      }),
    ]);
    expect(x.ends.csms.sent()).toEqual([[4, messageId, "InternalError", "", {}]]);
  });
});

it("a SEND leaves while CALLs wait, and one is unanswered", async () => {
  const x = exchange("2.1");
  const { station, csms } = x.ends;
  const sender = station.session;
  const receiver = csms.session;
  if (sender.version !== "2.1" || receiver.version !== "2.1") throw new Error("Expected OCPP 2.1");
  if (sender.role !== "station" || receiver.role !== "csms") throw new Error("Expected each role");
  const received: unknown[] = [];
  onSend(receiver, "NotifyPeriodicEventStream", (stream) => void received.push(stream));
  const waiting = ["a", "b"].map((data) => x.submit(data));
  await x.settle();
  const sent = send(sender, "NotifyPeriodicEventStream", stream);
  await x.settle();
  expect(await sent).toMatchObject({ ok: true, value: { taken: true } });
  expect(received).toEqual([stream]);
  expect(x.sent()).toEqual([
    [2, "DataTransfer"],
    [6, "NotifyPeriodicEventStream"],
  ]);
  expect(waiting.map(({ state }) => state)).toEqual(["awaiting-response", "queued"]);
  await x.answer("a");
  await x.answer("b");
  expect(await waiting[1]!.outcome).toEqual(replied("b"));
});

describe("an invalid option of a CALL", () => {
  const notASignal = new AbortController() as unknown as AbortSignal;
  const { signal } = new AbortController();

  it.each<[string, unknown, typeof TypeError | typeof RangeError]>([
    ["null options", null, TypeError],
    ["options that are a list", [], TypeError],
    ["options that are a number", 30_000, TypeError],
    ["a signal that is not one", { signal: notASignal }, TypeError],
    ["a null signal", { signal: null }, TypeError],
    ["an incomplete signal", { signal: { aborted: false } }, TypeError],
    ["null deadlines", { signal, deadlines: null }, TypeError],
    ["deadlines that are a number", { signal, deadlines: 30_000 }, TypeError],
    ["deadlines that are a list", { signal, deadlines: [1] }, TypeError],
    ["a negative deadline", { signal, deadlines: { totalMs: -1 } }, RangeError],
    ["a deadline that is not a number", { signal, deadlines: { queueMs: "1" } }, RangeError],
    ["a NaN deadline", { signal, deadlines: { responseMs: Number.NaN } }, RangeError],
  ])("throws at once and leaves nothing: %s", async (_, options, error) => {
    const x = exchange("1.6", "station", { limits: { maxMessages: 0 } });
    const given = options as CallOptions;
    expect(() => x.submit("a", given)).toThrow(error);
    expect(() => x.call("a", given)).toThrow(error);
    // Also on a CALL that would be refused, whatever the reason.
    expect(() => x.ends.station.submit("Nothing", {}, given)).toThrow(error);
    expect(() => x.ends.station.submit("Heartbeat", { at: 1 }, given)).toThrow(error);
    await x.settle();
    expect([x.sent(), x.time.pending]).toEqual([[], 0]);
    expect(getEventListeners(signal, "abort")).toEqual([]);
    // The first id of the generator, as if nothing had been asked.
    const operation = x.submit("a");
    expect(operation.messageId).toBe(exchange("1.6").submit("a", gone()).messageId);
    await x.answer("a");
    expect(await operation.outcome).toEqual(replied("a"));
  });

  const gone = (): CallOptions => ({ signal: AbortSignal.abort() });

  it("is read once", async () => {
    const x = exchange("1.6");
    const reads: string[] = [];
    const once = <T extends object>(name: string, values: T): T =>
      new Proxy(values, {
        get(target, key, receiver): unknown {
          reads.push(`${name}.${String(key)}`);
          return Reflect.get(target, key, receiver);
        },
      });
    const operation = x.submit(
      "a",
      once("options", {
        deadlines: once("deadlines", { ...none, responseMs: 10 }),
      }),
    );
    expect(reads.toSorted()).toEqual([
      "deadlines.queueMs",
      "deadlines.responseMs",
      "deadlines.totalMs",
      "deadlines.writeMs",
      "options.deadlines",
      "options.signal",
    ]);
    await x.time.advance(10);
    expect(await operation.outcome).toEqual(unknown("response-deadline"));
  });
});
