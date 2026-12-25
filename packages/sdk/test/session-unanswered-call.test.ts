// The `unanswered-call` event (#440): a CALL taken into the queue of its session that
// ended without a reply. `session-scenarios.ts` checks the same of random traffic.
import { describe, expect, it } from "vite-plus/test";

import { createCsms, createStation, onEvent, submit } from "../src/index.js";
import type { EndpointEvent, Operation } from "../src/index.js";
import { NotTransmittedError } from "../src/rpc/ports.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { open, turn } from "./call-result-error-peer.js";
import { at, watchRejections } from "./rpc-integration-pair.js";
import { offer16, reported, unwrap } from "./session-peer.js";

watchRejections();

/** A 2.1 station, and the ends of its CALLs that the events tell. */
function opened(options?: Parameters<typeof open>[2]) {
  const x = open("2.1", "station", options);
  const ends = () => x.all.filter(({ type }) => type === "unanswered-call").map(reported);
  return { ...x, ends };
}

const ended = ({ messageId }: Operation<unknown>, sent: "no" | "unknown", reason: string) => ({
  type: "unanswered-call",
  messageId,
  action: "Heartbeat",
  sent,
  reason,
});
const valid = { currentTime: at };

describe("the unanswered-call event", () => {
  it("tells a CALL whose reply did not come in time, and its late reply stays one", async () => {
    const x = opened();
    const operation = x.submit();
    await x.time.advance(29_999);
    expect(x.ends()).toEqual([]);
    await x.time.advance(1);
    expect(x.ends()).toStrictEqual([ended(operation, "unknown", "response-deadline")]);
    expect(Object.isFrozen(x.all.at(-1))).toBe(true);
    await x.receive([3, operation.messageId, valid]);
    expect(x.trace()).toEqual(["outgoing 2", "unanswered-call", "incoming 3", "late-response"]);
  });

  it("tells each deadline, whether the peer may have the CALL or not", async () => {
    const queue = opened();
    queue.submit({ deadlines: { responseMs: null } });
    const waiting = queue.submit({ deadlines: { queueMs: 5 } });
    const total = queue.submit({ deadlines: { totalMs: 6 } });
    await queue.time.advance(6);
    expect(queue.ends()).toEqual([
      ended(waiting, "no", "queue-deadline"),
      ended(total, "no", "total-deadline"),
    ]);

    const write = opened({ write: () => new Promise(() => {}) });
    const writing = write.submit({ deadlines: { writeMs: 5 } });
    await write.time.advance(5);
    expect(write.ends()).toEqual([ended(writing, "unknown", "write-deadline")]);
  });

  it("tells a cancellation, a failed write and the end of the connection", async () => {
    const x = opened();
    const [written, waiting, last] = [x.submit(), x.submit(), x.submit()];
    await turn();
    waiting.cancel("enough");
    written.cancel("enough");
    // It is told once.
    written.cancel("again");
    expect(x.ends()).toEqual([
      ended(waiting, "no", "canceled"),
      ended(written, "unknown", "canceled"),
    ]);
    x.listener.closed("cut");
    expect(x.ends().slice(2)).toEqual([ended(last, "no", "closed")]);

    for (const [error, sent] of [
      [new NotTransmittedError("closed"), "no"],
      [new Error("reset"), "unknown"],
    ] as const) {
      const failing = opened({ write: () => Promise.reject(error) });
      const operation = failing.submit();
      await turn();
      expect(failing.ends()).toEqual([ended(operation, sent, "transport")]);
    }
  });

  it("is not told of a CALL that got a reply, nor of one never queued", async () => {
    const x = opened({ limits: { maxMessages: 1 } });
    const replies = [
      (id: string) => [3, id, valid],
      (id: string) => [3, id, { currentTime: 5 }],
      (id: string) => [3, id, []],
      (id: string) => [4, id, "InternalError", "", {}],
    ];
    for (const reply of replies) {
      const { messageId, outcome } = x.submit();
      await x.receive(reply(messageId));
      await outcome;
    }
    // In flight, waiting, and without room.
    x.submit();
    x.submit();
    await expect(x.submit().outcome).resolves.toMatchObject({ error: { kind: "queue-full" } });
    const aborted = x.submit({ signal: AbortSignal.abort() });
    await expect(aborted.outcome).resolves.toMatchObject({ error: { kind: "canceled" } });
    expect(x.ends()).toEqual([]);
    x.listener.closed();
    expect(x.ends()).toHaveLength(2);
    await expect(x.submit().outcome).resolves.toMatchObject({ error: { kind: "closed" } });
    expect(x.ends()).toHaveLength(2);
  });

  it("lets its listener send another CALL, which comes after those that wait", async () => {
    const x = opened();
    const again: Operation<unknown>[] = [];
    onEvent(x.session as never, "unanswered-call" as never, () => {
      if (again.length === 0) again.push(x.submit());
    });
    x.submit();
    const second = x.submit();
    await x.time.advance(30_000);
    expect(x.sent(2).map(([, id]) => id)).toEqual(["1", second.messageId]);
    await x.receive([3, second.messageId, valid]);
    expect(x.sent(2).at(-1)?.[1]).toBe(again[0]!.messageId);
    await x.receive([3, again[0]!.messageId, valid]);
    expect(x.ends()).toHaveLength(1);
  });

  it("is told by the endpoint before the end of the session", async () => {
    const station = createStation({ offers: [offer16] });
    const told: EndpointEvent[] = [];
    onEvent(station, "unanswered-call", (event) => void told.push(event));
    onEvent(station, "session-ended", (event) => void told.push(event));
    const link = createMemoryLink();
    const csms = createCsms({ offers: [offer16] });
    const connection = unwrap(connectMemory(station, csms, { link, identity: "CP1" }));
    submit(connection.station, "Heartbeat", {});
    link.disconnect();
    await turn();
    expect(told).toMatchObject([
      { type: "unanswered-call", action: "Heartbeat", identity: "CP1", reason: "closed" },
      { type: "session-ended" },
    ]);
  });
});
