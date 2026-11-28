// The drain of a session (#27), which a transport runs before it closes its
// connection: no new CALL nor SEND of the application, then the wait for what
// is in flight. Over a transport of the tests, on virtual time.
import { describe, expect, it } from "vite-plus/test";
import { onCall, onSend, send, submit } from "../src/index.js";
import type { Role } from "../src/index.js";
import { drainSession } from "../src/rpc/session.js";
import type { NegotiatedSession } from "../src/rpc/session.js";
import { createVirtualTime } from "../src/testing/index.js";
import { deferred } from "./rpc-integration-pair.js";
import { openPeer, untyped } from "./session-peer.js";

const request = { vendorId: "Drain" };
const accepted = { status: "Accepted" };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };

type Frame = readonly [type: number, messageId: string, ...rest: unknown[]];

/** A 2.1 session whose writes complete at once, and whether its drain resolved. */
function opened(role: Role) {
  const time = createVirtualTime();
  const frames: Frame[] = [];
  const { session, listener } = openPeer(
    "2.1",
    role,
    async (raw) => void frames.push(JSON.parse(raw) as Frame),
    { clock: time.clock, scheduler: time.scheduler },
  );
  const flush = () => time.advance(0);
  let drained = false;
  const drain = () => void drainSession(session as NegotiatedSession).then(() => (drained = true));
  return { session, listener, frames, flush, drain, isDrained: () => drained };
}

describe("a draining session", () => {
  it("resolves at once when nothing is in flight", async () => {
    const { flush, drain, isDrained } = opened("station");
    drain();
    await flush();
    expect(isDrained()).toBe(true);
  });

  it("fails a new CALL and a new SEND as after the end, without writing them", async () => {
    const { session, frames, flush, drain } = opened("station");
    drain();
    const operation = untyped(submit, session, "DataTransfer", request) as {
      readonly outcome: Promise<unknown>;
    };
    expect(await operation.outcome).toStrictEqual({
      ok: false,
      error: { kind: "closed", cause: undefined },
    });
    expect(await untyped(send, session, "NotifyPeriodicEventStream", stream)).toStrictEqual({
      ok: false,
      error: { kind: "closed", cause: undefined },
    });
    await flush();
    expect(frames).toStrictEqual([]);
  });

  it("resolves once the CALL in flight has its reply", async () => {
    const { session, listener, frames, flush, drain, isDrained } = opened("station");
    const operation = untyped(submit, session, "DataTransfer", request) as {
      readonly outcome: Promise<unknown>;
    };
    await flush();
    expect(frames).toHaveLength(1);
    drain();
    await flush();
    expect(isDrained()).toBe(false);
    listener.message(JSON.stringify([3, frames[0]?.[1], accepted]));
    expect(await operation.outcome).toMatchObject({ ok: true });
    await flush();
    expect(isDrained()).toBe(true);
  });

  it("handles a CALL that comes meanwhile, and resolves once every reply is written", async () => {
    const { session, listener, frames, flush, drain, isDrained } = opened("csms");
    const handled = [deferred(), deferred()];
    untyped(onCall, session, "DataTransfer", async (given: { readonly vendorId: string }) => {
      await handled[given.vendorId === "first" ? 0 : 1]?.promise;
      return accepted;
    });
    listener.message(JSON.stringify([2, "a", "DataTransfer", { vendorId: "first" }]));
    await flush();
    drain();
    listener.message(JSON.stringify([2, "b", "DataTransfer", { vendorId: "second" }]));
    await flush();
    handled[0]?.resolve(undefined);
    await flush();
    expect(frames).toStrictEqual([[3, "a", accepted]]);
    expect(isDrained()).toBe(false);
    handled[1]?.resolve(undefined);
    await flush();
    expect(frames).toStrictEqual([
      [3, "a", accepted],
      [3, "b", accepted],
    ]);
    expect(isDrained()).toBe(true);
  });

  it("resolves once a SEND handler in flight has ended", async () => {
    const { session, listener, flush, drain, isDrained } = opened("csms");
    const handled = deferred();
    untyped(onSend, session, "NotifyPeriodicEventStream", () => handled.promise);
    listener.message(JSON.stringify([6, "in", "NotifyPeriodicEventStream", stream]));
    await flush();
    drain();
    await flush();
    expect(isDrained()).toBe(false);
    handled.resolve(undefined);
    await flush();
    expect(isDrained()).toBe(true);
  });

  it("resolves at the end of the connection, whatever is in flight", async () => {
    const { session, listener, flush, drain, isDrained } = opened("station");
    untyped(submit, session, "DataTransfer", request);
    await flush();
    drain();
    await flush();
    expect(isDrained()).toBe(false);
    listener.closed(undefined);
    await flush();
    expect(isDrained()).toBe(true);
  });
});
