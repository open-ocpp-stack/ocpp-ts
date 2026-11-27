// The handlers that outlive their connection, across the reconnections of a station.
import { describe, expect, it } from "vite-plus/test";
import { call, createCsms, createStation, onCall, onEvent, onSend, send } from "../src/index.js";
import type { HandlerLimits, SessionEvent } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { createOrphans } from "../src/rpc/orphans.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { deferred, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred } from "./rpc-integration-pair.js";
import { stream, streamed } from "./handler-peer.js";
import { offer16, offer21, untyped, unwrap } from "./session-peer.js";

watchRejections();

const heartbeat = { currentTime: "2026-01-01T00:00:00Z" } as const;
const refused = { ok: false, error: expect.objectContaining({ code: "GenericError" }) };

/** A CSMS whose Heartbeat handlers never end unless the test ends them. */
function csmsWith(handlers: HandlerLimits, offer: typeof offer16 | typeof offer21 = offer16) {
  const time = createVirtualTime();
  const ports = { clock: time.clock, scheduler: time.scheduler };
  const station = createStation({ offers: [offer], ...ports });
  const csms = createCsms({ offers: [offer], ...ports, handlers });
  /** The handlers that started, by station identity. */
  const runs: { readonly identity: string; readonly run: Deferred; ended: boolean }[] = [];
  const overloads: Extract<SessionEvent, { type: "overload" }>[] = [];
  /** The handlers that started and have not ended. */
  const live = () => runs.filter(({ ended }) => !ended).length;
  /** Ends the handler that started `n`th. */
  async function end(n: number) {
    runs[n]!.run.resolve(undefined);
    await time.advance(0);
  }

  /**
   * Connects `identity`, sends a Heartbeat, lets `ms` pass, then disconnects.
   * Gives its reply: a refusal, or the end of the connection.
   */
  async function visit(identity: string, ms = 0) {
    const link = createMemoryLink({ scheduler: time.scheduler });
    const sessions = unwrap(connectMemory(station, csms, { link, identity }));
    // Heartbeat has the same shapes in 1.6 and 2.1.
    untyped(onCall, sessions.csms, "Heartbeat", async () => {
      const started = { identity, run: deferred(), ended: false };
      runs.push(started);
      await started.run.promise;
      started.ended = true;
      return heartbeat;
    });
    onEvent(sessions.csms, "overload", (event) => void overloads.push(event));
    const reply = untyped(call, sessions.station, "Heartbeat", {}) as ReturnType<typeof call>;
    await time.advance(ms);
    link.disconnect();
    await time.advance(0);
    return reply;
  }

  /**
   * Connects `identity` `count` times at once, sends a Heartbeat on each
   * connection, then disconnects them all. Gives their replies.
   */
  async function crowd(identity: string, count: number) {
    const links = [];
    const replies = [];
    for (let n = 0; n < count; n++) {
      const link = createMemoryLink({ scheduler: time.scheduler });
      const sessions = unwrap(connectMemory(station, csms, { link, identity }));
      untyped(onCall, sessions.csms, "Heartbeat", async () => {
        const started = { identity, run: deferred(), ended: false };
        runs.push(started);
        await started.run.promise;
        started.ended = true;
        return heartbeat;
      });
      onEvent(sessions.csms, "overload", (event) => void overloads.push(event));
      replies.push(untyped(call, sessions.station, "Heartbeat", {}) as ReturnType<typeof call>);
      await time.advance(0);
      links.push(link);
    }
    for (const link of links) link.disconnect();
    await time.advance(0);
    return Promise.all(replies);
  }

  /** The SENDs that a handler took. */
  let streams = 0;
  /** Connects `identity` on 2.1, sends a SEND, then disconnects. */
  async function stream21(identity: string) {
    const link = createMemoryLink({ scheduler: time.scheduler });
    const sessions = unwrap(connectMemory(station, csms, { link, identity }));
    untyped(onSend, sessions.csms, stream, () => void streams++);
    onEvent(sessions.csms, "overload", (event) => void overloads.push(event));
    await untyped(send, sessions.station, stream, streamed);
    await time.advance(0);
    link.disconnect();
    await time.advance(0);
  }

  return { time, runs, overloads, live, end, visit, crowd, stream21, streams: () => streams };
}

describe("the handlers that outlive their connection", () => {
  it("stay bounded for a station that reconnects in a loop", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 3, deadlineMs: null });
    for (let n = 0; n < 10; n++) await csms.visit("loop");
    // Three connections leave three handlers: from then on every CALL is refused.
    expect(csms.live()).toBe(3);
    expect(csms.overloads).toHaveLength(7);
    expect(csms.overloads[0]).toMatchObject({
      type: "overload",
      action: "Heartbeat",
      bound: "orphaned-per-identity",
    });
  });

  it("refuses the CALLs of a new connection with GenericError", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 1, deadlineMs: null });
    await csms.visit("one");
    expect(await csms.visit("one")).toEqual(refused);
    expect(csms.live()).toBe(1);
  });

  it("drops the SENDs of a new connection", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 1, deadlineMs: null }, offer21);
    await csms.stream21("one");
    expect(csms.streams()).toBe(1);
    await csms.visit("one");
    await csms.stream21("one");
    expect(csms.streams()).toBe(1);
    expect(csms.overloads).toEqual([
      expect.objectContaining({
        messageType: 6,
        action: "NotifyPeriodicEventStream",
        bound: "orphaned-per-identity",
      }),
    ]);
  });

  it("frees a slot when a handler finally ends", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 2, deadlineMs: null });
    for (let n = 0; n < 3; n++) await csms.visit("freed");
    expect(csms.runs).toHaveLength(2);
    await csms.end(0);
    await csms.visit("freed");
    expect(csms.runs).toHaveLength(3);
    expect(csms.live()).toBe(2);
  });

  it("does not refuse another identity for the bound of one", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 1, deadlineMs: null });
    await csms.visit("first");
    await csms.visit("first");
    await csms.visit("second");
    expect(csms.runs.map(({ identity }) => identity)).toEqual(["first", "second"]);
  });

  it("refuses every identity at the bound of the endpoint", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 8, maxOrphaned: 2, deadlineMs: null });
    await csms.visit("first");
    await csms.visit("second");
    expect(await csms.visit("third")).toEqual(refused);
    expect(csms.overloads).toEqual([expect.objectContaining({ bound: "orphaned" })]);
    await csms.end(0);
    await csms.visit("third");
    expect(csms.runs.map(({ identity }) => identity)).toEqual(["first", "second", "third"]);
  });

  it("keeps the sessions of one identity open at once from taking the bound of the endpoint", async () => {
    const csms = csmsWith({
      maxInFlight: 1,
      maxOverdue: 1,
      maxOrphanedPerIdentity: 2,
      maxOrphaned: 4,
      deadlineMs: null,
    });
    const replies = await csms.crowd("flood", 6);
    await csms.visit("healthy");
    // The handlers that run in the other sessions of the identity count against its bound.
    expect(csms.runs.map(({ identity }) => identity)).toEqual(["flood", "flood", "healthy"]);
    expect(replies.slice(2)).toEqual(Array.from({ length: 4 }, () => refused));
    expect(csms.overloads.map(({ bound }) => bound)).toEqual(
      Array.from({ length: 4 }, () => "orphaned-per-identity"),
    );
  });

  it("counts the handlers that passed their deadline before the end", async () => {
    const csms = csmsWith({ maxOrphanedPerIdentity: 1, deadlineMs: 10 });
    await csms.visit("late", 20);
    expect(await csms.visit("late")).toEqual(refused);
  });
});

describe("the count of orphaned handlers", () => {
  it("releases each handler once", () => {
    const orphansOf = createOrphans({ maxOrphanedPerIdentity: 1, maxOrphaned: 2 });
    const [a, b] = [orphansOf("a"), orphansOf("b")];
    const held = a.hold();
    held.orphan();
    held.orphan();
    expect([a.full(0), b.full(0)]).toEqual(["orphaned-per-identity", undefined]);
    b.hold().orphan();
    expect(b.full(0)).toBe("orphaned-per-identity");
    held.release();
    held.release();
    expect([a.full(0), orphansOf("c").full(0)]).toEqual([undefined, undefined]);
  });

  it("counts the running handlers of the other sessions of an identity", () => {
    const orphansOf = createOrphans({ maxOrphanedPerIdentity: 2, maxOrphaned: 1 });
    const [a, b] = [orphansOf("a"), orphansOf("b")];
    const running = [a.hold(), a.hold()];
    // Those of the asking session do not count: its own bounds hold them.
    expect(a.full(2)).toBeUndefined();
    expect(a.full(1)).toBeUndefined();
    expect(a.full(0)).toBe("orphaned-per-identity");
    // Running handlers are not orphaned: the endpoint does not count them.
    expect(b.full(0)).toBeUndefined();
    running[0]!.orphan();
    expect(b.full(0)).toBe("orphaned");
    running[0]!.release();
    running[1]!.release();
    expect([a.full(0), b.full(0)]).toEqual([undefined, undefined]);
  });

  it("forgets a handler released before its connection ended", () => {
    const orphansOf = createOrphans({ maxOrphanedPerIdentity: 1, maxOrphaned: 1 });
    const held = orphansOf("a").hold();
    held.release();
    held.orphan();
    expect(orphansOf("a").full(0)).toBeUndefined();
  });
});
