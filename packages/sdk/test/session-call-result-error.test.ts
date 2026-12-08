// The CALLRESULTERROR that answers an invalid CALLRESULT (P2-21 FR.06), T64.
import { describe, expect, it } from "vite-plus/test";
import { createCsms, createStation, onEvent, send, submit } from "../src/index.js";
import type { Operation, SessionEvent } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame } from "../src/transports/memory.js";
import {
  everywhere,
  exchanges,
  offerAnswering,
  offers,
  open,
  roles,
} from "./call-result-error-peer.js";
import { connect, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Edition } from "./rpc-integration-pair.js";
import { countingIds, reported, untyped, unwrap } from "./session-peer.js";

watchRejections();

const resultError = (code: string, id = "1") => [5, id, code, "", {}];
const invalid = { ok: false, error: expect.objectContaining({ kind: "invalid-response" }) };
/** Delivers no CALL. A loop fails the test and does not hang it. */
const unanswered = ({ raw, index }: MemoryFrame): MemoryDelivery => ({
  kind: raw.startsWith("[2") || index > 20 ? "drop" : "deliver",
});
const throwing = (version: Edition) =>
  offerAnswering(version, () => {
    throw new Error("validator failure");
  });

/** What makes a CALLRESULT invalid, and the code of 2.1 that says so. */
const faults: readonly (readonly [
  string,
  (id: string, response: object) => readonly unknown[],
  string,
])[] = [
  ["without a required field", (id) => [3, id, {}], "OccurrenceConstraintViolation"],
  [
    "with a field of another type",
    (id, response) => [3, id, retyped(response)],
    "TypeConstraintViolation",
  ],
  ["with a field of none", (id, response) => [3, id, { ...response, extra: 1 }], "ProtocolError"],
  ["of null", (id) => [3, id, null], "ProtocolError"],
  ["of an array", (id) => [3, id, []], "ProtocolError"],
  ["of a scalar", (id) => [3, id, 1], "ProtocolError"],
  ["without a payload", (id) => [3, id], "RpcFrameworkError"],
  ["with two payloads", (id, response) => [3, id, response, {}], "RpcFrameworkError"],
];
const [missing, , , , refused] = faults.map(([, frame]) => frame) as [
  Frame,
  Frame,
  Frame,
  Frame,
  Frame,
];
type Frame = (typeof faults)[number][1];

function retyped(response: object) {
  return Object.fromEntries(Object.keys(response).map((key) => [key, 1]));
}

describe.each(everywhere)("on $version, a $role", ({ version, role, answers }) => {
  const { action, response } = exchanges[role](version);
  const expected = (code: string, id?: string) => (answers ? [resultError(code, id)] : []);

  it.each(faults)("answers the CALLRESULT %s of its CALL on 2.1 only", async (_, frame, code) => {
    const x = open(version, role);
    const outcome = x.call();
    await x.receive(frame("1", response));
    await expect(outcome).resolves.toEqual(invalid);
    expect(x.written.slice(1)).toEqual(expected(code));
    // Nor once more.
    await x.receive(frame("1", response));
    expect(x.written).toHaveLength(answers ? 2 : 1);
    // Nor is one made that the codec of another edition refuses.
    expect(x.trace()).not.toContain("receive-error");
  });

  it("answers a CALLRESULT that it cannot check with InternalError", async () => {
    const x = open(version, role, { offer: throwing(version) });
    const outcome = x.call();
    await x.receive([3, "1", response]);
    await expect(outcome).resolves.toEqual(invalid);
    expect(x.written.slice(1)).toEqual(expected("InternalError"));
    expect(x.faults()).toEqual([{ type: "invalid-response", messageId: "1", action }]);
  });

  it("answers no valid CALLRESULT", async () => {
    const x = open(version, role);
    const outcome = x.call();
    await x.receive([3, "1", response]);
    await expect(outcome).resolves.toEqual({ ok: true, value: response });
    expect(x.written).toHaveLength(1);
  });

  it.each([
    ["valid", [4, "1", "InternalError", "", {}]],
    ["refused", [4, "1", "InternalError"]],
  ])("answers no %s CALLERROR", async (_, frame) => {
    const x = open(version, role);
    const outcome = x.call();
    await x.receive(frame);
    await expect(outcome).resolves.toMatchObject({ ok: false });
    expect(x.written).toHaveLength(1);
  });

  it("answers a late one on 2.1 only, which settles nothing", async () => {
    const x = open(version, role, { deadlines: { responseMs: 1000 } });
    const late = x.submit();
    await x.time.advance(1000);
    const next = x.call();
    await x.receive(missing("1", response));
    expect(x.written.slice(2)).toEqual(expected("OccurrenceConstraintViolation"));
    expect(x.faults()).toEqual([
      { type: "late-response", messageType: 3, messageId: "1", action, reply: "late" },
    ]);
    expect(late.state).toBe("outcome-unknown");
    await x.receive([3, "2", response]);
    await expect(next).resolves.toEqual({ ok: true, value: response });
  });

  it("leaves an unreadable id to its own rule", async () => {
    const x = open(version, role);
    const operation = x.submit();
    await x.receive([3, 1, {}]);
    expect(x.written.slice(1)).toEqual(
      version === "2.1" ? [[5, "-1", "RpcFrameworkError", "", {}]] : [],
    );
    expect(operation.state).toBe("awaiting-response");
  });

  // The ids an application gives may be "-1" (`ids` of the endpoint, checked
  // for 1 to 36 characters only): a reply that carries it is read as any other,
  // since the SDK never writes a frame its peer could not read.
  it('settles a CALL whose own id is "-1" with the CALLERROR "-1" of the peer', async () => {
    const x = open(version, role, { ids: { next: () => "-1" } });
    const outcome = x.call();
    expect(x.written).toEqual([expect.arrayContaining([2, "-1"])]);
    await x.receive([4, "-1", "GenericError", "", {}]);
    await expect(outcome).resolves.toEqual({
      ok: false,
      error: expect.objectContaining({ kind: "remote" }),
    });
    expect(x.written).toHaveLength(1);
  });

  // The answer to a CALLRESULT whose id cannot be read carries "-1" on 2.1,
  // but that frame was never a reply to the CALL that has the same id.
  it('leaves a CALL whose own id is "-1" to the CALLRESULT that carries it', async () => {
    const x = open(version, role, { ids: { next: () => "-1" } });
    const operation = x.submit();
    await x.receive([3, 1, response]);
    await x.receive([3, "x".repeat(37), response]);
    expect(operation.state).toBe("awaiting-response");
    expect(x.written.slice(1)).toEqual(
      version === "2.1" ? Array(2).fill([5, "-1", "RpcFrameworkError", "", {}]) : [],
    );
    await x.receive([3, "-1", response]);
    await expect(operation.outcome).resolves.toEqual({ ok: true, value: response });
    expect(x.written).toHaveLength(version === "2.1" ? 3 : 1);
  });
});

describe('on 2.1, a CALL whose own id is "-1"', () => {
  it.each(roles)(
    'is not settled by a CALLRESULTERROR "-1", but by its CALLRESULT (%s)',
    async (role) => {
      const { response } = exchanges[role]("2.1");
      const x = open("2.1", role, { ids: { next: () => "-1" } });
      const operation = x.submit();
      await x.receive([5, "-1", "RpcFrameworkError", "", {}]);
      expect(operation.state).toBe("awaiting-response");
      await x.receive([3, "-1", response]);
      await expect(operation.outcome).resolves.toEqual({ ok: true, value: response });
      expect(x.written).toHaveLength(1);
    },
  );
});

describe.each(roles)("on 2.1, a %s", (role) => {
  const { action, response } = exchanges[role]("2.1");
  const late = (reply: string, messageId = "1") => ({
    type: "late-response",
    messageType: 3,
    messageId,
    ...(reply !== "unmatched" && { action }),
    reply,
  });

  it.each(faults)("answers a late CALLRESULT %s once", async (_, frame, code) => {
    const x = open("2.1", role);
    const canceled = x.submit();
    const next = x.call();
    await x.receive();
    canceled.cancel();
    await x.receive(frame("1", response), frame("1", response));
    expect(x.sent(5)).toEqual([resultError(code)]);
    expect(canceled.state).toBe("outcome-unknown");
    await x.receive([3, "2", response]);
    await expect(next).resolves.toEqual({ ok: true, value: response });
    expect(x.sent(5)).toHaveLength(1);
  });

  it("answers a late CALLRESULT that it cannot check, and no valid one", async () => {
    const opened = [{ offer: throwing("2.1") }, {}].map((options) => open("2.1", role, options));
    for (const x of opened) {
      const canceled = x.submit();
      await x.receive();
      canceled.cancel();
      await x.receive([3, "1", response]);
      expect(x.faults()).toEqual([late("late")]);
    }
    expect(opened.map((x) => x.sent(5))).toEqual([[resultError("InternalError")], []]);
  });

  it.each([
    ["a CALLRESULT", [3, "1", response]],
    ["a CALLERROR", [4, "1", "InternalError", "", {}]],
  ])("answers no CALLRESULT that comes after %s", async (_, first) => {
    const x = open("2.1", role);
    const outcome = x.call();
    await x.receive(first, missing("1", response), refused("1", response));
    await outcome;
    expect(x.written).toHaveLength(1);
    expect(x.faults().filter(({ type }) => type !== "refused-frame")).toEqual([
      late("duplicate"),
      late("duplicate"),
    ]);
  });

  // #166: the CALL is in flight once its write deadline is set, not before.
  it("answers not the one that comes while the write deadline of its CALL is being set", async () => {
    const writeMs = 3;
    const replies = [missing("1", response)];
    const x = open("2.1", role, {
      deadlines: { writeMs },
      scheduling(delayMs) {
        if (delayMs !== writeMs) return;
        for (const reply of replies.splice(0)) x.listener.message(JSON.stringify(reply));
      },
    });
    const outcome = x.call();
    await x.receive(missing("1", response), refused("1", response));
    await expect(outcome).resolves.toEqual(invalid);
    expect(x.written.map(([type]) => type)).toEqual([2, 5]);
    expect(x.faults().filter(({ type }) => type !== "refused-frame")).toEqual([
      late("unmatched"),
      { type: "invalid-response", messageId: "1", action },
      late("duplicate"),
    ]);
  });

  it("answers no CALLRESULT without a CALL", async () => {
    const x = open("2.1", role);
    const operation = x.submit();
    await x.receive(...faults.map(([, frame]) => frame("other", response)));
    expect(x.written).toHaveLength(1);
    expect(operation.state).toBe("awaiting-response");
    expect(x.faults().filter(({ type }) => type !== "refused-frame")).toEqual(
      faults.map(() => late("unmatched", "other")),
    );
  });

  it.each(["invalid-response", "late-response"] as const)(
    "answers nothing once told of an %s ends the connection",
    async (type) => {
      const x = open("2.1", role);
      const operation = x.submit();
      await x.receive();
      if (type === "late-response") operation.cancel();
      onEvent(x.session, type, () => x.listener.closed());
      await x.receive(missing("1", response));
      expect(x.trace().at(-1)).toBe(type);
      await x.receive(missing("1", response), refused("1", response));
      expect(x.written).toHaveLength(1);
      expect(x.trace().at(-1)).toBe(type);
    },
  );

  it("reports the one that is not written, and settles its CALL alike", async () => {
    const x = open("2.1", role, {
      write: ([type]) => (type === 5 ? Promise.reject(new Error("gone")) : Promise.resolve()),
    });
    const outcome = x.call();
    await x.receive(missing("1", response));
    await expect(outcome).resolves.toEqual(invalid);
    expect(x.faults()).toEqual([
      { type: "invalid-response", messageId: "1", action },
      { type: "write-failure", messageType: 5, messageId: "1" },
    ]);
  });

  it("orders its events for a trace", async () => {
    const x = open("2.1", role);
    const outcome = x.call();
    await x.receive();
    await x.receive(missing("1", response));
    await outcome;
    const canceled = x.submit();
    await x.receive();
    canceled.cancel();
    await x.receive(missing("2", response));
    expect(x.trace()).toEqual([
      "outgoing 2",
      "incoming 3",
      "invalid-response",
      "outgoing 5",
      "outgoing 2",
      "incoming 3",
      "late-response",
      "outgoing 5",
    ]);
    expect(x.all.map(({ sequence }) => sequence)).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 1),
    );
  });

  it("answers an invalid response of a DataTransfer by its descriptor", async () => {
    const { [role]: side, [peerOf[role]]: peer } = connect("2.1", undefined, {}, unanswered);
    const transfer = { vendorId: "Example", messageId: "m", data: "ping" };
    const operation = side.submit("DataTransfer", transfer);
    await peer.inject([3, operation.messageId, { status: "Accepted", data: "wrong" }]);
    await expect(operation.outcome).resolves.toEqual(invalid);
    expect(side.sent().slice(1)).toEqual([
      resultError("PropertyConstraintViolation", operation.messageId),
    ]);
    expect(peer.faults()).toEqual([
      expect.objectContaining({ type: "call-result-error", messageId: operation.messageId }),
    ]);
  });

  // The exchanges are those of a connection, whatever the edition of another.
  it.each([
    ["2.1", "2.1"],
    ["2.0.1", "2.1"],
    ["2.1", "2.0.1"],
    ["1.6", "2.1"],
  ] as const)("on a CALL of %s, answers no CALLRESULT received on %s", async (from, to) => {
    const time = createVirtualTime();
    const { scheduler } = time;
    const connectOn = endpointsOf(role, scheduler);
    const [old, current] = [connectOn(from), connectOn(to)];
    const start = ({ session }: typeof old, { request }: { request: object }) =>
      untyped(submit, session, action, request) as Operation<unknown>;
    const first = start(old, exchanges[role](from));
    const second = start(current, exchanges[role](to));
    await time.advance(0);
    for (const frame of [missing, refused, missing]) {
      await current.inject(frame(first.messageId, response));
    }
    await time.advance(0);
    expect(current.frames(5)).toEqual([]);
    expect(current.late).toEqual([
      late("unmatched", first.messageId),
      late("unmatched", first.messageId),
      late("unmatched", first.messageId),
    ]);
    expect([first.state, second.state]).toEqual(["awaiting-response", "awaiting-response"]);
    expect([old.frames(5), old.late]).toEqual([[], []]);
  });

  it("answers the CALLRESULT of a CALL on its own connection only", async () => {
    const time = createVirtualTime();
    const connectOn = endpointsOf(role, time.scheduler);
    const [old, current] = [connectOn("2.1"), connectOn("2.1")];
    const first = untyped(submit, old.session, action, exchanges[role]("2.1").request);
    const operation = first as Operation<unknown>;
    await time.advance(0);
    await current.inject(missing(operation.messageId, response));
    await old.inject(missing(operation.messageId, response));
    await time.advance(0);
    await expect(operation.outcome).resolves.toEqual(invalid);
    expect(current.frames(5)).toEqual([]);
    expect(old.frames(5)).toEqual([
      resultError("OccurrenceConstraintViolation", operation.messageId),
    ]);
  });
});

/** Connects, by the edition, the same endpoint of `role` to peers that answer nothing. */
function endpointsOf(
  role: "station" | "csms",
  scheduler: ReturnType<typeof createVirtualTime>["scheduler"],
) {
  const all = [offers["1.6"], offers["2.0.1"], offers["2.1"]] as const;
  const shared = { offers: all, scheduler, ids: countingIds() };
  const station = createStation(shared);
  const csms = createCsms(shared);
  return (version: Edition) => {
    const only = { offers: [offers[version]] as never, scheduler, ids: countingIds() };
    const frames: (readonly unknown[])[] = [];
    const link = createMemoryLink({
      scheduler,
      intercept: ({ from, raw }) => {
        if (from === role) frames.push(JSON.parse(raw) as readonly unknown[]);
        return { kind: from === role ? "drop" : "deliver" };
      },
    });
    const sessions = unwrap(
      role === "station"
        ? connectMemory(station, createCsms(only), { link })
        : connectMemory(createStation(only), csms, { link }),
    );
    const session = sessions[role];
    const lates: object[] = [];
    onEvent(session, "late-response", (event: SessionEvent) => void lates.push(reported(event)));
    return {
      session,
      late: lates,
      frames: (type: number) => frames.filter((frame) => frame[0] === type),
      inject: (frame: unknown) => link[peerOf[role]].write(JSON.stringify(frame)),
    };
  };
}

describe("on 2.1", () => {
  it("a CSMS answers an invalid response of a vendor action", async () => {
    const { csms, station } = connect("2.1", undefined, {}, unanswered);
    const operation = csms.submit("VendorPing", { at: "x" });
    await station.inject([3, operation.messageId, { alive: 1 }]);
    await expect(operation.outcome).resolves.toEqual(invalid);
    expect(csms.sent().slice(1)).toEqual([
      resultError("TypeConstraintViolation", operation.messageId),
    ]);
  });

  it("a station answers no CALLRESULT that has the id of a SEND", async () => {
    const x = open("2.1", "station");
    const sent = send(x.session as never, "NotifyPeriodicEventStream", {
      id: 0,
      pending: 0,
      basetime: "2026-01-01T00:00:00Z",
      data: [{ t: 0, v: "1" }],
    });
    await expect(sent).resolves.toMatchObject({ ok: true, value: { messageId: "1" } });
    await x.receive(missing("1", {}), refused("1", {}));
    expect(x.written).toHaveLength(1);
    expect(x.faults().filter(({ type }) => type === "late-response")).toEqual(
      [1, 2].map(() => ({
        type: "late-response",
        messageType: 3,
        messageId: "1",
        reply: "unmatched",
      })),
    );
  });
});
