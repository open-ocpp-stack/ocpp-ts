// Sessions over a memory link: which links `connectMemory` takes, and what the
// faults of a link do to a session.
import { describe, expect, it } from "vite-plus/test";

import {
  call,
  callResultError,
  createCsms,
  createStation,
  NotTransmittedError,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";
import type { IdGenerator } from "../src/index.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import type { VirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryDelivery, MemoryFrame, MemoryLink } from "../src/transports/memory.js";
import { connect16, offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

const boot = (chargePointModel = "A") => ({ chargePointVendor: "Example", chargePointModel });
const accepted = (interval = 60) =>
  ({ status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval }) as const;
const reset = { type: "Soft" } as const;
const stream = (id = 0) => {
  const data = [{ t: 0, v: "10" }] as const;
  return { id, pending: 0, basetime: "2026-01-01T00:00:00Z", data };
};

const station16 = createStation({ offers: [offer16] });
const csms16 = createCsms({ offers: [offer16] });
const csms201 = createCsms({ offers: [offer201] });

/** The ports of endpoints on virtual time: a deadline of a session would run on it. */
const portsOf = ({ clock, scheduler }: VirtualTime) => ({ clock, scheduler });

/** A station and a CSMS of one version, on the virtual time of their link. */
const endpoints16 = (time: VirtualTime) => ({
  station: createStation({ offers: [offer16], ...portsOf(time) }),
  csms: createCsms({ offers: [offer16], ...portsOf(time) }),
});
const endpoints21 = (time: VirtualTime) => ({
  station: createStation({ offers: [offer21], ...portsOf(time) }),
  csms: createCsms({ offers: [offer21], ...portsOf(time) }),
});

/** The values a promise settled with, so far. */
function track<T>(outcome: Promise<T>): T[] {
  const settled: T[] = [];
  void outcome.then((value) => settled.push(value));
  return settled;
}

type Script = (frame: MemoryFrame) => MemoryDelivery;
const deliver: MemoryDelivery = { kind: "deliver" };

/** A link on virtual time, and the frames written on it. */
function scripted(script: Script = () => deliver, time = createVirtualTime()) {
  const frames: MemoryFrame[] = [];
  const link = createMemoryLink({
    scheduler: time.scheduler,
    intercept: (frame) => {
      frames.push(frame);
      return script(frame);
    },
  });
  return { time, link, frames };
}

/** Applies `fault` to one frame and delivers the others. */
const faulty =
  (from: MemoryFrame["from"], index: number, fault: MemoryDelivery): Script =>
  (frame) =>
    frame.from === from && frame.index === index ? fault : deliver;

/**
 * OCPP 1.6 sessions over a scripted link. The CSMS accepts a BootNotification,
 * with an interval that tells model A from the others; the station, a Reset.
 */
function connected16(script?: Script) {
  const { time, link, frames } = scripted(script);
  const endpoints = endpoints16(time);
  const sessions = unwrap(connectMemory(endpoints.station, endpoints.csms, { link }));
  const handled: string[] = [];
  onCall(sessions.csms, "BootNotification", ({ chargePointModel }) => {
    handled.push(`csms ${chargePointModel}`);
    return accepted(chargePointModel === "A" ? 60 : 120);
  });
  onCall(sessions.station, "Reset", () => {
    handled.push("station Reset");
    return { status: "Accepted" };
  });
  return { time, link, frames, handled, ...sessions };
}

function connected21(script?: Script) {
  const { time, link, frames } = scripted(script);
  const endpoints = endpoints21(time);
  const sessions = unwrap(connectMemory(endpoints.station, endpoints.csms, { link }));
  const received: number[] = [];
  onSend(sessions.csms, "NotifyPeriodicEventStream", ({ id }) => void received.push(id));
  return { time, link, frames, received, ...sessions };
}

const foreign = new TypeError("Expected a link that createMemoryLink created");
const reused = new TypeError("Sessions were already opened on the link");

/** An object with the members of a link, which a user may write. */
function wrapper(link: MemoryLink): MemoryLink {
  return {
    station: link.station,
    csms: link.csms,
    disconnect: (cause) => link.disconnect(cause),
    get connected() {
      return link.connected;
    },
  };
}

describe("the link of connectMemory", () => {
  it("carries the calls and the SENDs of both sides", async () => {
    const { time, frames, handled, station, csms } = connected16();
    const outcomes = track(
      Promise.all([call(station, "BootNotification", boot()), call(csms, "Reset", reset)]),
    );
    await time.advance(0);
    expect(outcomes).toEqual([
      [
        { ok: true, value: accepted() },
        { ok: true, value: { status: "Accepted" } },
      ],
    ]);
    expect(handled).toEqual(["csms A", "station Reset"]);
    expect(frames.map(({ from, index }) => [from, index])).toEqual([
      ["station", 0],
      ["csms", 0],
      ["csms", 1],
      ["station", 1],
    ]);

    const streaming = connected21();
    expect((await send(streaming.station, "NotifyPeriodicEventStream", stream())).ok).toBe(true);
    await streaming.time.advance(0);
    expect(streaming.received).toEqual([0]);
    expect(streaming.frames).toHaveLength(1);
  });

  it("may be left out, as undefined too", () => {
    expect(connectMemory(station16, csms16, {}).ok).toBe(true);
    expect(untyped(connectMemory, station16, csms16, { link: undefined })).toMatchObject({
      ok: true,
    });
  });

  const { link } = scripted();
  it.each<readonly [string, unknown]>([
    ["null", null],
    ["a string", "link"],
    ["an empty object", {}],
    ["a spread copy", { ...link }],
    ["an inheriting object", Object.create(link)],
    ["a proxy", new Proxy(link, {})],
    ["a wrapper", wrapper(link)],
    ["a frozen wrapper", Object.freeze(wrapper(link))],
    ["an end of a link", link.station],
  ])("is refused unless createMemoryLink created it (%s)", (_, forged) => {
    expect(() => untyped(connectMemory, station16, csms16, { link: forged })).toThrow(foreign);
    expect(link.connected).toBe(true);
  });

  it("connects once, also after it was disconnected", () => {
    const { link } = scripted();
    expect(connectMemory(station16, csms16, { link }).ok).toBe(true);
    expect(() => connectMemory(station16, csms16, { link })).toThrow(reused);
    expect(() =>
      connectMemory(createStation({ offers: [offer16] }), createCsms({ offers: [offer16] }), {
        link,
      }),
    ).toThrow(reused);
    link.disconnect();
    expect(() => connectMemory(station16, csms16, { link })).toThrow(reused);
  });

  it("keeps its sessions when it is refused to others", async () => {
    const { time, link, station } = connected16();
    expect(() => connectMemory(station16, csms16, { link })).toThrow(reused);
    const settled = track(call(station, "BootNotification", boot()));
    await time.advance(0);
    expect(settled).toEqual([{ ok: true, value: accepted() }]);
  });

  it("is free of other links: each has its own sessions", async () => {
    const first = connected16();
    const second = connected16();
    void call(first.station, "BootNotification", boot());
    await first.time.advance(0);
    expect([first.handled, second.handled]).toEqual([["csms A"], []]);
    expect([first.frames.length, second.frames.length]).toEqual([2, 0]);
  });

  it("gives a disconnected failure with its cause once it has ended", () => {
    const cause = new Error("gone");
    const { link } = scripted();
    link.disconnect(cause);
    const first = connectMemory(station16, csms16, { link });
    expect(first).toStrictEqual({ ok: false, error: { kind: "disconnected", cause } });
    if (!first.ok && first.error.kind === "disconnected") expect(first.error.cause).toBe(cause);
    // It connects nothing: the failure is the same again.
    expect(connectMemory(station16, csms16, { link })).toStrictEqual(first);
  });

  it("gives a disconnected failure without a cause too", () => {
    const failure = { ok: false, error: { kind: "disconnected", cause: undefined } };
    const { link } = scripted();
    link.disconnect();
    expect(connectMemory(station16, csms16, { link })).toStrictEqual(failure);
    const { link: closed } = scripted();
    closed.csms.close();
    expect(connectMemory(station16, csms16, { link: closed })).toStrictEqual(failure);
  });

  it("stays connected and free when the negotiation fails", async () => {
    const { time, link } = scripted();
    expect(connectMemory(station16, csms201, { link })).toMatchObject({
      ok: false,
      error: { kind: "no-common-offer" },
    });
    expect(link.connected).toBe(true);
    const { station, csms } = unwrap(connectMemory(station16, csms16, { link }));
    onCall(csms, "BootNotification", () => accepted());
    const settled = track(call(station, "BootNotification", boot()));
    await time.advance(0);
    expect(settled).toEqual([{ ok: true, value: accepted() }]);
  });

  it("is checked after the endpoints and the identity, and before the negotiation", () => {
    const connect = (...values: readonly unknown[]) => untyped(connectMemory, ...values);
    const unused = scripted().link;
    const ended = scripted().link;
    ended.disconnect("gone");
    const used = connected16().link;
    const usedAndEnded = connected16().link;
    usedAndEnded.disconnect("gone");

    for (const link of [{}, used, ended]) {
      expect(() => connect({}, csms16, { link })).toThrow("createStation created");
      expect(() => connect(station16, {}, { link })).toThrow("createCsms created");
      expect(() => connect(station16, csms16, { link, identity: "" })).toThrow("identity");
    }
    expect(() => connect({}, csms16, { link: {}, identity: "" })).toThrow("createStation created");
    expect(() => connect(station16, csms201, { link: {} })).toThrow(foreign);
    expect(() => connect(station16, csms201, { link: used })).toThrow(reused);
    expect(() => connect(station16, csms201, { link: usedAndEnded })).toThrow(reused);
    expect(connect(station16, csms201, { link: ended })).toEqual({
      ok: false,
      error: { kind: "disconnected", cause: "gone" },
    });
    expect(connect(station16, csms201, { link: unused })).toMatchObject({
      ok: false,
      error: { kind: "no-common-offer" },
    });
    // Nothing that failed has taken the link.
    expect(connectMemory(station16, csms16, { link: unused }).ok).toBe(true);
  });
});

describe("the events of sessions without a link", () => {
  function observed() {
    const sessions = connect16();
    const log: string[] = [];
    for (const role of ["station", "csms"] as const) {
      onEvent(sessions[role], "frame", ({ direction, messageType }) => {
        log.push(`${role} ${direction} ${messageType}`);
      });
      onEvent(sessions[role], "handler-error", () => log.push(`${role} handler-error`));
    }
    const boots = async (): Promise<readonly string[]> => {
      const result = await call(sessions.station, "BootNotification", boot());
      log.push(result.ok ? "accepted" : `refused: ${result.error.kind}`);
      return log;
    };
    return { ...sessions, boots };
  }

  // The receiver reads a frame before its sender has seen the write resolve. But
  // the sender sees its CALL leave before the reply, and the reply leaves before
  // the call settles.
  it("follow the exchange of a call, which settles last", async () => {
    const { csms, boots } = observed();
    onCall(csms, "BootNotification", () => accepted());
    expect(await boots()).toEqual([
      "csms incoming 2",
      "station outgoing 2",
      "station incoming 3",
      "csms outgoing 3",
      "accepted",
    ]);
  });

  it("follow the exchange of a call without handler", async () => {
    const { boots } = observed();
    expect(await boots()).toEqual([
      "csms incoming 2",
      "station outgoing 2",
      "station incoming 4",
      "csms outgoing 4",
      "refused: remote",
    ]);
  });

  it("report the rejection of a handler after the CALL left its sender", async () => {
    const { csms, boots } = observed();
    onCall(csms, "BootNotification", () => Promise.reject(new Error("failed")));
    expect(await boots()).toEqual([
      "csms incoming 2",
      "station outgoing 2",
      "csms handler-error",
      "station incoming 4",
      "csms outgoing 4",
      "refused: remote",
    ]);
  });
});

/** Longer than any plausible deadline. */
const LONG_MS = 24 * 60 * 60 * 1000;

/** The outcome of a CALL in flight whose reply does not come in time. */
const unanswered = {
  ok: false,
  error: { kind: "outcome-unknown", reason: "response-deadline" },
} as const;
const RESPONSE_MS = 30_000;

describe("a lost frame", () => {
  it("leaves the outcome of the call of a station unknown when it is the CALL", async () => {
    const { time, handled, station } = connected16(faulty("station", 0, { kind: "drop" }));
    const lost = track(call(station, "BootNotification", boot("A")));
    await time.advance(RESPONSE_MS - 1);
    expect(lost).toEqual([]);
    await time.advance(1);
    expect([lost, handled]).toEqual([[unanswered], []]);

    const next = track(call(station, "BootNotification", boot("B")));
    await time.advance(0);
    expect(next).toEqual([{ ok: true, value: accepted(120) }]);
    expect([lost, handled]).toEqual([[unanswered], ["csms B"]]);
  });

  it("leaves the outcome of the call of a CSMS unknown when it is the CALL", async () => {
    const { time, handled, csms } = connected16(faulty("csms", 0, { kind: "drop" }));
    const lost = track(call(csms, "Reset", reset));
    await time.advance(LONG_MS);
    expect([lost, handled]).toEqual([[unanswered], []]);

    const next = track(call(csms, "Reset", reset));
    await time.advance(0);
    expect(next).toEqual([{ ok: true, value: { status: "Accepted" } }]);
    expect([lost, handled]).toEqual([[unanswered], ["station Reset"]]);
  });

  it.each(["station", "csms"] as const)(
    "leaves the outcome of the call of a %s unknown when it is the CALLRESULT, though it was handled",
    async (role) => {
      const peer = role === "station" ? "csms" : "station";
      const { time, handled, station, csms } = connected16(faulty(peer, 0, { kind: "drop" }));
      const request = (): Promise<unknown> =>
        role === "station" ? call(station, "BootNotification", boot()) : call(csms, "Reset", reset);
      const name = role === "station" ? "csms A" : "station Reset";
      const lost = track(request());
      await time.advance(LONG_MS);
      expect([lost, handled]).toEqual([[unanswered], [name]]);

      const next = track(request());
      await time.advance(0);
      expect(next).toMatchObject([{ ok: true }]);
      expect([lost, handled]).toEqual([[unanswered], [name, name]]);
    },
  );

  it("is not seen by the station that sent a SEND", async () => {
    const { time, received, station } = connected21(faulty("station", 0, { kind: "drop" }));
    const written = { ok: true, value: { written: true } };
    expect(await send(station, "NotifyPeriodicEventStream", stream(1))).toMatchObject(written);
    expect(await send(station, "NotifyPeriodicEventStream", stream(2))).toMatchObject(written);
    await time.advance(LONG_MS);
    expect(received).toEqual([2]);
  });
});

describe("a late frame", () => {
  it.each(["station", "csms"] as const)(
    "settles the call of a %s once it arrives",
    async (role) => {
      const peer = role === "station" ? "csms" : "station";
      const { time, station, csms } = connected16(faulty(peer, 0, { kind: "delay", ms: 50 }));
      const late = track<unknown>(
        role === "station" ? call(station, "BootNotification", boot()) : call(csms, "Reset", reset),
      );
      await time.advance(49);
      expect(late).toEqual([]);
      await time.advance(1);
      expect(late).toMatchObject([{ ok: true, value: { status: "Accepted" } }]);
    },
  );

  it("settles its own call, and holds the next one back until then", async () => {
    const { time, station, frames } = connected16(faulty("csms", 0, { kind: "delay", ms: 50 }));
    const late = track(call(station, "BootNotification", boot("A")));
    const next = track(call(station, "BootNotification", boot("B")));
    await time.advance(49);
    expect(frames.map(({ from }) => from)).toEqual(["station", "csms"]);
    expect([late, next]).toEqual([[], []]);
    await time.advance(1);
    expect([late, next]).toEqual([
      [{ ok: true, value: accepted(60) }],
      [{ ok: true, value: accepted(120) }],
    ]);
  });

  it("settles no other call once its own has ended, and is reported", async () => {
    const script: Script = ({ from, index }) =>
      from === "csms" ? { kind: "delay", ms: index === 0 ? RESPONSE_MS + 10 : 20 } : deliver;
    const { time, station, frames } = connected16(script);
    const reported: unknown[] = [];
    onEvent(station, "late-response", ({ messageId, action, reply }) => {
      reported.push({ messageId, action, reply });
    });
    const late = track(call(station, "BootNotification", boot("A")));
    await time.advance(1);
    const next = track(call(station, "BootNotification", boot("B")));
    await time.advance(RESPONSE_MS + 9);
    const [, messageId] = JSON.parse(frames[0]!.raw) as [number, string];
    expect(reported).toEqual([{ messageId, action: "BootNotification", reply: "late" }]);
    expect([late, next]).toEqual([[unanswered], []]);
    await time.advance(10);
    expect([late, next]).toEqual([[unanswered], [{ ok: true, value: accepted(120) }]]);
    expect([reported.length, time.pending]).toEqual([1, 0]);
  });

  it("reaches its handler once it arrives when it is a SEND", async () => {
    const { time, received, station } = connected21(
      faulty("station", 0, { kind: "delay", ms: 50 }),
    );
    expect((await send(station, "NotifyPeriodicEventStream", stream(1))).ok).toBe(true);
    await time.advance(49);
    expect(received).toEqual([]);
    await time.advance(1);
    expect(received).toEqual([1]);
  });
});

describe("a duplicate frame", () => {
  it("settles a call once when it is the CALLRESULT, and no other call", async () => {
    const { time, station } = connected16(({ from, index }) => {
      if (from === "station") return deliver;
      return index === 0 ? { kind: "duplicate", copies: 2, ms: 5 } : { kind: "delay", ms: 10 };
    });
    const first = track(call(station, "BootNotification", boot("A")));
    await time.advance(0);
    expect(first).toEqual([{ ok: true, value: accepted(60) }]);

    const second = track(call(station, "BootNotification", boot("B")));
    await time.advance(9);
    // The second reply, and the deadline it has to meet.
    expect(time.pending).toBe(2);
    expect([first.length, second]).toEqual([1, []]);
    await time.advance(1);
    expect(second).toEqual([{ ok: true, value: accepted(120) }]);
    expect(first).toEqual([{ ok: true, value: accepted(60) }]);
  });

  it("settles a call with the first of two replies that differ", async () => {
    const { time, link, station, handled } = connected16(faulty("station", 0, { kind: "drop" }));
    const { messageId, outcome } = submit(station, "BootNotification", boot("A"));
    const settled = track(outcome);
    await link.csms.write(JSON.stringify([3, messageId, accepted(1)]));
    await link.csms.write(JSON.stringify([3, messageId, accepted(2)]));
    await link.csms.write(JSON.stringify([4, messageId, "InternalError", "", {}]));
    await time.advance(0);
    expect(settled).toEqual([{ ok: true, value: accepted(1) }]);

    const next = track(call(station, "BootNotification", boot("B")));
    await time.advance(0);
    expect(next).toEqual([{ ok: true, value: accepted(120) }]);
    expect([settled.length, handled]).toEqual([1, ["csms B"]]);
  });

  /** Calls in both directions, whose CALL is copied at once or after `ms`. */
  async function duplicatedCalls(ms?: number) {
    const connected = connected16(({ index }) =>
      index === 0 ? { kind: "duplicate", ...(ms !== undefined && { ms }) } : deliver,
    );
    const { time, frames, handled, station, csms } = connected;
    const replies: Record<"station" | "csms", unknown[]> = { station: [], csms: [] };
    for (const session of [station, csms]) {
      onEvent(session, "frame", ({ direction, messageType }) => {
        if (direction === "incoming" && messageType !== 2) replies[session.role].push(messageType);
      });
    }
    const boots = track(call(station, "BootNotification", boot("A")));
    const resets = track(call(csms, "Reset", reset));
    await time.advance(10);
    expect(frames.filter(({ index }) => index === 0)).toHaveLength(2);
    return {
      outcomes: [boots, resets],
      replies,
      handled,
      /** The next call of each side, once the copies are answered. */
      next: async () => {
        const next = [
          track(call(station, "BootNotification", boot("B"))),
          track(call(csms, "Reset", reset)),
        ];
        await time.advance(0);
        return next;
      },
    };
  }
  const afterwards = [
    [{ ok: true, value: accepted(120) }],
    [{ ok: true, value: { status: "Accepted" } }],
  ];

  // Implementation policy: a CALL whose id is being handled is refused.
  it("settles a call with the refusal of the copy of its CALL that is still handled", async () => {
    const { outcomes, replies, handled, next } = await duplicatedCalls();
    const refusal = { kind: "remote", code: "GenericError", description: "", details: {} };
    const refused = [{ ok: false, error: refusal }];
    expect(outcomes).toEqual([refused, refused]);
    // The handler's own reply comes second, and settles nothing.
    expect(replies).toEqual({ station: [4, 3], csms: [4, 3] });
    expect(handled.toSorted()).toEqual(["csms A", "station Reset"]);

    expect(await next()).toEqual(afterwards);
    expect(outcomes).toEqual([refused, refused]);
    expect(handled.slice(2).toSorted()).toEqual(["csms B", "station Reset"]);
  });

  it("settles a call with the first of two replies when its CALL is copied after it", async () => {
    const { outcomes, replies, handled, next } = await duplicatedCalls(5);
    const settled = [
      [{ ok: true, value: accepted(60) }],
      [{ ok: true, value: { status: "Accepted" } }],
    ];
    expect(outcomes).toEqual(settled);
    expect(replies).toEqual({ station: [3, 3], csms: [3, 3] });
    // An answered CALL is handled again: its id is free.
    expect(handled.toSorted()).toEqual(["csms A", "csms A", "station Reset", "station Reset"]);

    expect(await next()).toEqual(afterwards);
    expect(outcomes).toEqual(settled);
    expect(handled.slice(4).toSorted()).toEqual(["csms B", "station Reset"]);
  });
});

describe("a link that ends", () => {
  const cause = new Error("cable cut");
  /** The failure of what its sessions send, once they were told. */
  const closed = (given: unknown) => ({ ok: false, error: { kind: "closed", cause: given } });

  it("refuses the calls of both sides, with its cause", async () => {
    const { time, link, frames, handled, station, csms } = connected16();
    link.disconnect(cause);
    link.disconnect("too late");
    await time.advance(0);
    const outcomes: unknown[] = [
      await call(station, "BootNotification", boot()),
      await call(csms, "Reset", reset),
    ];
    expect(outcomes).toEqual([closed(cause), closed(cause)]);
    expect([frames, handled, time.pending]).toEqual([[], [], 0]);
  });

  // The listeners of a link are called from a microtask: until then, a session
  // cannot tell a write that will be rejected from another.
  it("leaves the outcome of a call unknown when its sessions are told after it", async () => {
    const { time, link, frames, handled, station, csms } = connected16();
    link.disconnect(cause);
    const settled = [
      track(call(station, "BootNotification", boot())),
      track(call(csms, "Reset", reset)),
    ];
    await time.advance(0);
    const error = { kind: "outcome-unknown", reason: "closed", cause };
    expect(settled).toEqual([[{ ok: false, error }], [{ ok: false, error }]]);
    expect([frames, handled, time.pending]).toEqual([[], [], 0]);
  });

  it("refuses the SENDs of a station, with its cause", async () => {
    const { time, link, received, station } = connected21();
    link.disconnect(cause);
    await time.advance(0);
    const result = await send(station, "NotifyPeriodicEventStream", stream());
    expect(result).toEqual(closed(cause));
    expect(received).toEqual([]);
  });

  it("ends for the sessions too when either end is closed", async () => {
    for (const role of ["station", "csms"] as const) {
      const { time, link, station, csms } = connected16();
      link[role].close();
      await time.advance(0);
      expect(await call(station, "BootNotification", boot())).toEqual(closed(undefined));
      expect(await call(csms, "Reset", reset)).toEqual(closed(undefined));
    }
  });

  it.each<readonly [string, MemoryDelivery]>([
    ["delivered", deliver],
    ["delayed", { kind: "delay", ms: 10 }],
  ])("brings no frame in transit to a handler (%s)", async (_, delivery) => {
    const { time, link, frames, handled, station, csms } = connected16(() => delivery);
    void call(station, "BootNotification", boot());
    void call(csms, "Reset", reset);
    expect(frames).toHaveLength(2);
    link.disconnect(cause);
    await time.advance(LONG_MS);
    expect([handled, time.pending]).toEqual([[], 0]);

    const streaming = connected21(() => delivery);
    void send(streaming.station, "NotifyPeriodicEventStream", stream());
    expect(streaming.frames).toHaveLength(1);
    streaming.link.disconnect(cause);
    await streaming.time.advance(LONG_MS);
    expect(streaming.received).toEqual([]);
  });
});

describe("a write with an unknown outcome", () => {
  const cause = new Error("connection reset");
  const reject = (delivered: boolean): MemoryDelivery => ({ kind: "reject", delivered, cause });
  /** The failure of a message whose write rejected without proof. */
  const unknown = {
    ok: false,
    error: {
      kind: "outcome-unknown",
      reason: "transport",
      cause: expect.objectContaining({ cause }),
    },
  };

  it.each([
    [true, ["csms A"]],
    [false, []],
  ])("ends a call as outcome-unknown, delivered: %s", async (delivered, expected) => {
    const { time, handled, station } = connected16(faulty("station", 0, reject(delivered)));
    const outcome = track(call(station, "BootNotification", boot()));
    await time.advance(0);
    expect([outcome, handled]).toEqual([[unknown], expected]);
  });

  it.each([
    [true, [1]],
    [false, []],
  ])("ends a SEND as outcome-unknown, delivered: %s", async (delivered, expected) => {
    const { time, received, station } = connected21(faulty("station", 0, reject(delivered)));
    expect(await send(station, "NotifyPeriodicEventStream", stream(1))).toEqual(unknown);
    await time.advance(0);
    expect(received).toEqual(expected);
  });

  it.each([
    [true, ["FormatViolation"]],
    [false, []],
  ])("ends a CALLRESULTERROR as outcome-unknown, delivered: %s", async (delivered, expected) => {
    // The station writes the Heartbeat, then the CALLRESULTERROR.
    const { time, link } = scripted(faulty("station", 1, reject(delivered)));
    const endpoints = endpoints21(time);
    const { station, csms } = unwrap(connectMemory(endpoints.station, endpoints.csms, { link }));
    onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    const refused: string[] = [];
    onEvent(csms, "call-result-error", ({ code }) => void refused.push(code));
    const operation = submit(station, "Heartbeat", {});
    await time.advance(0);
    expect(await operation.outcome).toMatchObject({ ok: true });
    const result = await callResultError(station, operation.messageId, "FormatViolation");
    await time.advance(0);
    expect([result, refused]).toEqual([unknown, expected]);
  });

  // The contrast: a write the link refuses proves that nothing left.
  describe("against an intercept that throws", () => {
    const thrown = new Error("thrown by the script");
    const throwing: Script = (frame) => {
      if (frame.from === "station" && frame.index === 0) throw thrown;
      return deliver;
    };
    /** The failure of a message whose write the link refused. */
    const notTransmitted = {
      ok: false,
      error: { kind: "transport", cause: expect.any(NotTransmittedError) },
    };

    it("ends a call as not transmitted", async () => {
      const { time, handled, station } = connected16(throwing);
      const outcome = track(call(station, "BootNotification", boot()));
      await time.advance(0);
      expect([outcome, handled]).toEqual([[notTransmitted], []]);
    });

    it("ends a SEND as not transmitted", async () => {
      const { time, received, station } = connected21(throwing);
      const result = await send(station, "NotifyPeriodicEventStream", stream(1));
      await time.advance(0);
      expect([result, received]).toEqual([notTransmitted, []]);
    });
  });
});

describe("a new link between the same endpoints", () => {
  const idOf = ({ raw }: MemoryFrame): string => (JSON.parse(raw) as [number, string])[1];
  /** The ids of the CALLs that one side wrote. */
  const callIds = (frames: readonly MemoryFrame[], from: MemoryFrame["from"]): string[] =>
    frames
      .filter((frame) => frame.from === from && (JSON.parse(frame.raw) as [number])[0] === 2)
      .map(idOf);

  const generators: readonly (readonly [string, () => { readonly ids?: IdGenerator }])[] = [
    ["default", () => ({})],
    ["seeded", () => ({ ids: createSeededIds(1) })],
  ];

  it.each(generators)("gives new sessions and new ids (%s ids)", async (_, ids) => {
    const time = createVirtualTime();
    const station = createStation({ offers: [offer16], ...portsOf(time), ...ids() });
    const csms = createCsms({ offers: [offer16], ...portsOf(time), ...ids() });
    const ids16 = { station: [] as string[], csms: [] as string[] };
    const opened: object[] = [];
    for (let connection = 0; connection < 2; connection += 1) {
      const { link, frames } = scripted(undefined, time);
      const sessions = unwrap(connectMemory(station, csms, { link }));
      opened.push(sessions.station, sessions.csms);
      for (let count = 0; count < 3; count += 1) {
        void call(sessions.station, "BootNotification", boot());
        void call(sessions.csms, "Reset", reset);
        await time.advance(0);
      }
      link.disconnect();
      ids16.station.push(...callIds(frames, "station"));
      ids16.csms.push(...callIds(frames, "csms"));
    }
    expect(new Set(opened).size).toBe(4);
    for (const role of ["station", "csms"] as const) {
      expect(ids16[role]).toHaveLength(6);
      expect(new Set(ids16[role]).size).toBe(6);
    }
  });

  it("gives new ids to the SENDs of a station", async () => {
    const time = createVirtualTime();
    const { csms } = endpoints21(time);
    const ids21 = createSeededIds(1);
    const station = createStation({ offers: [offer21], ...portsOf(time), ids: ids21 });
    const ids: string[] = [];
    for (let connection = 0; connection < 2; connection += 1) {
      const { link, frames } = scripted(undefined, time);
      const sessions = unwrap(connectMemory(station, csms, { link }));
      await send(sessions.station, "NotifyPeriodicEventStream", stream());
      ids.push(...frames.map(idOf));
    }
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it.each(generators)("takes no reply of the one before (%s ids)", async (_, ids) => {
    const time = createVirtualTime();
    const station = createStation({ offers: [offer16], ...portsOf(time), ...ids() });
    const csms = createCsms({ offers: [offer16], ...portsOf(time), ...ids() });
    const held: Script = ({ from }) => (from === "csms" ? { kind: "delay", ms: 10 } : deliver);

    const old = scripted(held, time);
    const before = unwrap(connectMemory(station, csms, { link: old.link }));
    onCall(before.csms, "BootNotification", () => accepted(1));
    void call(before.station, "BootNotification", boot());
    await time.advance(0);
    const [reply] = old.frames.filter(({ from }) => from === "csms");
    expect(reply).toBeDefined();
    old.link.disconnect(new Error("gone"));

    const renewed = scripted(faulty("csms", 0, { kind: "delay", ms: 10 }), time);
    const after = unwrap(connectMemory(station, csms, { link: renewed.link }));
    onCall(after.csms, "BootNotification", () => accepted(2));
    const settled = track(call(after.station, "BootNotification", boot()));
    await time.advance(5);
    // A frame of the old connection, even on the new one.
    await renewed.link.csms.write(reply?.raw ?? "");
    await time.advance(4);
    expect(settled).toEqual([]);
    await time.advance(1);
    expect(settled).toEqual([{ ok: true, value: accepted(2) }]);
    await time.advance(LONG_MS);
    expect(settled).toHaveLength(1);

    expect(await call(before.station, "BootNotification", boot())).toMatchObject({
      ok: false,
      error: { kind: "closed", cause: { message: "gone" } },
    });
  });

  it("takes no late reply of the one before, still connected", async () => {
    const time = createVirtualTime();
    const old = scripted(faulty("csms", 0, { kind: "delay", ms: 10 }), time);
    const { station, csms } = endpoints16(time);
    const before = unwrap(connectMemory(station, csms, { link: old.link }));
    onCall(before.csms, "BootNotification", () => accepted(1));
    const late = track(call(before.station, "BootNotification", boot()));

    const renewed = scripted(faulty("csms", 0, { kind: "drop" }), time);
    const after = unwrap(connectMemory(station, csms, { link: renewed.link }));
    onCall(after.csms, "BootNotification", () => accepted(2));
    const pending = track(call(after.station, "BootNotification", boot()));
    await time.advance(LONG_MS);
    expect([late, pending]).toEqual([[{ ok: true, value: accepted(1) }], [unanswered]]);
  });
});
