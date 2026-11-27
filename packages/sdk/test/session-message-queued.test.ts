// The `message-queued` event: an outgoing message taken into the queue of its
// session, before any write. Its write is the outgoing `frame` event.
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

/** `open` of 2.1, with the `message-queued` events among the others. */
function opened(options?: Parameters<typeof open>[2]) {
  const x = open("2.1", "station", options);
  const queued = () =>
    x.all.filter(
      (event): event is Extract<SessionEvent, { type: "message-queued" }> =>
        event.type === "message-queued",
    );
  /** The events of the outgoing messages, in short and in order. */
  const outgoing = () =>
    x.all.flatMap((event) => {
      if (event.type === "message-queued") {
        return [`queued ${event.messageType} ${event.messageId}`];
      }
      return event.type === "frame" && event.direction === "outgoing"
        ? [`written ${event.messageType} ${event.messageId}`]
        : [];
    });
  return { ...x, queued, outgoing };
}

const periodic = { id: 3, pending: 0, basetime: at, data: [{ t: 0, v: "10" }] };

describe("the message-queued event", () => {
  it("comes before the outgoing frame of a CALL", async () => {
    const x = opened();
    const operation = x.submit();
    await x.receive([3, operation.messageId, { currentTime: at }]);
    expect(x.outgoing()).toEqual([
      `queued 2 ${operation.messageId}`,
      `written 2 ${operation.messageId}`,
    ]);
    expect(reported(x.queued()[0] as SessionEvent)).toStrictEqual({
      type: "message-queued",
      messageType: 2,
      messageId: operation.messageId,
    });
    expect(Object.isFrozen(x.queued()[0])).toBe(true);
  });

  it("comes before the outgoing frame of a SEND", async () => {
    const x = opened();
    const sent = (await untyped(send, x.session, "NotifyPeriodicEventStream", periodic)) as {
      readonly value: { readonly messageId: string };
    };
    const id = sent.value.messageId;
    expect(x.outgoing()).toEqual([`queued 6 ${id}`, `written 6 ${id}`]);
  });

  it("comes before the outgoing frame of each reply: CALLRESULT, CALLERROR, CALLRESULTERROR", async () => {
    const x = opened();
    x.handle(() => ({ status: "Accepted" }));
    await x.receive([2, "c-1", "Reset", { type: "Immediate" }]);
    await x.receive([2, "c-2", "NoSuchAction", {}]);
    const outcome = x.call();
    const [, id] = x.written.at(-1) as readonly [number, string];
    await x.receive([3, id, { currentTime: at }]);
    await outcome;
    await untyped(callResultError, x.session, id, "FormatViolation");
    expect(x.outgoing()).toEqual([
      "queued 3 c-1",
      "written 3 c-1",
      "queued 4 c-2",
      "written 4 c-2",
      `queued 2 ${id}`,
      `written 2 ${id}`,
      `queued 5 ${id}`,
      `written 5 ${id}`,
    ]);
  });

  it("is never emitted for a message refused before the queue", async () => {
    const invalid = opened();
    const refused = untyped(send, invalid.session, "NotifyPeriodicEventStream", { id: "x" });
    await expect(refused).resolves.toMatchObject({ ok: false, error: { kind: "invalid-payload" } });

    // The write of the first one never ends: the second waits, and the third has no room.
    const full = opened({ write: () => new Promise(() => {}), limits: { maxMessages: 1 } });
    full.submit();
    full.submit();
    const third = full.submit();
    await expect(third.outcome).resolves.toMatchObject({
      ok: false,
      error: { kind: "queue-full" },
    });

    expect(invalid.queued()).toEqual([]);
    expect(full.queued().map(({ messageId }) => messageId)).toHaveLength(2);
    expect(full.queued().map(({ messageId }) => messageId)).not.toContain(third.messageId);
  });

  it("is never emitted once the session has ended", async () => {
    const x = opened();
    x.listener.closed(undefined);
    const operation = x.submit();
    await expect(operation.outcome).resolves.toMatchObject({
      ok: false,
      error: { kind: "closed" },
    });
    await expect(
      untyped(send, x.session, "NotifyPeriodicEventStream", periodic),
    ).resolves.toMatchObject({ ok: false, error: { kind: "closed" } });
    expect(x.queued()).toEqual([]);
  });

  it("reaches the endpoint with the connection it came from", async () => {
    const station = createStation({ offers: [offer16] });
    const csms = createCsms({ offers: [offer16] });
    const events: EndpointEvent[] = [];
    for (const type of ["session-opened", "message-queued", "frame"] as const) {
      onEvent(station, type, (event: EndpointEvent) => void events.push(event));
    }
    const sessions = unwrap(connectMemory(station, csms, { identity: "CP-1" }));
    onCall(sessions.csms, "Heartbeat", () => ({ currentTime: at }));
    await untyped(call, sessions.station, "Heartbeat", {});
    const [opening] = events;
    const connectionId =
      opening !== undefined && "connectionId" in opening ? opening.connectionId : undefined;
    expect(connectionId).toEqual(expect.any(String));
    const queued = events.find(({ type }) => type === "message-queued");
    expect(queued).toMatchObject({
      type: "message-queued",
      messageType: 2,
      connectionId,
      identity: "CP-1",
    });
    const written = events.find(
      (event) => event.type === "frame" && event.direction === "outgoing",
    );
    expect(queued?.sequence).toBeLessThan(written?.sequence as number);
  });
});
