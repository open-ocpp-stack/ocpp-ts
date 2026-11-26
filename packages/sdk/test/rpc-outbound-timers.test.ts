import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { createHistory } from "../src/rpc/history.js";
import { createOutbound } from "../src/rpc/outbound.js";
import type { IdPurpose } from "../src/rpc/outbound.js";
import { createSeededIds } from "../src/testing/index.js";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

const unhandled: unknown[] = [];
const probe = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => void process.on("unhandledRejection", probe));
afterEach(async () => {
  await turn();
  await turn();
  process.off("unhandledRejection", probe);
  expect(unhandled.splice(0)).toEqual([]);
});

const throws = () => {
  throw new Error("cancel");
};

/** Each deadline has its own delay, which names its timer. */
const deadlines = { queueMs: 1, totalMs: 2, writeMs: 3, responseMs: 4 };
const delays = { queue: 1, total: 2, write: 3, response: 4 };

/** The timers never fire. `during` runs, once, while the timer of a delay is being set. */
function open(cancel: () => unknown = () => {}) {
  const pending: number[] = [];
  const scheduled: number[] = [];
  const during = new Map<number, () => void>();
  const raws: string[] = [];
  const handOvers: (() => void)[] = [];
  const outbound = createOutbound<string, string, string>({
    write: (raw) => {
      raws.push(raw);
      return new Promise((resolve) => handOvers.push(resolve));
    },
    ids: createSeededIds(1),
    history: createHistory<IdPurpose>(),
    scheduler: {
      schedule(delayMs) {
        scheduled.push(delayMs);
        const act = during.get(delayMs);
        during.delete(delayMs);
        act?.();
        pending.push(delayMs);
        let set = true;
        return () => {
          if (set) pending.splice(pending.indexOf(delayMs), 1);
          set = false;
          return cancel() as void;
        };
      },
    },
  });
  return {
    pending,
    scheduled,
    during,
    raws,
    outbound,
    submit: (messageId: string, signal?: AbortSignal) =>
      outbound.submit({ messageId, raw: messageId, context: "", signal, deadlines }),
    post: (raw: string, messageId?: string, signal?: AbortSignal) =>
      outbound.post({ raw, messageId, signal, writeMs: delays.write }),
    reply: (messageId: string) => outbound.receive(messageId, () => ({ ok: true, value: "value" })),
    async handOver() {
      handOvers.shift()!();
      await turn();
    },
  };
}

it("ignores the rejections of an async cancel function", async () => {
  let canceled = 0;
  const h = open(() => {
    canceled += 1;
    return Promise.reject(new Error("cancel"));
  });
  const first = h.submit("a");
  await h.handOver();
  h.reply("a");
  expect(await first.outcome).toEqual({ ok: true, value: "value" });
  const second = h.submit("b");
  h.outbound.close("cut");
  expect(second.state).toBe("outcome-unknown");
  expect(canceled).toBeGreaterThan(0);
});

describe("an operation that ends while one of its timers is being set", () => {
  const timers = ["queue", "total", "write", "response"] as const;

  it.each(timers)("leaves none of a call that a disconnection ends (%s)", async (name) => {
    const h = open();
    h.during.set(delays[name], () => h.outbound.close("cut"));
    const operation = h.submit("a");
    if (name === "response") await h.handOver();
    expect(h.during.size).toBe(0);
    // Until its write deadline is set, its write has not started (#166).
    expect(operation.state).toBe(name === "response" ? "outcome-unknown" : "failed");
    expect(h.pending).toEqual([]);
  });

  it.each<[string, (typeof timers)[number], () => unknown]>(
    timers.flatMap((name) => [
      ["throws", name, throws] as const,
      ["rejects", name, () => Promise.reject(new Error("cancel"))] as const,
    ]),
  )("ends as it did when the cancel function %s (%s)", async (_, name, cancel) => {
    const h = open(cancel);
    h.during.set(delays[name], () => h.outbound.close("cut"));
    const operation = h.submit("a");
    if (name === "response") await h.handOver();
    expect(await operation.outcome).toEqual({
      ok: false,
      error:
        name === "response"
          ? { kind: "outcome-unknown", reason: "closed", cause: "cut" }
          : { kind: "closed", cause: "cut" },
    });
  });

  it.each(["queue", "total"] as const)("leaves none of a canceled call (%s)", (name) => {
    const h = open();
    const controller = new AbortController();
    h.during.set(delays[name], () => controller.abort());
    const operation = h.submit("a", controller.signal);
    expect(operation.state).toBe("canceled");
    expect(h.pending).toEqual([]);
    expect(h.raws).toEqual([]);
  });

  it("asks for no total deadline once the queue deadline found the call ended", () => {
    const h = open();
    h.during.set(delays.queue, () => h.outbound.close());
    h.submit("a");
    expect(h.scheduled).toEqual([delays.queue]);
  });

  it("leaves no write deadline of a canceled call, and does not write it", () => {
    const h = open();
    const controller = new AbortController();
    h.during.set(delays.write, () => controller.abort());
    const operation = h.submit("a", controller.signal);
    expect(operation.state).toBe("canceled");
    expect(h.pending).toEqual([]);
    expect(h.raws).toEqual([]);
    // It holds no slot, and its id stays free (#166).
    expect(h.reply("a").kind).toBe("unmatched");
    expect(h.outbound.isUsed("a")).toBe(false);
  });

  it("keeps the response deadline of a canceled call until its slot is released", async () => {
    const h = open();
    const controller = new AbortController();
    h.during.set(delays.response, () => controller.abort());
    const operation = h.submit("a", controller.signal);
    await h.handOver();
    expect(operation.state).toBe("outcome-unknown");
    expect(h.pending).toEqual([delays.response]);
    expect(h.submit("b").state).toBe("queued");
    expect(h.reply("a").kind).toBe("late");
    expect(h.pending).not.toContain(delays.response);
    h.outbound.close();
    expect(h.pending).toEqual([]);
  });

  it("leaves none of an answered call (response)", async () => {
    const h = open();
    h.during.set(delays.response, () => h.reply("a"));
    const operation = h.submit("a");
    await h.handOver();
    expect(operation.state).toBe("completed");
    expect(h.pending).toEqual([]);
    // Its reply is remembered.
    expect(h.reply("a").kind).toBe("duplicate");
  });

  it("is not answered by a reply that comes while its write deadline is set", async () => {
    const h = open();
    const replies: string[] = [];
    h.during.set(delays.write, () => void replies.push(h.reply("a").kind));
    const operation = h.submit("a");
    // The CALL is not in flight yet: the peer cannot have it (#166).
    expect(replies).toEqual(["unmatched"]);
    expect(h.raws).toEqual(["a"]);
    await h.handOver();
    expect(operation.state).toBe("awaiting-response");
    expect(h.reply("a").kind).toBe("settled");
    expect(h.pending).toEqual([]);
  });

  it.each([
    ["SEND", "s", "disconnection"],
    ["SEND", "s", "cancellation"],
    ["reply", undefined, "disconnection"],
    ["reply", undefined, "cancellation"],
  ])("leaves none of a %s (id %s) after a %s", (_, messageId, end) => {
    const h = open();
    const controller = new AbortController();
    h.during.set(delays.write, () =>
      end === "disconnection" ? h.outbound.close() : controller.abort(),
    );
    const operation = h.post("text", messageId, controller.signal);
    expect(operation.state).toBe(end === "disconnection" ? "failed" : "canceled");
    expect(h.pending).toEqual([]);
    expect(h.raws).toEqual([]);
  });
});

it("leaves no queue deadline of a call that starts while it is being set", () => {
  const h = open();
  // What is submitted then lets the first call start.
  h.during.set(delays.queue, () => void h.submit("b"));
  h.submit("a");
  expect(h.raws).toEqual(["a"]);
  // Those of "a" that is being written, and the two of "b" that waits.
  expect(h.pending.toSorted()).toEqual([delays.queue, delays.total, delays.total, delays.write]);
  h.outbound.close();
  expect(h.pending).toEqual([]);
});
