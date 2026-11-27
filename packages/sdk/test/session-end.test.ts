// What the end of its connection does to a session, over a transport of the tests.
import { getEventListeners } from "node:events";
import { describe, expect, it, vi } from "vite-plus/test";
import { onCall, onEvent, onSend, send, submit } from "../src/index.js";
import type {
  CallOptions,
  Operation,
  Role,
  SessionEvent,
  TransportListener,
} from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { deferred, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred } from "./rpc-integration-pair.js";
import { openPeer, reported, untyped } from "./session-peer.js";

watchRejections();

const cause = new Error("cable cut");
const failed = (error: object) => ({ ok: false, error });
const closed = failed({ kind: "closed", cause });
const unknown = failed({ kind: "outcome-unknown", reason: "closed", cause });
const request = { vendorId: "End" };
const accepted = { status: "Accepted" };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "1" }] };
const streaming = "NotifyPeriodicEventStream";

type Frame = readonly [type: number, messageId: string, ...rest: unknown[]];

interface Settings {
  /** Whether the test ends the writes itself. */
  readonly held?: boolean;
  /** Called by the transport while it takes a text. */
  readonly during?: () => void;
  readonly onSubscribe?: (listener: TransportListener) => void;
}

/** A 2.1 session, which may send a SEND when it is a station. */
function opened(role: Role, settings: Settings = {}) {
  const time = createVirtualTime();
  const writes: (Deferred & { readonly frame: Frame })[] = [];
  const write = async (raw: string): Promise<void> => {
    const held = deferred();
    writes.push({ ...held, frame: JSON.parse(raw) as Frame });
    settings.during?.();
    if (settings.held) await held.promise;
  };
  const { onSubscribe } = settings;
  const { session, listener } = openPeer("2.1", role, write, {
    clock: time.clock,
    scheduler: time.scheduler,
    ...(onSubscribe && { onSubscribe }),
  });
  const events: ReturnType<typeof reported>[] = [];
  const listen = (handler: (event: SessionEvent) => void): void => {
    for (const type of ["frame", "late-response", "handler-error", "write-failure"] as const) {
      onEvent(session, type, handler);
    }
    for (const type of ["invalid-payload", "receive-error", "refused-frame"] as const) {
      onEvent(session, type, handler);
    }
  };
  listen((event) => void events.push(reported(event)));
  return {
    time,
    writes,
    session,
    events,
    listen,
    close: () => listener.closed(cause),
    closeWith: (other?: unknown) => listener.closed(other),
    receive: (frame: unknown) => listener.message(JSON.stringify(frame)),
    settle: () => time.advance(0),
    submit: (options?: CallOptions, payload: unknown = request) =>
      untyped(submit, session, "DataTransfer", payload, options) as Operation<unknown>,
    send: () => untyped(send, session, streaming, stream) as Promise<unknown>,
    handle: (handler: () => unknown) => untyped(onCall, session, "DataTransfer", handler),
  };
}
const incoming = (messageId: string) => [2, messageId, "DataTransfer", request];
const writeFailure = (messageId: string, messageType = 3) => ({
  type: "write-failure",
  messageType,
  messageId,
});

describe.each(["station", "csms"] as const)("a %s whose connection ended", (role) => {
  it("sends nothing, and says why", async () => {
    const x = opened(role);
    x.close();
    const operation = x.submit();
    expect(operation.state).toBe("failed");
    expect(operation.messageId).not.toBe("");
    operation.cancel("too late");
    expect(await operation.outcome).toEqual(closed);
    const aborted = x.submit({ signal: AbortSignal.abort() });
    expect(await aborted.outcome).toEqual(closed);
    if (role === "station") expect(await x.send()).toEqual(closed);
    await x.settle();
    expect([x.writes, x.events, x.time.pending]).toEqual([[], [], 0]);
  });

  it("still refuses what it would never have sent", async () => {
    const x = opened(role);
    x.close();
    const refused = [x.submit({}, {}), untyped(submit, x.session, "Nothing", {})];
    const outcomes = await Promise.all(
      (refused as Operation<unknown>[]).map(({ outcome }) => outcome),
    );
    expect(outcomes).toMatchObject([
      failed({ kind: "invalid-payload" }),
      failed({ kind: "unsupported-action" }),
    ]);
    expect(() => x.submit({ deadlines: { totalMs: -1 } })).toThrow(RangeError);
  });

  it("ignores what its channel still brings", async () => {
    const x = opened(role);
    const handler = vi.fn(() => accepted);
    x.handle(handler);
    const operation = x.submit();
    await x.settle();
    x.close();
    expect(await operation.outcome).toEqual(unknown);
    const { length } = x.events;
    x.receive([3, operation.messageId, accepted]);
    x.receive([4, operation.messageId, "InternalError", "", {}]);
    x.receive([3, "another", accepted]);
    x.receive(incoming("a"));
    x.receive([2, "b", "Nothing", {}]);
    x.receive([2, "c", "DataTransfer", []]);
    x.receive([6, "d", streaming, stream]);
    x.receive("no frame");
    await x.settle();
    expect(handler).not.toHaveBeenCalled();
    expect(x.events.slice(length)).toEqual([]);
    expect([x.writes.length, operation.state]).toEqual([1, "outcome-unknown"]);
  });

  it("takes handlers and listeners, to no effect", () => {
    const x = opened(role);
    x.close();
    const handler = vi.fn(() => accepted);
    const off = x.handle(handler) as () => void;
    x.listen(() => expect.unreachable());
    x.receive(incoming("a"));
    off();
    expect(handler).not.toHaveBeenCalled();
  });

  it("ends once", async () => {
    const x = opened(role, { held: true });
    const [writing, queued] = [x.submit(), x.submit()];
    x.close();
    x.closeWith("again");
    x.closeWith();
    expect(await writing.outcome).toEqual(unknown);
    expect(await queued.outcome).toEqual(closed);
    expect(await x.submit().outcome).toEqual(closed);
    expect(x.time.pending).toBe(0);
  });

  it("says so when the channel had ended before it was open", async () => {
    const x = opened(role, { onSubscribe: ({ closed: end }) => end(cause) });
    expect(await x.submit().outcome).toEqual(closed);
    x.receive(incoming("a"));
    await x.settle();
    expect([x.writes, x.events, x.time.pending]).toEqual([[], [], 0]);
  });

  it("settles each of what it was sending, at once", async () => {
    const x = opened(role, { held: true });
    const answer = deferred();
    x.handle(() => answer.promise);
    const { signal } = new AbortController();
    const canceled = x.submit({ signal });
    x.writes[0]!.resolve(undefined);
    await x.settle();
    canceled.cancel("bored");
    const queued = [x.submit({ signal, deadlines: { totalMs: 50 } }), x.submit()];
    const sends = role === "station" ? [x.send(), x.send()] : [];
    x.receive(incoming("handled"));
    for (const id of ["b", "c"]) x.receive([2, id, "Nothing", {}]);
    await x.settle();
    // The response of the canceled CALL, what each of the others waits for, and the handler.
    expect(x.time.pending).toBe(1 + 3 + sends.length + 2 + 1);
    x.close();
    expect(x.time.pending).toBe(0);
    expect(getEventListeners(signal, "abort")).toEqual([]);
    expect(queued.map(({ state }) => state)).toEqual(["failed", "failed"]);
    expect(await Promise.all(queued.map(({ outcome }) => outcome))).toEqual([closed, closed]);
    expect(await canceled.outcome).toEqual(
      failed({ kind: "outcome-unknown", reason: "canceled", cause: "bored" }),
    );
    expect(await Promise.all(sends)).toEqual(sends.length > 0 ? [unknown, closed] : []);
    answer.resolve(accepted);
    await x.settle();
    expect(x.events.filter(({ type }) => type !== "frame")).toEqual([
      writeFailure("b", 4),
      writeFailure("c", 4),
    ]);
    // Nothing but the first CALL and the text that had the transport.
    expect(x.writes).toHaveLength(2);
  });

  it("settles the CALL it was awaiting the reply of", async () => {
    const x = opened(role);
    const [awaiting, queued] = [x.submit(), x.submit()];
    await x.settle();
    expect(awaiting.state).toBe("awaiting-response");
    x.close();
    expect([awaiting.state, queued.state]).toEqual(["outcome-unknown", "failed"]);
    expect([await awaiting.outcome, await queued.outcome]).toEqual([unknown, closed]);
    expect(x.time.pending).toBe(0);
  });

  it.each(["resolves", "rejects"])("ignores the end of a write that %s later", async (how) => {
    const x = opened(role, { held: true });
    const first = x.submit();
    const second = x.submit();
    if (how === "resolves") first.cancel();
    const state = how === "resolves" ? "canceled" : "closed";
    x.close();
    const outcome = await first.outcome;
    expect(outcome).toMatchObject(failed({ kind: "outcome-unknown", reason: state }));
    const [held] = x.writes;
    if (how === "resolves") held!.resolve(undefined);
    else held!.reject(new Error("gone"));
    await x.settle();
    expect([first.state, second.state]).toEqual(["outcome-unknown", "failed"]);
    expect(await first.outcome).toBe(outcome);
    // The transport took the text: the event says so.
    expect(x.events.map(({ type }) => type)).toEqual(how === "resolves" ? ["frame"] : []);
    expect([x.writes.length, x.time.pending]).toEqual([1, 0]);
  });

  it.each(["resolves", "rejects"])("ignores the end of a reply that %s later", async (how) => {
    const x = opened(role, { held: true });
    x.receive([2, "a", "Nothing", {}]);
    await x.settle();
    x.close();
    const [held] = x.writes;
    if (how === "resolves") held!.resolve(undefined);
    else held!.reject(new Error("gone"));
    await x.settle();
    expect(x.events.filter(({ type }) => type === "write-failure")).toEqual([writeFailure("a", 4)]);
    expect(x.time.pending).toBe(0);
  });

  it("hands over nothing of a handler that was running", async () => {
    const x = opened(role);
    const answers = [deferred(), deferred()];
    const [given, refused] = answers;
    let next = 0;
    x.handle(() => answers[next++]!.promise);
    x.receive(incoming("a"));
    x.receive(incoming("b"));
    x.close();
    given!.resolve(accepted);
    await x.settle();
    const faults = () => x.events.filter(({ type }) => type !== "frame");
    expect(faults()).toEqual([]);
    refused!.reject(new Error("no"));
    await x.settle();
    expect(faults()).toEqual([]);
    expect([x.writes, x.time.pending]).toEqual([[], 0]);
  });
});

describe.each(["station", "csms"] as const)("a connection of a %s that ends", (role) => {
  it("while the transport takes a text leaves its outcome unknown", async () => {
    const x = opened(role, { during: () => x.close() });
    const operation = x.submit();
    const next = x.submit();
    expect([operation.state, next.state]).toEqual(["outcome-unknown", "failed"]);
    await x.settle();
    expect([await operation.outcome, await next.outcome]).toEqual([unknown, closed]);
    expect([x.writes.length, x.time.pending]).toEqual([1, 0]);
  });

  it("from the event of a text that was written", async () => {
    const x = opened(role);
    x.listen(({ type }) => type === "frame" && x.close());
    const operations = [x.submit(), x.submit()];
    await x.settle();
    const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
    expect(outcomes).toEqual([unknown, closed]);
    expect([x.writes.length, x.events.length, x.time.pending]).toEqual([1, 1, 0]);
  });

  it("from the event of its reply ignores no more than what follows", async () => {
    const x = opened(role);
    const [operation, queued] = [x.submit(), x.submit()];
    await x.settle();
    x.listen(({ type }) => type === "frame" && x.close());
    x.receive([3, operation.messageId, accepted]);
    x.receive([3, operation.messageId, accepted]);
    await x.settle();
    // Read once it had ended: the CALL is settled, and its reply tells nothing more.
    expect([await operation.outcome, await queued.outcome]).toEqual([unknown, closed]);
    expect(x.events.map(({ type }) => type)).toEqual(["frame", "frame"]);
    expect([x.writes.length, x.time.pending]).toEqual([1, 0]);
  });

  // #166 (d), reproduced: a `late-response` followed the end.
  it("from the refused frame of its reply tells no late response", async () => {
    const x = opened(role);
    const operation = x.submit();
    await x.settle();
    x.listen(({ type }) => type === "refused-frame" && x.close());
    x.receive([3, operation.messageId]);
    await x.settle();
    expect(await operation.outcome).toEqual(unknown);
    expect(x.events.map(({ type }) => type)).toEqual(["frame", "refused-frame"]);
    expect([x.writes.length, x.time.pending]).toEqual([1, 0]);
  });

  it("from the event of a CALL that it was brought", async () => {
    const x = opened(role);
    x.handle(() => accepted);
    x.listen(({ type }) => type === "frame" && x.close());
    x.receive(incoming("a"));
    await x.settle();
    expect(x.events.map(({ type }) => type)).toEqual(["frame"]);
    expect([x.writes, x.time.pending]).toEqual([[], 0]);
  });

  it.each(["cancel", "abort"])("after a listener asked for a %s", async (how) => {
    const x = opened(role);
    const controller = new AbortController();
    const first = x.submit({ signal: controller.signal });
    const queued = x.submit({ signal: controller.signal });
    x.listen(() => {
      if (how === "abort") controller.abort("bored");
      else for (const { cancel } of [first, queued]) cancel("bored");
      x.close();
    });
    await x.settle();
    const canceled = { kind: "canceled", cause: "bored" };
    const gone = { kind: "outcome-unknown", reason: "canceled", cause: "bored" };
    expect([await first.outcome, await queued.outcome]).toEqual([failed(gone), failed(canceled)]);
    expect([x.writes.length, x.events.length, x.time.pending]).toEqual([1, 1, 0]);
  });

  it("from a listener of the signal of a CALL", async () => {
    const x = opened(role);
    const controller = new AbortController();
    controller.signal.addEventListener("abort", () => x.close());
    const operations = [1, 2].map(() => x.submit({ signal: controller.signal }));
    await x.settle();
    controller.abort("bored");
    const outcomes = await Promise.all(operations.map(({ outcome }) => outcome));
    expect(outcomes).toEqual([unknown, closed]);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
    expect(x.time.pending).toBe(0);
  });

  it("from its event of a failure to write", async () => {
    const x = opened(role, { held: true });
    x.listen(({ type }) => type === "write-failure" && x.close());
    for (const id of ["a", "b"]) x.receive([2, id, "Nothing", {}]);
    const queued = x.submit();
    await x.settle();
    x.writes[0]!.reject(new Error("gone"));
    await x.settle();
    const kinds = x.events.filter(({ type }) => type === "write-failure");
    expect(kinds).toEqual([writeFailure("a", 4), writeFailure("b", 4)]);
    expect(await queued.outcome).toEqual(closed);
    expect(x.time.pending).toBe(0);
  });
});

it("a handler of SENDs is not told what comes after the end", async () => {
  const { session, listener } = openPeer("2.1", "csms", async () => {});
  const handler = vi.fn();
  onSend(session, streaming, handler);
  const frame = JSON.stringify([6, "a", streaming, stream]);
  listener.message(frame);
  listener.closed();
  listener.message(frame);
  expect(handler).toHaveBeenCalledTimes(1);
});
