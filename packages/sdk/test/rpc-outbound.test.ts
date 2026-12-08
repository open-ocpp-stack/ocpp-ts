import { getEventListeners } from "node:events";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { createHistory } from "../src/rpc/history.js";
import { createOutbound } from "../src/rpc/outbound.js";
import { NotTransmittedError } from "../src/rpc/index.js";
import type {
  CallOptions,
  OutboundText,
  IdPurpose,
  OutboundExchange,
  OutboundOptions,
} from "../src/rpc/outbound.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";

type Options = Partial<Omit<OutboundOptions<string>, "scheduler">>;

const scheduleError = new Error("schedule");

const harnesses: ReturnType<typeof createHarness>[] = [];

/**
 * Writes wait for the test, unless it gives its own `write`. The scheduler
 * throws on the delays in `refused`, runs `faults.schedule` once, before it sets
 * the next timer, and cancels as `faults.cancel` says.
 */
function createHarness(options: Options = {}) {
  const time = createVirtualTime();
  const refused = new Set<number>();
  const faults: { cancel?: () => void; schedule?: () => void } = {};
  const writes: { raw: string; resolve: () => void; reject: (cause: unknown) => void }[] = [];
  const outbound = createOutbound<string, string, string>({
    write: (raw) =>
      new Promise((resolve, reject) => {
        writes.push({ raw, resolve, reject });
      }),
    ids: createSeededIds(1),
    history: createHistory<IdPurpose>(),
    ...options,
    scheduler: {
      schedule(delayMs, task) {
        if (refused.has(delayMs)) throw scheduleError;
        const { schedule } = faults;
        delete faults.schedule;
        schedule?.();
        const cancel = time.scheduler.schedule(delayMs, task);
        return () => (faults.cancel ?? cancel)();
      },
    },
  });
  return {
    time,
    refused,
    faults,
    outbound,
    raws: () => writes.map(({ raw }) => raw),
    submit: (messageId: string, call: CallOptions & Pick<OutboundText, "written"> = {}) =>
      outbound.submit({ messageId, raw: messageId, context: `action-${messageId}`, ...call }),
    post: (raw: string, message: Partial<OutboundText> = {}) => outbound.post({ raw, ...message }),
    reply: (messageId: string, value = "value") =>
      outbound.receive(messageId, () => ({ ok: true, value })),
    async handOver(index: number) {
      writes[index]!.resolve();
      await time.advance(0);
    },
    async refuse(index: number, cause: unknown) {
      writes[index]!.reject(cause);
      await time.advance(0);
    },
  };
}

function harness(options?: Options) {
  const created = createHarness(options);
  harnesses.push(created);
  return created;
}

/** A call in flight, which holds the slot. */
async function inFlight(call: CallOptions = {}, options?: Options) {
  const h = harness(options);
  const operation = h.submit("a", call);
  await h.handOver(0);
  expect(operation.state).toBe("awaiting-response");
  return { ...h, operation };
}

const never = new Promise<never>(() => {});
const noDeadlines = { queueMs: null, writeMs: null, responseMs: null };

const ok = (value: unknown) => ({ ok: true, value });
const failed = (error: unknown) => ({ ok: false, error });
const unknown = (reason: string, rest = {}) => failed({ kind: "outcome-unknown", reason, ...rest });

// Every test leaves no timer behind, without a disconnection to clear them.
afterEach(() => {
  const left = harnesses.splice(0).map(({ time }) => time.pending);
  expect(left.filter((pending) => pending !== 0)).toEqual([]);
});

describe("a call", () => {
  it("is written, awaits its response and completes", async () => {
    const h = harness();
    const operation = h.submit("a");
    expect(operation.messageId).toBe("a");
    expect(operation.state).toBe("writing");
    await h.handOver(0);
    expect(operation.state).toBe("awaiting-response");
    expect(h.reply("a", "done")).toEqual({ kind: "settled" });
    expect(operation.state).toBe("completed");
    expect(await operation.outcome).toEqual(ok("done"));
  });

  it("fails with the failure its reply is read as", async () => {
    const h = await inFlight();
    const contexts: string[] = [];
    const match = h.outbound.receive("a", (context) => {
      contexts.push(context);
      return { ok: false, error: "remote" };
    });
    expect(match).toEqual({ kind: "settled" });
    expect(contexts).toEqual(["action-a"]);
    expect(h.operation.state).toBe("failed");
    expect(await h.operation.outcome).toEqual(failed("remote"));
  });

  it("stays in flight when the reading of its reply throws", async () => {
    const h = await inFlight();
    expect(() =>
      h.outbound.receive("a", () => {
        throw new TypeError("bug");
      }),
    ).toThrow("bug");
    expect(h.operation.state).toBe("awaiting-response");
    expect(h.reply("a")).toEqual({ kind: "settled" });
  });

  it("completes on a reply that arrives before its write resolves", async () => {
    const h = harness();
    const first = h.submit("a");
    const second = h.submit("b");
    expect(h.reply("a")).toEqual({ kind: "settled" });
    expect(await first.outcome).toEqual(ok("value"));
    // The slot is free, but the write is not over.
    expect(second.state).toBe("queued");
    await h.handOver(0);
    expect(first.state).toBe("completed");
    expect(h.raws()).toEqual(["a", "b"]);
    h.reply("b");
  });

  it("completes on a reply given while the transport takes the text", async () => {
    const h = harness({
      write: async (raw) => {
        h.reply(raw);
      },
    });
    const operation = h.submit("a");
    expect(operation.state).toBe("completed");
    expect(h.submit("b").state).toBe("queued");
    expect(await operation.outcome).toEqual(ok("value"));
    await h.time.advance(0);
  });

  it("keeps its completion when its write is rejected afterwards", async () => {
    const h = harness();
    const operation = h.submit("a");
    h.reply("a");
    const next = h.submit("b");
    await h.refuse(0, "late");
    expect(await operation.outcome).toEqual(ok("value"));
    // The rejection neither frees nor fails the next call.
    expect(next.state).toBe("writing");
    h.reply("b");
  });

  it("does not know the outcome of a rejected write, and keeps the slot until it times out", async () => {
    const h = harness();
    const first = h.submit("a");
    const second = h.submit("b");
    await h.refuse(0, "gone");
    expect(first.state).toBe("outcome-unknown");
    expect(await first.outcome).toEqual(unknown("transport", { cause: "gone" }));
    // The peer may have the CALL: the next one waits for its reply or its deadline.
    await h.time.advance(29_999);
    expect(second.state).toBe("queued");
    await h.time.advance(1);
    expect(second.state).toBe("writing");
    expect(h.raws()).toEqual(["a", "b"]);
    h.reply("b");
  });

  it("takes a late reply to a rejected write without settling the next call", async () => {
    const h = harness();
    h.submit("a");
    const second = h.submit("b");
    await h.refuse(0, "gone");
    expect(h.reply("a").kind).toBe("late");
    expect(second.state).toBe("writing");
    h.reply("b");
  });

  it("fails a write that the transport proves not transmitted, and frees the slot", async () => {
    const h = harness();
    const first = h.submit("a");
    const second = h.submit("b");
    const cause = new NotTransmittedError("refused", { cause: "gone" });
    await h.refuse(0, cause);
    expect(first.state).toBe("failed");
    expect(await first.outcome).toEqual(failed({ kind: "transport", cause }));
    expect(second.state).toBe("writing");
    h.reply("b");
  });

  it.each([
    ["does not know the outcome", new Error("thrown"), "outcome-unknown"],
    ["fails", new NotTransmittedError("thrown"), "failed"],
  ])("%s when the transport throws instead of rejecting", async (_, error, state) => {
    const h = harness({
      write: () => {
        throw error;
      },
    });
    const operation = h.submit("a");
    await h.time.advance(0);
    expect(operation.state).toBe(state);
    expect(await operation.outcome).toEqual(
      state === "failed"
        ? failed({ kind: "transport", cause: error })
        : unknown("transport", { cause: error }),
    );
    h.outbound.close();
  });
});

describe("the call queue", () => {
  it("keeps one call in flight and the order of the calls", async () => {
    const h = harness();
    const operations = ["a", "b", "c"].map((id) => h.submit(id));
    for (const [index, operation] of operations.entries()) {
      expect(h.raws()).toHaveLength(index + 1);
      await h.handOver(index);
      expect(operations.slice(index + 1).every(({ state }) => state === "queued")).toBe(true);
      h.reply(operation.messageId);
      expect(await operation.outcome).toEqual(ok("value"));
    }
    expect(h.raws()).toEqual(["a", "b", "c"]);
  });

  it("takes as many messages as its bound, and no more", async () => {
    const h = await inFlight({}, { limits: { maxMessages: 2, maxBytes: 100 } });
    expect([h.submit("b").state, h.submit("c").state]).toEqual(["queued", "queued"]);
    const refused = h.submit("d");
    expect(refused.state).toBe("failed");
    expect(await refused.outcome).toEqual(failed({ kind: "queue-full" }));
    // A call that leaves the queue makes room.
    h.reply("a");
    expect(h.submit("e").state).toBe("queued");
    h.outbound.close();
  });

  it("takes as many UTF-8 bytes as its bound, and no more", async () => {
    const h = await inFlight({}, { limits: { maxMessages: 10, maxBytes: 6 } });
    expect(h.submit("é€").state).toBe("queued");
    const refused = h.submit("éé");
    expect(await refused.outcome).toEqual(failed({ kind: "queue-full" }));
    const last = h.submit("b");
    expect(last.state).toBe("queued");
    // A canceled call gives its bytes back, once.
    last.cancel();
    last.cancel();
    expect(h.submit("cc").state).toBe("failed");
    expect(h.submit("d").state).toBe("queued");
    h.outbound.close();
  });

  it("bounds 64 messages and 1 MiB by default", async () => {
    const h = await inFlight();
    const states = Array.from({ length: 65 }, (_, index) => h.submit(`m${index}`).state);
    expect(states.filter((state) => state === "queued")).toHaveLength(64);
    expect(states[64]).toBe("failed");
    h.outbound.close();

    const bytes = await inFlight();
    const submitRaw = (messageId: string, length: number) =>
      bytes.outbound.submit({ messageId, raw: "x".repeat(length), context: "" });
    expect(submitRaw("b", 2 ** 20).state).toBe("queued");
    expect(submitRaw("c", 1).state).toBe("failed");
    bytes.outbound.close();
  });

  it("does not count a call that starts at once", async () => {
    const h = harness({ limits: { maxMessages: 0, maxBytes: 1 } });
    expect(h.submit("a").state).toBe("writing");
    expect(h.submit("b").state).toBe("failed");
    h.reply("a");
    // The write is not over: the call would wait.
    expect(h.submit("c").state).toBe("failed");
    await h.handOver(0);
  });
});

describe("the write serializer", () => {
  it("writes one text at a time, in order", async () => {
    const h = harness();
    const operations = ["1", "2", "3"].map((raw) => h.post(raw));
    expect(operations.map(({ state }) => state)).toEqual(["writing", "queued", "queued"]);
    await h.handOver(0);
    expect(operations[0]!.state).toBe("completed");
    expect(await operations[0]!.outcome).toEqual(ok(undefined));
    expect(h.raws()).toEqual(["1", "2"]);
    await h.handOver(1);
    await h.handOver(2);
    expect(h.raws()).toEqual(["1", "2", "3"]);
  });

  it("writes a reply or a SEND while a call is in flight, ahead of the queued calls", async () => {
    const h = await inFlight();
    h.submit("b");
    h.post("reply");
    expect(h.raws()).toEqual(["a", "reply"]);
    h.post("send", { messageId: "s" });
    h.reply("a");
    await h.handOver(1);
    expect(h.raws()).toEqual(["a", "reply", "send"]);
    await h.handOver(2);
    expect(h.raws()).toEqual(["a", "reply", "send", "b"]);
    h.reply("b");
  });

  it.each([undefined, "s"])(
    "does not make a direct message wait for the call in flight (id %s)",
    async (messageId) => {
      const h = await inFlight({}, { limits: { maxMessages: 0, maxBytes: 5 } });
      const direct = h.post("12345", { messageId });
      expect(direct.state).toBe("writing");
      await h.handOver(1);
      expect(direct.state).toBe("completed");
      h.reply("a");
    },
  );

  it.each([
    ["does not know the outcome of", "gone", "outcome-unknown"],
    ["fails", new NotTransmittedError("gone"), "failed"],
  ])("%s a rejected direct message, and goes on", async (_, cause, state) => {
    const h = harness();
    const first = h.post("1");
    const second = h.post("2");
    await h.refuse(0, cause);
    expect(first.state).toBe(state);
    expect(await first.outcome).toEqual(
      state === "failed" ? failed({ kind: "transport", cause }) : unknown("transport", { cause }),
    );
    await h.handOver(1);
    expect(second.state).toBe("completed");
  });

  it("keeps the slot of the call in flight when a direct message is rejected", async () => {
    const h = await inFlight();
    const next = h.submit("b");
    h.post("reply");
    await h.refuse(1, "gone");
    expect(next.state).toBe("queued");
    expect(h.operation.state).toBe("awaiting-response");
    h.reply("a");
    h.reply("b");
  });

  it("gives up a direct message not written in time, without writing it", async () => {
    const h = harness();
    const first = h.post("1");
    const second = h.post("2", { writeMs: 5 });
    await h.time.advance(5);
    expect(second.state).toBe("failed");
    expect(await second.outcome).toEqual(failed({ kind: "deadline", deadline: "write" }));
    await h.time.advance(9_995);
    expect(first.state).toBe("outcome-unknown");
    expect(await first.outcome).toEqual(unknown("write-deadline"));
    await h.handOver(0);
    expect(first.state).toBe("outcome-unknown");
    expect(h.raws()).toEqual(["1"]);
  });

  it("gives a direct message no deadline when it asks for none", async () => {
    const h = harness();
    const operation = h.post("1", { writeMs: null });
    await h.time.advance(1e9);
    expect(operation.state).toBe("writing");
    await h.handOver(0);
  });

  it("gives a direct message the write deadline of the connection by default", async () => {
    const h = harness({ deadlines: { writeMs: 20 } });
    const operation = h.post("1");
    await h.time.advance(19);
    expect(operation.state).toBe("writing");
    await h.time.advance(1);
    expect(await operation.outcome).toEqual(unknown("write-deadline"));
  });

  it("cancels a direct message that waits, not one being written", async () => {
    const h = harness();
    const controller = new AbortController();
    const first = h.post("1");
    const second = h.post("2", { signal: controller.signal });
    controller.abort("stop");
    first.cancel("stop");
    expect(await second.outcome).toEqual(failed({ kind: "canceled", cause: "stop" }));
    expect(await first.outcome).toEqual(unknown("canceled", { cause: "stop" }));
    await h.handOver(0);
    expect(h.raws()).toEqual(["1"]);
  });
});

type Harness = ReturnType<typeof harness>;

const senders = {
  call: (h: Harness, raw: string) => h.submit(raw),
  SEND: (h: Harness, raw: string) => h.post(raw, { messageId: raw }),
  reply: (h: Harness, raw: string) => h.post(raw),
};

type Kind = keyof typeof senders;
const kinds = Object.keys(senders) as Kind[];

async function expectRefused({ state, outcome }: ReturnType<(typeof senders)[Kind]>) {
  // First, since the outcome of a message taken would not settle.
  expect(state).toBe("failed");
  expect(await outcome).toEqual(failed({ kind: "queue-full" }));
}

/** A transport that takes "0" and nothing else until the test hands it over. */
function blocked(limits: Options["limits"]) {
  const h = harness({ limits });
  expect(h.post("0", { writeMs: null }).state).toBe("writing");
  return h;
}

describe.each(kinds)("the backlog of a %s", (kind) => {
  const send = senders[kind];

  it("takes as many messages as its bound, and no more", async () => {
    const h = blocked({ maxMessages: 2 });
    expect([send(h, "a").state, send(h, "b").state]).toEqual(["queued", "queued"]);
    const refused = send(h, "c");
    await expectRefused(refused);
    h.outbound.close();
    await h.handOver(0);
    expect(h.raws()).toEqual(["0"]);
  });

  it("takes as many UTF-8 bytes as its bound, and no more", async () => {
    const h = blocked({ maxBytes: 6 });
    expect(send(h, "é€").state).toBe("queued");
    await expectRefused(send(h, "é"));
    expect(send(h, "a").state).toBe("queued");
    await expectRefused(send(h, "b"));
    h.outbound.close();
  });

  it("refuses a text larger than its bound, whether or not it would wait", async () => {
    const h = harness({ limits: { maxBytes: 3 } });
    await expectRefused(send(h, "€1"));
    expect(h.raws()).toEqual([]);
    expect(send(h, "€").state).toBe("writing");
    await expectRefused(send(h, "€2"));
    expect(send(h, "é3").state).toBe("queued");
    h.outbound.close();
  });

  it.each(["write", "cancel", "deadline"])("has room again after a %s", async (end) => {
    for (const limits of [{ maxMessages: 1 }, { maxBytes: 1 }]) {
      const h = blocked(limits);
      const waiting = send(h, "a");
      expect(send(h, "b").state).toBe("failed");
      if (end === "write") await h.handOver(0);
      else if (end === "cancel") waiting.cancel();
      else await h.time.advance(60_000);
      expect(waiting.state).toBe({ write: "writing", cancel: "canceled", deadline: "failed" }[end]);
      // What ended does not give its place back twice.
      waiting.cancel();
      expect([send(h, "c").state, send(h, "d").state]).toEqual(["queued", "failed"]);
      h.outbound.close();
    }
  });

  it("refuses nothing of another kind when it is full", () => {
    for (const limits of [{ maxMessages: 1 }, { maxBytes: 1 }]) {
      const h = blocked(limits);
      expect([send(h, "a").state, send(h, "b").state]).toEqual(["queued", "failed"]);
      const others = kinds.filter((other) => other !== kind);
      const states = others.map((other, index) => senders[other](h, `${index}`).state);
      expect(states).toEqual(["queued", "queued"]);
      h.outbound.close();
    }
  });
});

describe("a message refused for want of room", () => {
  it.each(["too large", "waiting"])("leaves nothing behind (a SEND %s)", async (why) => {
    const h = blocked({ maxMessages: 0, maxBytes: 5 });
    if (why === "too large") await h.handOver(0);
    const { signal } = new AbortController();
    const pending = h.time.pending;
    const refused = h.post(why === "waiting" ? "s" : "123456", { messageId: "s", signal });
    await expectRefused(refused);
    expect(h.time.pending).toBe(pending);
    expect(getEventListeners(signal, "abort")).toEqual([]);
    expect(h.outbound.isUsed("s")).toBe(false);
    if (why === "waiting") await h.handOver(0);
    expect(h.post("again", { messageId: "s" }).state).toBe("writing");
    expect(h.raws()).toEqual(["0", "again"]);
    h.outbound.close();
  });

  it("bounds the replies to a peer that floods a blocked transport", () => {
    const h = harness({ write: () => never });
    const states = Array.from({ length: 1_000 }, (_, index) => h.post(`${index}`).state);
    expect(states[0]).toBe("writing");
    expect(states.slice(1, 65).every((state) => state === "queued")).toBe(true);
    expect(states.slice(65).every((state) => state === "failed")).toBe(true);
    // One deadline for the write in progress, one per waiting reply.
    expect(h.time.pending).toBe(65);
    h.outbound.close();
  });
});

describe("deadlines", () => {
  it("fails a call that waited too long, without writing it", async () => {
    const h = await inFlight({ deadlines: { responseMs: null } });
    const waiting = h.submit("b");
    await h.time.advance(59_999);
    expect(waiting.state).toBe("queued");
    await h.time.advance(1);
    expect(waiting.state).toBe("failed");
    expect(await waiting.outcome).toEqual(failed({ kind: "deadline", deadline: "queue" }));
    h.reply("a");
    expect(h.raws()).toEqual(["a"]);
  });

  it("does not know the outcome of a write that takes too long", async () => {
    const h = harness();
    const operation = h.submit("a");
    await h.time.advance(9_999);
    expect(operation.state).toBe("writing");
    await h.time.advance(1);
    expect(operation.state).toBe("outcome-unknown");
    expect(await operation.outcome).toEqual(unknown("write-deadline"));
  });

  it("fails the calls and the replies behind a write that never resolves", async () => {
    const h = harness({ write: () => never });
    h.submit("a");
    const call = h.submit("b");
    const reply = h.post("reply");
    await h.time.advance(60_000);
    expect(await call.outcome).toEqual(failed({ kind: "deadline", deadline: "queue" }));
    expect(await reply.outcome).toEqual(failed({ kind: "deadline", deadline: "write" }));
  });

  it("counts the response deadline from the end of the write", async () => {
    const h = harness();
    const first = h.submit("a");
    const second = h.submit("b", { deadlines: { queueMs: null } });
    await h.time.advance(9_000);
    await h.handOver(0);
    await h.time.advance(29_999);
    expect(first.state).toBe("awaiting-response");
    expect(second.state).toBe("queued");
    await h.time.advance(1);
    expect(first.state).toBe("outcome-unknown");
    expect(await first.outcome).toEqual(unknown("response-deadline"));
    // Timed out: the slot is free, and the call is not sent again.
    expect(second.state).toBe("writing");
    expect(h.raws()).toEqual(["a", "b"]);
    h.reply("b");
  });

  it("bounds the whole call with a total deadline, in every state", async () => {
    const deadlines = { ...noDeadlines, totalMs: 10 };
    const h = harness();
    const writing = h.submit("a", { deadlines });
    const queued = h.submit("b", { deadlines });
    await h.time.advance(10);
    expect(await writing.outcome).toEqual(unknown("total-deadline"));
    expect(await queued.outcome).toEqual(failed({ kind: "deadline", deadline: "total" }));
    const awaiting = await inFlight({ deadlines });
    await awaiting.time.advance(10);
    expect(await awaiting.operation.outcome).toEqual(unknown("total-deadline"));
  });

  it("takes the deadlines of the call, then the given ones, then the defaults", async () => {
    const h = harness({ deadlines: { writeMs: 20, responseMs: 5 } });
    const own = h.submit("a", { deadlines: { writeMs: 10, responseMs: undefined } });
    await h.time.advance(10);
    expect(await own.outcome).toEqual(unknown("write-deadline"));
    await h.handOver(0);
    const next = h.submit("b", { deadlines: { queueMs: null } });
    await h.time.advance(5);
    expect(next.state).toBe("writing");
    await h.time.advance(20);
    expect(await next.outcome).toEqual(unknown("write-deadline"));
  });

  it.each([null, Infinity])("waits without a timer for a deadline of %s", async (ms) => {
    const h = harness();
    const operation = h.submit("a", {
      deadlines: { queueMs: ms, writeMs: ms, responseMs: ms, totalMs: ms },
    });
    expect(h.time.pending).toBe(0);
    await h.handOver(0);
    expect(h.time.pending).toBe(0);
    h.reply("a");
    expect(operation.state).toBe("completed");
  });

  it.each([Number.NaN, -1, 7n, "7", true])("refuses a deadline of %s", (given) => {
    const ms = given as number;
    const h = harness();
    expect(() => h.submit("a", { deadlines: { responseMs: ms } })).toThrow(RangeError);
    expect(() => h.post("a", { writeMs: ms })).toThrow(RangeError);
    expect(() => createHarness({ deadlines: { queueMs: ms } })).toThrow(RangeError);
    expect(h.raws()).toEqual([]);
    expect(h.outbound.isUsed("a")).toBe(false);
  });

  it.each([Number.NaN, -1, 1.5])("refuses a queue bound of %s", (bound) => {
    expect(() => createHarness({ limits: { maxMessages: bound } })).toThrow(RangeError);
    expect(() => createHarness({ limits: { maxBytes: bound } })).toThrow(RangeError);
  });
});

describe("cancellation", () => {
  it("cancels a queued call, which is never written", async () => {
    const h = await inFlight();
    const operation = h.submit("b");
    operation.cancel("changed");
    expect(operation.state).toBe("canceled");
    expect(await operation.outcome).toEqual(failed({ kind: "canceled", cause: "changed" }));
    h.reply("a");
    expect(h.raws()).toEqual(["a"]);
  });

  it.each([
    ["keeps", "gone", "queued"],
    ["frees", new NotTransmittedError("gone"), "writing"],
  ])(
    "does not claim that the peer dropped a call being written, and %s the slot on a refusal",
    async (_, cause, next) => {
      const h = harness();
      const operation = h.submit("a");
      operation.cancel("changed");
      expect(operation.state).toBe("outcome-unknown");
      expect(await operation.outcome).toEqual(unknown("canceled", { cause: "changed" }));
      await h.refuse(0, cause);
      expect(operation.state).toBe("outcome-unknown");
      // Only a proof says that the peer owes no answer.
      expect(h.submit("b").state).toBe(next);
      h.outbound.close();
    },
  );

  it.each(["reply", "response deadline"])("keeps the slot until the %s", async (end) => {
    const h = await inFlight();
    h.operation.cancel();
    expect(await h.operation.outcome).toEqual(unknown("canceled", { cause: undefined }));
    const next = h.submit("b", { deadlines: { queueMs: null } });
    await h.time.advance(29_999);
    expect(next.state).toBe("queued");
    if (end === "reply") expect(h.reply("a")).toEqual({ kind: "late", context: "action-a" });
    else await h.time.advance(1);
    expect(next.state).toBe("writing");
    h.reply("b");
  });

  it("keeps the slot of a call canceled while written, from the end of the write", async () => {
    const h = harness();
    const operation = h.submit("a");
    operation.cancel();
    const next = h.submit("b", { deadlines: { queueMs: null } });
    await h.handOver(0);
    expect(operation.state).toBe("outcome-unknown");
    await h.time.advance(29_999);
    expect(next.state).toBe("queued");
    await h.time.advance(1);
    expect(next.state).toBe("writing");
    h.reply("b");
  });

  it("does nothing once the call has ended", async () => {
    const h = await inFlight();
    h.reply("a");
    h.operation.cancel();
    expect(h.operation.state).toBe("completed");
    expect(await h.operation.outcome).toEqual(ok("value"));
  });

  it("follows a signal, with its reason", async () => {
    const queued = new AbortController();
    const awaiting = new AbortController();
    const h = await inFlight({ signal: awaiting.signal });
    const operation = h.submit("b", { signal: queued.signal });
    queued.abort("queued");
    awaiting.abort("awaiting");
    expect(await operation.outcome).toEqual(failed({ kind: "canceled", cause: "queued" }));
    expect(await h.operation.outcome).toEqual(unknown("canceled", { cause: "awaiting" }));
    h.reply("a");
  });

  it("does not start a message whose signal is aborted", async () => {
    const h = harness();
    const signal = AbortSignal.abort("before");
    const operations = [h.submit("a", { signal }), h.post("b", { signal })];
    for (const operation of operations) {
      expect(operation.state).toBe("canceled");
      expect(await operation.outcome).toEqual(failed({ kind: "canceled", cause: "before" }));
    }
    expect(h.raws()).toEqual([]);
  });

  it("stops listening to the signal of a message that ended", async () => {
    const { signal } = new AbortController();
    const h = harness({ limits: { maxMessages: 1 } });
    const listeners = () => getEventListeners(signal, "abort").length;
    h.submit("a", { signal });
    h.submit("b", { signal });
    h.submit("refused", { signal });
    h.post("c", { signal });
    expect(listeners()).toBe(3);
    h.reply("a");
    expect(listeners()).toBe(2);
    h.outbound.close();
    expect(listeners()).toBe(0);
  });
});

describe("calls made from inside a write", () => {
  /** Runs `during` inside the write of "a", once its operation is known. */
  async function duringWrite(
    during: (h: Harness, operation: ReturnType<Harness["submit"]>) => void,
    call: CallOptions = {},
  ) {
    const raws: string[] = [];
    const h = harness({
      write: async (raw) => {
        raws.push(raw);
        if (raw !== "a") return;
        during(h, operation);
        expect(raws).toEqual(["0", "a"]);
      },
    });
    h.post("0");
    const operation = h.submit("a", call);
    await h.time.advance(0);
    expect(raws.slice(0, 2)).toEqual(["0", "a"]);
    return { ...h, operation, raws };
  }

  it.each(["signal", "cancel"])("cancel the call (%s), which keeps the slot", async (how) => {
    const controller = new AbortController();
    const h = await duringWrite(
      (_, operation) => {
        if (how === "signal") controller.abort("inside");
        else operation.cancel("inside");
        expect(operation.state).toBe("outcome-unknown");
      },
      { signal: controller.signal },
    );
    expect(await h.operation.outcome).toEqual(unknown("canceled", { cause: "inside" }));
    expect(h.submit("b").state).toBe("queued");
    expect(h.reply("a").kind).toBe("late");
    await h.time.advance(0);
    h.reply("b");
    expect(h.raws).toEqual(["0", "a", "b"]);
  });

  it("follow the signal of a call written before `submit` returns", async () => {
    const controller = new AbortController();
    const h = harness({ write: async () => controller.abort("inside") });
    const operation = h.submit("a", { signal: controller.signal });
    expect(operation.state).toBe("outcome-unknown");
    expect(await operation.outcome).toEqual(unknown("canceled", { cause: "inside" }));
    h.reply("a");
  });

  it("leave no abort listener after a reply", async () => {
    const { signal } = new AbortController();
    const h = harness({
      write: async (raw) => {
        expect(getEventListeners(signal, "abort")).toHaveLength(1);
        h.reply(raw);
      },
    });
    expect(h.submit("a", { signal }).state).toBe("completed");
    expect(getEventListeners(signal, "abort")).toEqual([]);
    await h.time.advance(0);
  });

  it("queue what they send, and write it afterwards", async () => {
    const h = await duringWrite((inside) => {
      expect(inside.submit("b").state).toBe("queued");
      expect(inside.post("send", { messageId: "s" }).state).toBe("queued");
      expect(() => inside.submit("a")).toThrow("already used");
    });
    expect(h.raws).toEqual(["0", "a", "send"]);
    h.reply("a");
    h.reply("b");
    expect(h.raws).toEqual(["0", "a", "send", "b"]);
    await h.time.advance(0);
  });
});

describe("an operation ended from inside its own write", () => {
  const ends = kinds.flatMap((kind) => (["cancel", "close"] as const).map((how) => [kind, how]));

  it.each(ends)("ends once, as a %s whose write asks for a %s", async (kind, how) => {
    const controller = new AbortController();
    const told: string[] = [];
    const h = harness({
      write: async () => {
        if (how === "cancel") controller.abort("inside");
        else h.outbound.close("inside");
      },
    });
    const options = { signal: controller.signal, written: () => void told.push("written") };
    const operation =
      kind === "call"
        ? h.submit("x", options)
        : h.post("x", { ...options, ...(kind === "SEND" && { messageId: "x" }) });
    expect(operation.state).toBe("outcome-unknown");
    await h.time.advance(0);
    // The end of the write neither completes it nor tells it twice.
    expect(operation.state).toBe("outcome-unknown");
    expect(told).toEqual(["written"]);
    const reason = how === "cancel" ? "canceled" : "closed";
    expect(await operation.outcome).toEqual(unknown(reason, { cause: "inside" }));
    h.outbound.close();
  });

  it.each([
    ["rejects", new Error("gone")],
    ["proves it not transmitted", new NotTransmittedError("gone")],
  ])("keeps the reply given inside a write that then %s", async (_, cause) => {
    const h = harness({
      write: async (raw) => {
        if (raw !== "a") return never;
        h.reply(raw);
        throw cause;
      },
    });
    const operation = h.submit("a");
    const next = h.submit("b");
    expect(operation.state).toBe("completed");
    await h.time.advance(0);
    // The failed write settles nothing more: the call was answered, its slot is free.
    expect(operation.state).toBe("completed");
    expect(await operation.outcome).toEqual(ok("value"));
    expect(h.reply("a").kind).toBe("duplicate");
    expect(next.state).toBe("writing");
    h.outbound.close();
  });
});

describe("a scheduler or a signal that throws", () => {
  const notASignal = new AbortController() as unknown as AbortSignal;

  it.each<[string, CallOptions]>([
    ["the signal", { signal: notASignal, deadlines: { totalMs: 5 } }],
    ["the first timer", { deadlines: { queueMs: 1, totalMs: 5 } }],
    ["the second timer", { deadlines: { queueMs: 5, totalMs: 1 } }],
  ])("leaves nothing of a refused call (%s)", async (_, call) => {
    const { signal } = new AbortController();
    const h = await inFlight({}, { limits: { maxMessages: 1, maxBytes: 1 } });
    const pending = h.time.pending;
    h.refused.add(1);
    expect(() => h.submit("b", { signal, ...call })).toThrow();
    expect(h.time.pending).toBe(pending);
    expect(getEventListeners(signal, "abort")).toEqual([]);
    expect(h.outbound.isUsed("b")).toBe(false);
    // The room and the id are free.
    expect(h.submit("b").state).toBe("queued");
    h.reply("a");
    h.reply("b");
    await h.handOver(1);
    expect(h.raws()).toEqual(["a", "b"]);
  });

  it.each<[string, Partial<OutboundText>]>([
    ["the signal", { signal: notASignal }],
    ["the timer", { writeMs: 1 }],
  ])("leaves nothing of a refused SEND (%s)", async (_, message) => {
    const { signal } = new AbortController();
    const h = blocked({ maxMessages: 1, maxBytes: 1 });
    h.refused.add(1);
    expect(() => h.post("s", { messageId: "s", signal, ...message })).toThrow();
    expect(h.time.pending).toBe(0);
    expect(getEventListeners(signal, "abort")).toEqual([]);
    expect(h.post("s", { messageId: "s" }).state).toBe("queued");
    await h.handOver(0);
    await h.handOver(1);
    expect(h.raws()).toEqual(["0", "s"]);
  });

  it("ends a call that cannot start, and lets the next one go", async () => {
    const h = harness();
    h.refused.add(1);
    const first = h.submit("a", { deadlines: { writeMs: 1, totalMs: 5 } });
    const second = h.submit("b");
    await h.time.advance(0);
    expect(first.state).toBe("failed");
    expect(await first.outcome).toEqual(failed({ kind: "transport", cause: scheduleError }));
    // It was not handed over: its id was never used.
    expect(h.outbound.isUsed("a")).toBe(false);
    expect(second.state).toBe("writing");
    expect(h.raws()).toEqual(["b"]);
    h.reply("b");
  });

  it("does not leave a call written without its response deadline in flight", async () => {
    const h = harness();
    h.refused.add(1);
    const first = h.submit("a", { deadlines: { responseMs: 1 } });
    const second = h.submit("b");
    await h.handOver(0);
    expect(first.state).toBe("outcome-unknown");
    expect(await first.outcome).toEqual(unknown("response-deadline"));
    expect(second.state).toBe("writing");
    expect(h.reply("a").kind).toBe("late");
    h.reply("b");
  });

  const throws = () => {
    throw scheduleError;
  };

  it("settles what ends while a timer cannot be canceled", async () => {
    const h = await inFlight();
    h.faults.cancel = throws;
    const [canceled, queued, ...rest] = ["b", "c", "d", "e"].map((id) => h.submit(id));
    canceled!.cancel("bored");
    expect(await canceled!.outcome).toEqual(failed({ kind: "canceled", cause: "bored" }));
    expect(h.reply("a")).toEqual({ kind: "settled" });
    expect(await h.operation.outcome).toEqual(ok("value"));
    expect(queued!.state).toBe("writing");
    const send = h.post("send", { messageId: "s" });
    h.outbound.close("cut");
    expect([queued, ...rest, send].map((operation) => operation!.state)).toEqual([
      "outcome-unknown",
      "failed",
      "failed",
      "failed",
    ]);
    const closed = failed({ kind: "closed", cause: "cut" });
    expect(await Promise.all(rest.map(({ outcome }) => outcome))).toEqual([closed, closed]);
    expect(await queued!.outcome).toEqual(unknown("closed", { cause: "cut" }));
    expect(await send.outcome).toEqual(closed);
    await h.handOver(1);
    await h.time.advance(60_000);
  });

  it.each<[string, () => void]>([
    ["throws", throws],
    ["does nothing", () => {}],
  ])("ignores a timer that fires after its cancellation, which %s", async (_, cancel) => {
    const history = createHistory<IdPurpose>();
    const exchanges = createHistory<OutboundExchange<string>>();
    const deadlines = { queueMs: 1, writeMs: 2, responseMs: 3, totalMs: 4 };
    const h = harness({ history, exchanges, deadlines });
    h.faults.cancel = cancel;
    const done = h.submit("a");
    const canceled = h.submit("b");
    const next = h.submit("c", { deadlines: { queueMs: null, responseMs: null, totalMs: null } });
    const send = h.post("send", { messageId: "s", writeMs: 1 });
    canceled.cancel("bored");
    await h.handOver(0);
    await h.handOver(1);
    h.reply("a");
    const recordsOf = () => ["a", "b", "s"].map((id) => [history.get(id), exchanges.get(id)]);
    const records = recordsOf();
    expect(records).toEqual([
      ["call", { context: "action-a", answered: true }],
      [undefined, undefined],
      ["send", undefined],
    ]);
    await h.handOver(2);
    await h.time.advance(10);
    const operations = [done, canceled, next, send];
    expect(operations.map(({ state }) => state)).toEqual([
      "completed",
      "canceled",
      "awaiting-response",
      "completed",
    ]);
    expect(recordsOf()).toEqual(records);
    expect(h.time.pending).toBe(0);
    h.reply("c");
  });

  it("settles a call whose signal keeps its listener", async () => {
    const { signal } = new AbortController();
    signal.removeEventListener = throws;
    const h = await inFlight({ signal });
    const queued = ["b", "c"].map((id) => h.submit(id, { signal }));
    queued[0]!.cancel("bored");
    expect(await queued[0]!.outcome).toEqual(failed({ kind: "canceled", cause: "bored" }));
    expect(h.reply("a")).toEqual({ kind: "settled" });
    expect(await h.operation.outcome).toEqual(ok("value"));
    expect(queued[1]!.state).toBe("writing");
    const last = h.submit("d", { signal });
    h.outbound.close();
    expect([queued[1]!.state, last.state]).toEqual(["outcome-unknown", "failed"]);
    expect(h.outbound.isUsed("b")).toBe(false);
  });
});

describe("replies without a pending call", () => {
  it("tells a duplicate reply from the first one", async () => {
    const h = await inFlight();
    h.reply("a");
    const next = h.submit("b");
    expect(h.reply("a")).toEqual({ kind: "duplicate", context: "action-a" });
    expect(next.state).toBe("writing");
    h.reply("b");
    await h.handOver(1);
  });

  it("reports a reply after the response deadline as late, then as a duplicate", async () => {
    const h = await inFlight();
    await h.time.advance(30_000);
    const next = h.submit("b");
    expect(h.reply("a")).toEqual({ kind: "late", context: "action-a" });
    expect(h.reply("a")).toEqual({ kind: "duplicate", context: "action-a" });
    expect(await h.operation.outcome).toEqual(unknown("response-deadline"));
    expect(next.state).toBe("writing");
    h.reply("b");
  });

  it("reports the second reply to a call that gave its slot back as a duplicate", async () => {
    const h = await inFlight();
    h.operation.cancel();
    expect(h.reply("a").kind).toBe("late");
    expect(h.reply("a").kind).toBe("duplicate");
  });

  it("never reads a reply that settles nothing", async () => {
    const h = await inFlight();
    h.operation.cancel();
    const read = () => {
      throw new Error("read");
    };
    expect(h.outbound.receive("a", read).kind).toBe("late");
    expect(h.outbound.receive("x", read).kind).toBe("unmatched");
  });

  it("reports a reply as late when reading it ended the call", async () => {
    const h = await inFlight();
    const match = h.outbound.receive("a", () => {
      h.operation.cancel("read");
      return { ok: true, value: "value" };
    });
    expect(match).toEqual({ kind: "late", context: "action-a" });
    expect(h.operation.state).toBe("outcome-unknown");
    expect(await h.operation.outcome).toEqual(unknown("canceled", { cause: "read" }));
    expect(h.reply("a").kind).toBe("duplicate");
  });

  it("takes the same reply only once while reading it, then as a duplicate", async () => {
    // A SEND does not take the place of the CALL among the exchanges.
    const h = await inFlight({}, { exchanges: createHistory(1) });
    const match = h.outbound.receive("a", () => {
      h.operation.cancel();
      expect(h.reply("a").kind).toBe("late");
      h.post("send", { messageId: "s" });
      return { ok: true, value: "value" };
    });
    expect(match.kind).toBe("duplicate");
    await h.handOver(1);
  });

  it("does not match a queued call, a SEND, or an id it never used", async () => {
    const h = await inFlight();
    const queued = h.submit("b");
    h.post("send", { messageId: "s" });
    expect(h.reply("s")).toEqual({ kind: "unmatched" });
    await h.handOver(1);
    for (const id of ["b", "s", "x", "toString"])
      expect(h.reply(id)).toEqual({ kind: "unmatched" });
    expect(queued.state).toBe("queued");
    h.outbound.close();
  });

  it("forgets the calls beyond its exchanges, but not the one that holds the slot", async () => {
    const h = await inFlight({}, { exchanges: createHistory(1) });
    h.reply("a");
    h.submit("b");
    await h.handOver(1);
    h.outbound.receive("b", () => ({ ok: true, value: "" }));
    expect(h.reply("a")).toEqual({ kind: "unmatched" });

    h.submit("c").cancel();
    h.post("send", { messageId: "s" });
    await h.handOver(2);
    await h.handOver(3);
    expect(h.outbound.isUsed("c")).toBe(true);
    expect(h.reply("c")).toEqual({ kind: "late", context: "action-c" });
  });
});

describe("a written text", () => {
  /** Counts the calls of a `written` callback. */
  function writtenTexts() {
    const texts: string[] = [];
    return { texts, as: (raw: string) => ({ written: () => void texts.push(raw) }) };
  }

  it("is told once the transport took it, and once only", async () => {
    const h = harness();
    const { texts, as } = writtenTexts();
    h.submit("a", as("a"));
    h.post("1", as("1"));
    h.post("send", { messageId: "s", ...as("s") });
    await h.time.advance(0);
    expect(texts).toEqual([]);
    await h.handOver(0);
    expect(texts).toEqual(["a"]);
    await h.handOver(1);
    await h.handOver(2);
    h.reply("a");
    await h.time.advance(0);
    expect(texts).toEqual(["a", "1", "s"]);
  });

  it.each<readonly [string, (h: ReturnType<typeof harness>, cancel: () => void) => unknown]>([
    ["canceled", (_, cancel) => cancel()],
    ["timed out", (h) => h.time.advance(10_000)],
    ["replied to", (h) => h.reply("a")],
    ["closed", (h) => h.outbound.close()],
  ])("is told after its operation ended (%s)", async (_, end) => {
    const h = harness();
    const { texts, as } = writtenTexts();
    const operation = h.submit("a", as("a"));
    await end(h, () => operation.cancel());
    await operation.outcome;
    expect(texts).toEqual([]);
    await h.handOver(0);
    expect(texts).toEqual(["a"]);
    h.outbound.close();
  });

  it("is told when a reply canceled during its write is handed over", async () => {
    const h = harness();
    const { texts, as } = writtenTexts();
    const operation = h.post("1", as("1"));
    operation.cancel();
    expect(operation.state).toBe("outcome-unknown");
    await h.handOver(0);
    expect(texts).toEqual(["1"]);
  });

  it.each([
    ["reject", new Error("gone")],
    ["throw", new Error("gone")],
    ["reject", new NotTransmittedError("gone")],
    ["throw", new NotTransmittedError("gone")],
  ])("is not told when the transport refuses it (%s %o)", async (how, cause) => {
    const { texts, as } = writtenTexts();
    const h = harness({
      write: () => {
        if (how === "throw") throw cause;
        return Promise.reject(cause);
      },
    });
    const refused = [h.submit("a", as("a")), h.post("1", as("1"))];
    refused.push(h.post("send", { messageId: "s", ...as("s") }));
    const expected =
      cause instanceof NotTransmittedError
        ? failed({ kind: "transport", cause })
        : unknown("transport", { cause });
    for (const { outcome } of refused) expect(await outcome).toEqual(expected);
    const canceled = h.submit("b", as("b"));
    canceled.cancel();
    await h.time.advance(0);
    expect(texts).toEqual([]);
    h.outbound.close();
  });

  it.each(kinds)("is as any other when its callback throws (%s)", async (kind) => {
    const h = harness();
    const written = () => {
      throw new Error("bug");
    };
    const operation =
      kind === "call"
        ? h.submit("0", { written })
        : h.post("0", { written, ...(kind === "SEND" && { messageId: "0" }) });
    const next = h.submit("next");
    await h.handOver(0);
    if (kind === "call") {
      expect(operation.state).toBe("awaiting-response");
      h.reply("0");
    }
    expect(operation.state).toBe("completed");
    expect(next.state).toBe("writing");
    await h.handOver(1);
    h.reply("next");
  });

  it("is told before the operation of a reply or a SEND ends", async () => {
    const h = harness();
    const states: string[] = [];
    const operation = h.post("1", { written: () => void states.push(operation.state) });
    await h.handOver(0);
    expect([...states, operation.state]).toEqual(["writing", "completed"]);
  });
});

describe("a text whose write starts", () => {
  it.each([undefined, "s"])("is told before the transport has it (%s)", async (messageId) => {
    const told: unknown[] = [];
    const h = harness({
      limits: { maxMessages: 1 },
      write: async (raw) => void told.push(`write ${raw}`),
    });
    const post = (raw: string) =>
      h.post(raw, {
        ...(messageId !== undefined && { messageId: `${messageId}${raw}` }),
        started: () => {
          told.push(`start ${raw}`);
          throw new Error("bug");
        },
      });
    const operations = ["0", "1", "2"].map((raw) => post(raw));
    expect(told).toEqual(["start 0", "write 0"]);
    await h.time.advance(0);
    // There was no room for the third.
    expect(told).toEqual(["start 0", "write 0", "start 1", "write 1"]);
    expect(operations.map(({ state }) => state)).toEqual(["completed", "completed", "failed"]);
  });
});

describe("a message submitted while the end of a write is told", () => {
  it.each(kinds)("keeps the bound of those that wait (%s)", async (kind) => {
    const h = harness({ limits: { maxMessages: 2 } });
    // Of another kind, which has a bound of its own. One always waits.
    const other = kind === "SEND" ? "reply" : "SEND";
    let refused: ReturnType<(typeof senders)[Kind]> | undefined;
    for (const raw of ["0", "1"]) {
      h.post(raw, {
        written: () => {
          refused = senders[kind](h, `excess ${raw}`);
        },
        ...(other === "SEND" && { messageId: raw }),
      });
    }
    expect([senders[kind](h, "a").state, senders[kind](h, "b").state]).toEqual([
      "queued",
      "queued",
    ]);
    await h.handOver(0);
    await expectRefused(refused!);
    refused = undefined;
    await h.handOver(1);
    await expectRefused(refused!);
    expect(h.raws()).toEqual(["0", "1", "a"]);
    h.outbound.close();
  });

  it("does not make the queue of the CALLs grow, however many writes end", async () => {
    const h = harness();
    const states: string[] = [];
    let replies = 0;
    const reply = (): void => {
      replies += 1;
      const written = () => {
        states.push(h.submit(`${states.length}`).state);
        if (replies < 500) reply();
      };
      h.post("reply", { written });
    };
    reply();
    // There is one more behind each reply that is written.
    reply();
    for (let index = 0; index < 500; index += 1) await h.handOver(index);
    expect(states).toEqual(Array.from(states, (_, index) => (index < 64 ? "queued" : "failed")));
    expect(states).toHaveLength(500);
    h.outbound.close();
  });

  it.each(kinds)("is written as soon as nothing is ahead of it (%s)", async (kind) => {
    const h = harness();
    let operation: ReturnType<(typeof senders)[Kind]> | undefined;
    const states: unknown[] = [];
    const written = () => {
      operation = senders[kind](h, "next");
      states.push(operation.state);
    };
    h.post("0", { written });
    await h.handOver(0);
    expect([...states, operation?.state]).toEqual(["queued", "writing"]);
    expect(h.raws()).toEqual(["0", "next"]);
    h.outbound.close();
  });

  it("keeps the bound when a timer port sends one at the end of a refused write", async () => {
    const h = harness({ limits: { maxMessages: 1 } });
    h.post("0");
    h.post("s", { messageId: "s", writeMs: null });
    h.post("1", { writeMs: null });
    const states: string[] = [];
    h.faults.cancel = () => {
      delete h.faults.cancel;
      states.push(h.post("2", { writeMs: null }).state);
    };
    await h.refuse(0, new Error("gone"));
    expect(states).toEqual(["failed"]);
    expect(h.raws()).toEqual(["0", "s"]);
    await h.handOver(1);
    await h.handOver(2);
    expect(h.raws()).toEqual(["0", "s", "1"]);
    await h.time.advance(10_000);
  });
});

it("bounds the calls that a scheduler submits while it is asked for a deadline", () => {
  const { scheduler } = createVirtualTime();
  const operations: { readonly state: string }[] = [];
  let submitted = 0;
  const submit = () => {
    submitted += 1;
    const messageId = outbound.nextId();
    operations.push(outbound.submit({ messageId, raw: messageId, context: "" }));
  };
  const outbound = createOutbound<string, string, string>({
    write: () => new Promise(() => {}),
    ids: createSeededIds(1),
    history: createHistory<IdPurpose>(),
    limits: { maxMessages: 2 },
    scheduler: {
      schedule(delayMs, task) {
        if (submitted < 20) submit();
        return scheduler.schedule(delayMs, task);
      },
    },
  });

  submit();

  // Those of which none is written yet, and the one being written.
  const states = operations.map(({ state }) => state);
  expect(states.filter((state) => state === "queued").length).toBeLessThanOrEqual(2);
  expect(states).toContain("failed");
  outbound.close();
});

it("does not end a call by a queue deadline that was being set when its write started", async () => {
  const h = harness();
  h.faults.schedule = () => {
    h.submit("b", { deadlines: noDeadlines });
  };
  const operation = h.submit("a", { deadlines: { queueMs: 1_000, responseMs: 5_000 } });
  expect(h.raws()).toEqual(["a"]);
  await h.handOver(0);
  await h.time.advance(1_000);
  expect(operation.state).toBe("awaiting-response");
  await h.time.advance(4_000);
  expect(operation.state).toBe("outcome-unknown");
  expect(await operation.outcome).toEqual(unknown("response-deadline"));
  h.outbound.close();
});

describe("a bound of 0 on what a scheduler sends while it sets a deadline", () => {
  it.each([
    ["call", "SEND"],
    ["call", "reply"],
    ["SEND", "reply"],
    ["reply", "SEND"],
  ] as const)("refuses a %s behind a %s", async (kind, ahead) => {
    const h = harness({ limits: { maxMessages: 0 } });
    let behind: ReturnType<(typeof senders)[Kind]> | undefined;
    h.faults.schedule = () => {
      behind = senders[kind](h, "behind");
    };
    expect(senders[ahead](h, "ahead").state).toBe("writing");
    await expectRefused(behind!);
    expect(h.raws()).toEqual(["ahead"]);
    h.outbound.close();
  });

  // #166 (a), reproduced: the SEND or the reply was taken, and written before the call.
  it.each(["SEND", "reply"] as const)(
    "refuses a %s while a call that starts at once sets its queue deadline",
    async (kind) => {
      const h = harness({ limits: { maxMessages: 0 } });
      let behind: ReturnType<(typeof senders)[Kind]> | undefined;
      h.faults.schedule = () => {
        behind = senders[kind](h, "behind");
      };
      expect(h.submit("ahead").state).toBe("writing");
      await expectRefused(behind!);
      expect(h.raws()).toEqual(["ahead"]);
      h.outbound.close();
    },
  );

  // With room, the SEND goes ahead of the call like any SEND ahead of waiting CALLs.
  it("writes a SEND before that call when one may wait", async () => {
    const h = harness({ limits: { maxMessages: 1 } });
    let behind: ReturnType<(typeof senders)[Kind]> | undefined;
    h.faults.schedule = () => {
      behind = senders.SEND(h, "behind");
    };
    const call = h.submit("ahead");
    expect(behind!.state).toBe("writing");
    expect(call.state).toBe("queued");
    await h.handOver(0);
    expect(call.state).toBe("writing");
    expect(h.raws()).toEqual(["behind", "ahead"]);
    h.outbound.close();
  });
});

describe("a text whose operation ends as its write starts", () => {
  // #166 (b), reproduced: the reply settled the call, which was never written.
  it("is a call whose write deadline cannot be set, which no reply settles", async () => {
    const h = harness();
    h.refused.add(1);
    const first = h.submit("a", { deadlines: { writeMs: 1 } });
    expect(h.reply("a")).toEqual({ kind: "unmatched" });
    expect(first.state).toBe("failed");
    expect(await first.outcome).toEqual(failed({ kind: "transport", cause: scheduleError }));
    const second = h.submit("b");
    expect(second.state).toBe("writing");
    expect(h.raws()).toEqual(["b"]);
    h.reply("b");
  });

  // #166 (c), reproduced: the text was written all the same.
  it.each(["cancel", "close"] as const)(
    "is not written when the scheduler setting its write deadline asks for a %s",
    async (how) => {
      const h = harness();
      // The write starts before `submit` returns: only the signal can cancel it then.
      const controller = new AbortController();
      h.faults.schedule = () => {
        if (how === "cancel") controller.abort("bored");
        else h.outbound.close("cut");
      };
      const deadlines = { queueMs: null, writeMs: 5, totalMs: null };
      const operation = h.submit("a", { signal: controller.signal, deadlines });
      h.submit("b");
      await h.time.advance(0);
      const kind = how === "cancel" ? "canceled" : "closed";
      const cause = how === "cancel" ? "bored" : "cut";
      // As a text that waited: its write had not started.
      expect(await operation.outcome).toEqual(failed({ kind, cause }));
      expect(h.outbound.isUsed("a")).toBe(false);
      expect(h.reply("a")).toEqual({ kind: "unmatched" });
      // The slot is free: the next call starts, unless the connection ended.
      expect(h.raws()).toEqual(how === "cancel" ? ["b"] : []);
      h.outbound.close();
    },
  );

  it.each(["SEND", "reply"] as const)(
    "is a %s that is not written once its start ended the connection",
    async (kind) => {
      const h = harness();
      const started = () => h.outbound.close("cut");
      const messageId = kind === "SEND" ? "s" : undefined;
      const operation = h.post("s", { ...(messageId && { messageId }), started });
      expect(await operation.outcome).toEqual(failed({ kind: "closed", cause: "cut" }));
      expect(h.raws()).toEqual([]);
      expect(h.outbound.isUsed("s")).toBe(false);
    },
  );
});

describe("the size of a text", () => {
  it("fits up to the bytes of one frame in UTF-8", () => {
    const { outbound } = harness({ limits: { maxBytes: 4 } });
    expect(["", "abcd", "éé", "abcde", "ééa"].map((raw) => outbound.fits(raw))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(harness().outbound.fits("x".repeat(2 ** 20))).toBe(true);
    expect(harness().outbound.fits("x".repeat(2 ** 20 + 1))).toBe(false);
  });
});

describe("message ids", () => {
  it("refuses an id in use or in the history", async () => {
    const h = harness();
    h.submit("a");
    h.submit("b");
    h.post("send", { messageId: "s" });
    for (const id of ["a", "b", "s"]) {
      expect(h.outbound.isUsed(id)).toBe(true);
      expect(() => h.submit(id)).toThrow("already used");
      expect(() => h.post("again", { messageId: id })).toThrow("already used");
    }
    h.reply("a");
    expect(() => h.submit("a")).toThrow("already used");
    h.outbound.close();
  });

  it("frees the id of a call that was never written", async () => {
    const h = await inFlight();
    h.submit("b").cancel();
    expect(h.outbound.isUsed("b")).toBe(false);
    h.reply("a");
  });

  it("gives an id that is not used", () => {
    const given = ["a", "a", "b"];
    const h = harness({ ids: { next: () => given.shift()! } });
    h.submit(h.outbound.nextId());
    expect(h.outbound.nextId()).toBe("b");
    h.reply("a");
    h.outbound.close();
  });

  it("throws on a generator that only gives used ids", () => {
    let given = 0;
    const next = () => {
      given += 1;
      return "a";
    };
    const h = harness({ ids: { next } });
    h.submit(h.outbound.nextId());
    h.reply("a");
    expect(() => h.outbound.nextId()).toThrow("16 ids in a row");
    expect(given).toBe(17);
    h.outbound.close();
  });

  // "-1" is the id of the answers to a frame whose own id cannot be read
  // (P4 §4.2.3): a CALL that had it could be settled by one of them.
  it('asks again for the reserved id "-1", as for an id already used', () => {
    const given = ["-1", "b"];
    const h = harness({ ids: { next: () => given.shift()! } });
    expect(h.outbound.nextId()).toBe("b");
    expect(given).toEqual([]);
    h.outbound.close();
  });

  it('throws on a generator that only gives the reserved id "-1"', () => {
    let given = 0;
    const next = () => {
      given += 1;
      return "-1";
    };
    const h = harness({ ids: { next } });
    expect(() => h.outbound.nextId()).toThrow("16 ids in a row");
    expect(given).toBe(16);
    h.outbound.close();
  });
});

describe("disconnection", () => {
  it("settles every operation and clears every timer", async () => {
    const h = await inFlight({ deadlines: { totalMs: 60_000 } });
    const queued = h.submit("b", { deadlines: { totalMs: 60_000 } });
    const writing = h.post("1");
    const waiting = h.post("2");
    h.outbound.close("cut");
    h.outbound.close("again");
    expect(h.time.pending).toBe(0);
    const closed = failed({ kind: "closed", cause: "cut" });
    expect(await h.operation.outcome).toEqual(unknown("closed", { cause: "cut" }));
    expect(await writing.outcome).toEqual(unknown("closed", { cause: "cut" }));
    expect(await queued.outcome).toEqual(closed);
    expect(await waiting.outcome).toEqual(closed);
    expect([queued.state, waiting.state]).toEqual(["failed", "failed"]);
    await h.handOver(1);
    expect(h.raws()).toEqual(["a", "1"]);
    expect(await h.submit("c").outcome).toEqual(closed);
  });

  it("clears the slot of a call that had already ended", async () => {
    const h = await inFlight();
    h.operation.cancel();
    expect(h.time.pending).toBe(1);
    h.outbound.close();
    expect(h.time.pending).toBe(0);
    expect(await h.operation.outcome).toEqual(unknown("canceled", { cause: undefined }));
  });

  it.each(["handOver", "refuse"] as const)("ignores the end of a write (%s)", async (end) => {
    const h = harness();
    const operation = h.submit("a");
    h.outbound.close();
    await h[end](0, "gone");
    expect(await operation.outcome).toEqual(unknown("closed", { cause: undefined }));
    expect(h.time.pending).toBe(0);
  });

  it("takes no message afterwards", async () => {
    const h = harness();
    h.outbound.close("cut");
    for (const operation of [h.submit("a"), h.post("b")]) {
      expect(operation.state).toBe("failed");
      expect(await operation.outcome).toEqual(failed({ kind: "closed", cause: "cut" }));
    }
    expect(h.raws()).toEqual([]);
  });

  it("writes nothing more when the transport closes while it takes a text", async () => {
    const h = harness({
      write: () => {
        h.outbound.close("cut");
        return Promise.reject(new Error("gone"));
      },
    });
    const operation = h.submit("a");
    expect(h.submit("b").state).toBe("failed");
    await h.time.advance(0);
    expect(await operation.outcome).toEqual(unknown("closed", { cause: "cut" }));
  });

  it("does not settle the call of a new connection with the reply to an old one", async () => {
    const history = createHistory<IdPurpose>();
    const old = await inFlight({}, { history });
    old.outbound.close();
    const reconnected = harness({ history });
    const operation = reconnected.submit("b");
    expect(() => reconnected.submit("a")).toThrow("already used");
    expect(reconnected.reply("a")).toEqual({ kind: "unmatched" });
    expect(operation.state).toBe("writing");
    // The disconnected side does not settle anything either.
    expect(old.reply("b")).toEqual({ kind: "unmatched" });
    expect(reconnected.reply("b")).toEqual({ kind: "settled" });
  });
});

describe("connections that overlap", () => {
  async function overlap() {
    const history = createHistory<IdPurpose>();
    const old = await inFlight({}, { history });
    return { old, current: harness({ history }) };
  }

  it("see the ids of each other from the start of their write", async () => {
    const { old, current } = await overlap();
    old.submit("b");
    const send = old.post("send", { messageId: "s" });
    expect(send.state).toBe("writing");
    for (const id of ["a", "s"]) {
      expect(current.outbound.isUsed(id)).toBe(true);
      expect(() => current.submit(id)).toThrow("already used");
      expect(() => current.post("send", { messageId: id })).toThrow("already used");
      expect(current.reply(id).kind).toBe("unmatched");
    }
    expect(current.outbound.isUsed("b")).toBe(false);
    old.outbound.close();
  });

  it("settle only their own call, and match no reply to the other one's", async () => {
    const { old, current } = await overlap();
    expect(current.reply("a")).toEqual({ kind: "unmatched" });
    expect(old.operation.state).toBe("awaiting-response");
    expect(current.reply("a").kind).toBe("unmatched");
    expect(old.reply("a")).toEqual({ kind: "settled" });
    expect(await old.operation.outcome).toEqual(ok("value"));
  });

  it("do not count a reply that the other one had", async () => {
    const { old, current } = await overlap();
    current.reply("a");
    old.operation.cancel();
    const next = old.submit("b");
    expect(next.state).toBe("queued");
    // The first reply here answers the call in flight here, whose slot it frees.
    expect(old.reply("a")).toEqual({ kind: "late", context: "action-a" });
    expect(next.state).toBe("writing");
    old.outbound.close();
    expect(current.reply("a").kind).toBe("unmatched");
  });

  const taken = failed({ kind: "transport", cause: expect.any(Error) });

  it.each([false, true])(
    "do not write a queued CALL whose id the other one took (answered: %s)",
    async (answered) => {
      const history = createHistory<IdPurpose>();
      const old = await inFlight({}, { history });
      const written: string[] = [];
      const queued = old.submit("b", { written: () => void written.push("b") });
      const next = old.submit("c");
      const current = harness({ history });
      const operation = current.outbound.submit({ messageId: "b", raw: "B", context: "theirs" });
      await current.handOver(0);
      if (answered) current.reply("b");
      const record = history.get("b");
      old.reply("a");
      expect([queued.state, next.state]).toEqual(["failed", "writing"]);
      expect(await queued.outcome).toEqual(taken);
      expect(history.get("b")).toBe(record);
      expect(record).toBe("call");
      await old.handOver(1);
      expect(old.raws()).toEqual(["a", "c"]);
      expect(written).toEqual([]);
      if (!answered) expect(current.reply("b")).toEqual({ kind: "settled" });
      expect(await operation.outcome).toEqual(ok("value"));
      expect(old.reply("c")).toEqual({ kind: "settled" });
    },
  );

  it("do not write a waiting SEND whose id the other one took", async () => {
    const { old, current } = await overlap();
    const writing = old.post("1");
    const waiting = old.post("send", { messageId: "s" });
    const next = old.post("2");
    current.submit("s");
    await old.handOver(1);
    expect((await writing.outcome).ok).toBe(true);
    expect(await waiting.outcome).toEqual(taken);
    await old.handOver(2);
    expect((await next.outcome).ok).toBe(true);
    expect(old.raws()).toEqual(["a", "1", "2"]);
    expect(current.reply("s")).toEqual({ kind: "settled" });
    old.reply("a");
    await current.handOver(0);
  });

  it("make an id the newest again when its operation ends", async () => {
    const history = createHistory<IdPurpose>(2);
    const h = await inFlight({}, { history });
    h.post("send", { messageId: "s" });
    await h.handOver(1);
    h.reply("a");
    h.post("send", { messageId: "t" });
    await h.handOver(2);
    expect(["a", "s", "t"].map((id) => history.has(id))).toEqual([true, false, true]);
  });
});
