// The `queue-full` event: an outgoing message that the queue of its session
// refuses for one of its bounds. Its operation ends as `queue-full`, as before.
import { describe, expect, it } from "vite-plus/test";

import {
  call,
  callResultError,
  createCsms,
  createStation,
  onCall,
  onEvent,
  send,
} from "../src/index.js";
import type { EndpointEvent, SessionEvent } from "../src/index.js";
import { connectMemory } from "../src/transports/memory.js";
import { open } from "./call-result-error-peer.js";
import { at, watchRejections } from "./rpc-integration-pair.js";
import { offer16, reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

/** `open` of 2.1, whose writes never end when `hold` is set. */
function opened(limits: { maxMessages?: number; maxBytes?: number }, hold = true) {
  const x = open("2.1", "station", {
    ...(hold && { write: () => new Promise<void>(() => {}) }),
    limits,
  });
  const refused = () => x.all.filter(({ type }) => type === "queue-full").map(reported);
  return { ...x, refused };
}

const periodic = { id: 3, pending: 0, basetime: at, data: [{ t: 0, v: "10" }] };

describe("the queue-full event", () => {
  it("tells a CALL refused because the messages bound is full", async () => {
    // The first one is being written, the second waits, the third has no room.
    const x = opened({ maxMessages: 1 });
    x.submit();
    x.submit();
    const third = x.submit();
    await expect(third.outcome).resolves.toStrictEqual({
      ok: false,
      error: { kind: "queue-full" },
    });
    expect(x.refused()).toStrictEqual([
      {
        type: "queue-full",
        messageType: 2,
        messageId: third.messageId,
        action: "Heartbeat",
        bound: "messages",
      },
    ]);
    const event = x.all.find(({ type }) => type === "queue-full");
    expect(Object.isFrozen(event)).toBe(true);
  });

  it("tells a CALL refused because its text exceeds the bytes bound", async () => {
    const x = opened({ maxBytes: 8 }, false);
    const operation = x.submit();
    await expect(operation.outcome).resolves.toStrictEqual({
      ok: false,
      error: { kind: "queue-full" },
    });
    expect(x.refused()).toStrictEqual([
      {
        type: "queue-full",
        messageType: 2,
        messageId: operation.messageId,
        action: "Heartbeat",
        bound: "bytes",
      },
    ]);
    expect(x.written).toEqual([]);
  });

  it("tells a CALL refused because the bytes bound is full", async () => {
    const x = opened({ maxBytes: 30 });
    x.submit();
    x.submit();
    const third = x.submit();
    await expect(third.outcome).resolves.toMatchObject({
      ok: false,
      error: { kind: "queue-full" },
    });
    expect(x.refused()).toMatchObject([{ messageId: third.messageId, bound: "bytes" }]);
  });

  it("tells the bytes bound when both bounds are full", async () => {
    // The second one waits, which fills `maxMessages`; with the third, the bytes
    // that wait would exceed `maxBytes` too.
    const x = opened({ maxMessages: 1, maxBytes: 30 });
    x.submit();
    x.submit();
    const third = x.submit();
    await expect(third.outcome).resolves.toMatchObject({
      ok: false,
      error: { kind: "queue-full" },
    });
    expect(x.refused()).toMatchObject([{ messageId: third.messageId, bound: "bytes" }]);
  });

  it("tells a SEND refused, whose result is unchanged", async () => {
    const x = opened({ maxBytes: 8 }, false);
    const sent = untyped(send, x.session, "NotifyPeriodicEventStream", periodic);
    await expect(sent).resolves.toStrictEqual({ ok: false, error: { kind: "queue-full" } });
    const [event] = x.refused();
    expect(event).toStrictEqual({
      type: "queue-full",
      messageType: 6,
      messageId: expect.any(String),
      action: "NotifyPeriodicEventStream",
      bound: "bytes",
    });
  });

  it("tells a reply refused, which the peer then never gets", async () => {
    // The reply to c-1 is being written, that to c-2 waits, that to c-3 has no room.
    const x = opened({ maxMessages: 1 });
    x.handle(() => ({ status: "Accepted" }));
    await x.receive(
      [2, "c-1", "Reset", { type: "Immediate" }],
      [2, "c-2", "Reset", { type: "Immediate" }],
      [2, "c-3", "Reset", { type: "Immediate" }],
    );
    // A reply has no action in the event: the peer's CALL named it.
    expect(x.refused()).toStrictEqual([
      { type: "queue-full", messageType: 3, messageId: "c-3", bound: "messages" },
    ]);
    expect(x.written.map(([, id]) => id)).toEqual(["c-1"]);
    // What the reply's failure told before is told still, after it.
    const types = x.all.map(({ type }) => type);
    expect(types.filter((type) => type === "write-failure")).toHaveLength(1);
    expect(types.indexOf("queue-full")).toBeLessThan(types.indexOf("write-failure"));
  });

  it("tells a CALLERROR of the session refused, which the peer then never gets", async () => {
    // The replies to c-1 and c-2 fill the queue; c-3 has no valid payload. It
    // comes after them, since the session answers it before a handler can.
    const x = opened({ maxMessages: 1 });
    x.handle(() => ({ status: "Accepted" }));
    await x.receive(
      [2, "c-1", "Reset", { type: "Immediate" }],
      [2, "c-2", "Reset", { type: "Immediate" }],
    );
    await x.receive([2, "c-3", "Reset", {}]);
    expect(x.refused()).toStrictEqual([
      { type: "queue-full", messageType: 4, messageId: "c-3", bound: "messages" },
    ]);
    expect(x.written.map(([, id]) => id)).toEqual(["c-1"]);
  });

  it("tells a CALLRESULTERROR refused, which the peer then never gets", async () => {
    // Writes end until CALL "1" has its CALLRESULT; then the reply to c-1 is
    // being written, that to c-2 waits, and the CALLRESULTERROR has no room.
    let hold = false;
    const x = open("2.1", "station", {
      write: () => (hold ? new Promise<void>(() => {}) : Promise.resolve()),
      limits: { maxMessages: 1 },
    });
    const refused = () => x.all.filter(({ type }) => type === "queue-full").map(reported);
    const outcome = x.call();
    await x.receive([3, "1", { currentTime: at }]);
    await expect(outcome).resolves.toMatchObject({ ok: true });
    hold = true;
    x.handle(() => ({ status: "Accepted" }));
    await x.receive(
      [2, "c-1", "Reset", { type: "Immediate" }],
      [2, "c-2", "Reset", { type: "Immediate" }],
    );
    const answered = untyped(callResultError, x.session, "1", "FormatViolation");
    await expect(answered).resolves.toMatchObject({ ok: false, error: { kind: "queue-full" } });
    expect(refused()).toStrictEqual([
      { type: "queue-full", messageType: 5, messageId: "1", bound: "messages" },
    ]);
    expect(x.sent(5)).toEqual([]);
  });

  it("is never emitted for a message taken into the queue", async () => {
    const x = opened({ maxMessages: 1 });
    x.submit();
    x.submit();
    expect(x.refused()).toEqual([]);
  });

  it("reaches the endpoint with the connection it came from", async () => {
    const station = createStation({ offers: [offer16], limits: { maxBytes: 8 } });
    const csms = createCsms({ offers: [offer16] });
    const events: EndpointEvent[] = [];
    for (const type of ["session-opened", "queue-full"] as const) {
      onEvent(station, type, (event: EndpointEvent) => void events.push(event));
    }
    const sessions = unwrap(connectMemory(station, csms, { identity: "CP-1" }));
    onCall(sessions.csms, "Heartbeat", () => ({ currentTime: at }));
    await expect(untyped(call, sessions.station, "Heartbeat", {})).resolves.toMatchObject({
      ok: false,
      error: { kind: "queue-full" },
    });
    const [opening, refused] = events;
    const connectionId =
      opening !== undefined && "connectionId" in opening ? opening.connectionId : undefined;
    expect(connectionId).toEqual(expect.any(String));
    expect(refused).toMatchObject({
      type: "queue-full",
      messageType: 2,
      action: "Heartbeat",
      bound: "bytes",
      connectionId,
      identity: "CP-1",
    });
    expect((refused as SessionEvent & { endpointSequence: number }).endpointSequence).toBe(
      (opening as { endpointSequence: number }).endpointSequence + 1,
    );
  });
});
