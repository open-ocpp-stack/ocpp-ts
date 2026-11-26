// The SENDs of a session: their receipt, their options, and the CALLs beside them.
import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { call, onCall, onEvent, onSend, send } from "../src/index.js";
import type { CallOptions, Deadlines, Operation, Role, SendOptions } from "../src/index.js";
import { actionCatalog } from "../src/model/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import type { VirtualTime } from "../src/testing/index.js";
import type { MemoryDelivery, MemoryFrame } from "../src/transports/memory.js";
import { connect, deferred, editions, peerOf, watchRejections } from "./rpc-integration-pair.js";
import type { Deferred, Edition, Settings } from "./rpc-integration-pair.js";
import { openPeer, reported, untyped } from "./session-peer.js";

watchRejections();

const times: VirtualTime[] = [];
function watched(time: VirtualTime): VirtualTime {
  times.push(time);
  return time;
}
afterEach(() => {
  // No test leaves a timer behind. Were none watched, this would prove nothing.
  expect(times).not.toEqual([]);
  for (const time of times.splice(0)) expect(time.pending).toBe(0);
});

const streaming = "NotifyPeriodicEventStream";
const streamOf = (id: number) => ({
  id,
  pending: 0,
  basetime: "2026-01-01T00:00:00Z",
  data: [{ t: 0, v: "1" }],
});
const request = (data: string) => ({ vendorId: "Send", data });
const response = (data: string) => ({ status: "Accepted", data: `re ${data}` });
const replied = (data: string) => ({ ok: true, value: response(data) });
const failed = (error: object) => ({ ok: false, error });
const unknown = (reason: string, rest: object = {}) =>
  failed({ kind: "outcome-unknown", reason, ...rest });
const canceled = (cause: unknown) => failed({ kind: "canceled", cause });
const receipt = { ok: true, value: { messageId: expect.any(String) as string, written: true } };
const listeners = (signal: AbortSignal) => getEventListeners(signal, "abort");

interface Receipt {
  readonly value: { readonly messageId: string };
}

/** The SENDs of `session`, whose payload is a stream unless it is given. */
const sender =
  (session: object) =>
  (options?: unknown, payload: unknown = streamOf(0)) =>
    untyped(send, session, streaming, payload, options) as Promise<unknown>;

/** What a promise settled with: nothing while it has not. */
function settlements(promise: Promise<unknown>): unknown[] {
  const settled: unknown[] = [];
  void promise.then((value) => settled.push(value));
  return settled;
}

/** A 2.1 station whose CSMS takes the streams and answers when `answer` is called. */
function exchange(
  settings: Settings = {},
  delivery?: (frame: MemoryFrame) => MemoryDelivery,
  onStream: ((payload: unknown) => unknown) | null = () => {},
) {
  const csmsSettings = { handlers: { deadlineMs: null } };
  const ends = connect("2.1", undefined, { station: settings, csms: csmsSettings }, delivery);
  const { time, station, csms, link } = ends;
  watched(time);
  const received: unknown[] = [];
  if (onStream !== null) {
    untyped(onSend, csms.session, streaming, (payload: unknown) => {
      received.push(payload);
      return onStream(payload);
    });
  }
  const answers = new Map<string, Deferred>();
  csms.handle("DataTransfer", ({ data }: { readonly data: string }) => {
    const answer = deferred();
    answers.set(data, answer);
    return answer.promise;
  });
  return {
    time,
    link,
    station,
    csms,
    received,
    settle: () => time.advance(0),
    send: sender(station.session),
    submit: (data: string, options?: CallOptions) =>
      station.submit("DataTransfer", request(data), options),
    answer: async (data: string) => {
      await time.advance(0);
      answers.get(data)!.resolve(response(data));
      await time.advance(0);
    },
    /** The messages of the station, without their ids. */
    sent: () =>
      (station.sent() as readonly (readonly unknown[])[]).map(([type, , , payload]) => [
        type,
        payload,
      ]),
  };
}

/** A 2.1 station whose writes end when a test says so. */
function held(deadlines: Deadlines = {}) {
  const time = watched(createVirtualTime());
  const writes: (Deferred & { readonly frame: readonly unknown[] })[] = [];
  const write = (raw: string): Promise<void> => {
    const end = deferred();
    writes.push({ ...end, frame: JSON.parse(raw) as readonly unknown[] });
    return end.promise as Promise<never>;
  };
  const { scheduler } = time;
  const { session, listener } = openPeer("2.1", "station", write, { scheduler, deadlines });
  const events: unknown[] = [];
  onEvent(session, "frame", (event) => void events.push(reported(event)));
  onEvent(session, "write-failure", (event) => void events.push(reported(event)));
  return {
    time,
    writes,
    events,
    settle: () => time.advance(0),
    send: sender(session),
    /** Ends the write of this index. */
    handOver: async (index: number) => {
      writes[index]!.resolve(undefined);
      await time.advance(0);
    },
    close: (cause: unknown) => listener.closed(cause),
  };
}

describe("the receipt of a SEND", () => {
  it("is given once the transport took it, and not before", async () => {
    const x = held();
    const settled = settlements(x.send());
    await x.settle();
    expect([x.writes.length, settled, x.events]).toEqual([1, [], []]);
    await x.handOver(0);
    expect(settled).toEqual([{ ok: true, value: { messageId: "1", written: true } }]);
    expect(x.events).toEqual([
      { type: "frame", direction: "outgoing", messageType: 6, messageId: "1" },
    ]);
  });

  const deliver = (): MemoryDelivery => ({ kind: "deliver" });
  it.each<[string, () => MemoryDelivery, (() => unknown) | null, number]>([
    ["takes it", deliver, () => {}, 1],
    ["has no handler", deliver, null, 0],
    [
      "throws",
      deliver,
      () => {
        throw new Error("secret");
      },
      1,
    ],
    ["never ends", deliver, () => new Promise(() => {}), 1],
    ["gives a response", deliver, () => ({ status: "Accepted" }), 1],
    ["receives it twice", () => ({ kind: "duplicate" }), () => {}, 2],
    ["never receives it", () => ({ kind: "drop" }), () => {}, 0],
    ["receives it later", () => ({ kind: "delay", ms: 60_000 }), () => {}, 1],
  ])("says nothing of a peer that %s", async (_, delivery, onStream, handled) => {
    const x = exchange({}, delivery, onStream);
    const settled = settlements(x.send());
    await x.settle();
    expect(settled).toEqual([receipt]);
    await x.time.advance(60_000);
    expect(x.received).toHaveLength(handled);
    expect([x.csms.sent(), x.station.faults()]).toEqual([[], []]);
    expect(x.sent()).toEqual([[6, streamOf(0)]]);
  });
});

describe("a SEND beside CALLs", () => {
  type Exchange = ReturnType<typeof exchange>;

  it.each<
    [string, (x: Exchange, a: Operation<unknown>) => unknown, object, string, readonly string[]]
  >([
    ["awaits its reply", () => {}, replied("a"), "queued", []],
    [
      "was canceled",
      (_, a) => a.cancel("bored"),
      unknown("canceled", { cause: "bored" }),
      "queued",
      ["late"],
    ],
    [
      "timed out",
      (x) => x.time.advance(10),
      unknown("response-deadline"),
      "awaiting-response",
      ["late"],
    ],
  ])(
    "leaves while one %s, and changes neither it nor the next",
    async (_, meanwhile, outcome, next, replies) => {
      const x = exchange();
      const [a, b] = ["a", "b"].map((data) =>
        x.submit(data, { deadlines: { responseMs: 10, queueMs: null } }),
      ) as [Operation<unknown>, Operation<unknown>];
      await x.settle();
      await meanwhile(x, a);
      const state = a.state;
      const settled = settlements(x.send());
      await x.settle();
      expect(settled).toEqual([receipt]);
      expect(x.received).toEqual([streamOf(0)]);
      expect([a.state, b.state]).toEqual([state, next]);
      await x.answer("a");
      await x.answer("b");
      expect(await Promise.all([a.outcome, b.outcome])).toEqual([outcome, replied("b")]);
      expect(x.station.faults()).toEqual(
        replies.map((reply) => ({
          type: "late-response",
          messageType: 3,
          messageId: a.messageId,
          action: "DataTransfer",
          reply,
        })),
      );
    },
  );

  it.each([
    ["a CALLRESULT", (id: string) => [3, id, response("a")], 3],
    ["a CALLERROR", (id: string) => [4, id, "InternalError", "", {}], 4],
  ] as const)("is not settled by %s of its id, nor is the CALL", async (_, frame, messageType) => {
    const x = exchange();
    const operation = x.submit("a");
    await x.settle();
    const sent = x.send();
    await x.settle();
    const { messageId } = ((await sent) as Receipt).value;
    await x.csms.inject(frame(messageId));
    expect(operation.state).toBe("awaiting-response");
    expect(x.station.faults()).toEqual([
      { type: "late-response", messageType, messageId, reply: "unmatched" },
    ]);
    await x.answer("a");
    expect(await operation.outcome).toEqual(replied("a"));
    expect(x.station.faults()).toHaveLength(1);
    expect(x.sent()).toEqual([
      [2, request("a")],
      [6, streamOf(0)],
    ]);
  });

  it("has a bound apart from theirs, whatever its options", async () => {
    const x = exchange({ limits: { maxMessages: 1 } });
    const operations = ["a", "b", "c"].map((data) => x.submit(data));
    expect(operations.map(({ state }) => state)).toEqual(["writing", "queued", "failed"]);
    const { signal } = new AbortController();
    const given: SendOptions = { signal, deadlines: { writeMs: null } };
    const sends = [x.send(given), x.send(given)];
    expect(await sends[1]).toEqual(failed({ kind: "queue-full" }));
    await x.settle();
    expect(await sends[0]).toEqual(receipt);
    expect(listeners(signal)).toEqual([]);
    await x.answer("a");
    await x.answer("b");
    expect(await operations[1]!.outcome).toEqual(replied("b"));
  });
});

describe("the signal of a SEND", () => {
  it("that is already aborted lets nothing out", async () => {
    const x = exchange();
    const signal = AbortSignal.abort("stop");
    expect(await x.send({ signal })).toEqual(canceled("stop"));
    await x.settle();
    expect([x.sent(), x.time.pending, listeners(signal)]).toEqual([[], 0, []]);
    expect(await x.send()).toEqual(receipt);
  });

  it("aborted while it waits leaves nothing of it", async () => {
    const x = exchange();
    const controller = new AbortController();
    const { signal } = controller;
    const sends = [x.send({}, streamOf(1)), x.send({ signal }, streamOf(2))];
    const last = x.send({}, streamOf(3));
    expect(listeners(signal)).toHaveLength(1);
    controller.abort("stop");
    expect(listeners(signal)).toEqual([]);
    expect(await sends[1]).toEqual(canceled("stop"));
    expect([await sends[0], await last]).toEqual([receipt, receipt]);
    await x.settle();
    expect(x.received).toEqual([streamOf(1), streamOf(3)]);
  });

  it("aborted by the reading of its payload lets nothing out", async () => {
    const x = exchange();
    const controller = new AbortController();
    const payload = {
      ...streamOf(0),
      get pending() {
        controller.abort("stop");
        return 0;
      },
    };
    expect(await x.send({ signal: controller.signal }, payload)).toEqual(canceled("stop"));
    await x.settle();
    expect([x.sent(), listeners(controller.signal)]).toEqual([[], []]);
  });

  it("aborted during its write claims nothing, and the peer may have it", async () => {
    const x = exchange();
    const controller = new AbortController();
    const sent = x.send({ signal: controller.signal });
    controller.abort("stop");
    expect(await sent).toEqual(unknown("canceled", { cause: "stop" }));
    await x.settle();
    expect(x.received).toEqual([streamOf(0)]);
    expect([x.csms.sent(), x.station.faults()]).toEqual([[], []]);
    expect(listeners(controller.signal)).toEqual([]);
  });

  it("aborted during its write gives no receipt later, and keeps the next one waiting", async () => {
    const x = held();
    const controller = new AbortController();
    const settled = settlements(x.send({ signal: controller.signal }));
    const next = settlements(x.send());
    await x.settle();
    controller.abort("stop");
    await x.settle();
    expect(settled).toEqual([unknown("canceled", { cause: "stop" })]);
    expect([x.writes.length, x.events, listeners(controller.signal)]).toEqual([1, [], []]);
    await x.handOver(0);
    expect(settled).toHaveLength(1);
    expect(x.writes.map(({ frame }) => frame.slice(0, 2))).toEqual([
      [6, "1"],
      [6, "2"],
    ]);
    await x.handOver(1);
    expect(next).toEqual([receipt]);
  });

  it("aborted once it was written changes nothing", async () => {
    const x = exchange();
    const controller = new AbortController();
    const sent = x.send({ signal: controller.signal });
    await x.settle();
    expect(listeners(controller.signal)).toEqual([]);
    controller.abort("too late");
    expect(await sent).toEqual(receipt);
  });

  it("is let go when the connection ends", async () => {
    const x = held();
    const { signal } = new AbortController();
    const sends = [x.send({ signal }), x.send({ signal })];
    await x.settle();
    expect(listeners(signal)).toHaveLength(2);
    x.close("cut");
    expect([listeners(signal), x.time.pending]).toEqual([[], 0]);
    expect(await Promise.all(sends)).toEqual([
      unknown("closed", { cause: "cut" }),
      failed({ kind: "closed", cause: "cut" }),
    ]);
    expect(await x.send({ signal })).toEqual(failed({ kind: "closed", cause: "cut" }));
    expect([x.writes.length, listeners(signal)]).toEqual([1, []]);
  });

  it("is not heard by a connection of the memory transport that ended", async () => {
    const x = exchange();
    const { signal } = new AbortController();
    const sends = [x.send({ signal }, streamOf(1)), x.send({ signal }, streamOf(2))];
    x.link.disconnect("cut");
    await x.settle();
    // The link had taken the first one. The write of the other had started when the
    // session was told.
    expect(await sends[0]).toEqual(receipt);
    expect(await sends[1]).toEqual(unknown("closed", { cause: "cut" }));
    expect([listeners(signal), x.time.pending, x.received]).toEqual([[], 0, []]);
  });
});

describe("the write deadline of a SEND", () => {
  it.each<[string, Deadlines, SendOptions | undefined, number]>([
    ["is 10 s by default", {}, undefined, 10_000],
    ["is that of the endpoint", { writeMs: 20 }, { deadlines: {} }, 20],
    ["is its own", { writeMs: 5 }, { deadlines: { writeMs: 20 } }, 20],
    ["is its own when it is shorter", { writeMs: 20 }, { deadlines: { writeMs: 5 } }, 5],
  ])("%s", async (_, deadlines, options, writeMs) => {
    const x = held(deadlines);
    const settled = settlements(x.send(options));
    await x.time.advance(writeMs - 1);
    expect(settled).toEqual([]);
    await x.time.advance(1);
    expect(settled).toEqual([unknown("write-deadline")]);
    await x.handOver(0);
    expect(settled).toHaveLength(1);
  });

  it("runs while it waits: nothing of it is written then", async () => {
    const x = held({ writeMs: null });
    const first = settlements(x.send());
    const second = settlements(x.send({ deadlines: { writeMs: 5 } }));
    const third = settlements(x.send());
    await x.time.advance(5);
    expect([first, second]).toEqual([[], [failed({ kind: "deadline", deadline: "write" })]]);
    await x.handOver(0);
    await x.handOver(1);
    expect([first, third]).toEqual([[receipt], [receipt]]);
    expect(x.writes.map(({ frame }) => frame[1])).toEqual(["1", "3"]);
  });

  it.each([[null], [Infinity]])("is none when it is %s", async (writeMs) => {
    const x = held({ writeMs: 20 });
    const settled = settlements(x.send({ deadlines: { writeMs } }));
    expect(x.time.pending).toBe(0);
    await x.time.advance(1e9);
    expect(settled).toEqual([]);
    await x.handOver(0);
    expect(settled).toEqual([receipt]);
  });

  it("is its only one: those of a CALL are neither read nor checked", async () => {
    const x = held();
    const deadlines = { queueMs: 1, responseMs: -1, totalMs: "1", writeMs: null };
    const settled = settlements(x.send({ deadlines }));
    const waiting = settlements(x.send({ deadlines }));
    await x.time.advance(1e9);
    expect([settled, waiting]).toEqual([[], []]);
    await x.handOver(0);
    await x.handOver(1);
    expect([settled, waiting]).toEqual([[receipt], [receipt]]);
  });
});

describe("the options of a SEND", () => {
  const notASignal = new AbortController() as unknown as AbortSignal;
  const { signal } = new AbortController();

  it.each<[string, unknown, typeof TypeError | typeof RangeError]>([
    ["null options", null, TypeError],
    ["options that are a list", [], TypeError],
    ["options that are a number", 10_000, TypeError],
    ["a signal that is not one", { signal: notASignal }, TypeError],
    ["a null signal", { signal: null }, TypeError],
    ["an incomplete signal", { signal: { aborted: false } }, TypeError],
    ["null deadlines", { signal, deadlines: null }, TypeError],
    ["deadlines that are a number", { signal, deadlines: 10_000 }, TypeError],
    ["deadlines that are a list", { signal, deadlines: [1] }, TypeError],
    ["a negative deadline", { signal, deadlines: { writeMs: -1 } }, RangeError],
    ["a deadline that is not a number", { signal, deadlines: { writeMs: "1" } }, RangeError],
    ["a NaN deadline", { signal, deadlines: { writeMs: Number.NaN } }, RangeError],
  ])("reject and leave nothing when they are invalid: %s", async (_, options, error) => {
    const x = exchange();
    await expect(x.send(options)).rejects.toThrow(error);
    // Also for a SEND that would be refused, whatever the reason.
    await expect(x.send(options, {})).rejects.toThrow(error);
    await expect(
      untyped(send, x.station.session, "Heartbeat", {}, options) as Promise<unknown>,
    ).rejects.toThrow(error);
    await x.settle();
    expect([x.sent(), x.time.pending, listeners(signal)]).toEqual([[], 0, []]);
    // The first id of the generator, as if nothing had been asked.
    expect(await x.send()).toEqual(await exchange().send());
  });

  it("are refused as those of a SEND", async () => {
    const x = exchange();
    await expect(x.send(null)).rejects.toThrow("The options of a SEND must be an object");
    await expect(x.send({ signal: null })).rejects.toThrow("The signal of a SEND must be");
    expect(() => x.submit("a", null as never)).toThrow("The options of a CALL must be an object");
  });

  it("are read once", async () => {
    const x = exchange();
    const reads: string[] = [];
    const once = <T extends object>(name: string, values: T): T =>
      new Proxy(values, {
        get(target, key, receiver): unknown {
          reads.push(`${name}.${String(key)}`);
          return Reflect.get(target, key, receiver);
        },
      });
    const deadlines = once("deadlines", { writeMs: 10 });
    const sent = x.send(once("options", { signal, deadlines }));
    expect(reads.toSorted()).toEqual(["deadlines.writeMs", "options.deadlines", "options.signal"]);
    expect(await sent).toEqual(receipt);
  });
});

describe.each(editions)("the routes of OCPP %s", (version: Edition) => {
  type Route = { readonly sender: string; readonly receiver: string };
  const catalog = actionCatalog[version] as Readonly<
    Record<string, { readonly CALL: readonly Route[]; readonly SEND: readonly Route[] }>
  >;
  const actions = Object.entries(catalog);
  const unsupported = failed({ kind: "unsupported-action" });
  const leads = (routes: readonly Route[], from: Role) =>
    routes.some(({ sender: s, receiver }) => s === from && receiver === peerOf[from]);

  it("have one SEND, of a 2.1 station", () => {
    watched(createVirtualTime());
    const sends = actions.flatMap(([action, { SEND }]) =>
      SEND.map(({ sender: role }) => [action, role]),
    );
    expect(sends).toEqual(version === "2.1" ? [[streaming, "station"]] : []);
  });

  it.each(["station", "csms"] as const)(
    "let a %s send nothing else, in a SEND or in a CALL",
    async (role) => {
      const ends = connect(version);
      watched(ends.time);
      const { session, sent, faults } = ends[role];
      expect(actions.length).toBeGreaterThan(0);
      for (const [action, { CALL, SEND }] of actions) {
        const sendOutcome = await untyped(send, session, action, undefined);
        const callOutcome = await untyped(call, session, action, undefined);
        // A payload that cannot be encoded: nothing leaves, and the route is seen.
        const refusal = (routes: readonly Route[]) =>
          leads(routes, role) ? { ok: false, error: { kind: "transport" } } : unsupported;
        expect([action, sendOutcome]).toMatchObject([action, refusal(SEND)]);
        expect([action, callOutcome]).toMatchObject([action, refusal(CALL)]);
      }
      await ends.time.advance(0);
      expect([sent(), faults()]).toEqual([[], []]);
    },
  );

  it.each(["station", "csms"] as const)("let a %s handle nothing else", (role) => {
    const ends = connect(version);
    watched(ends.time);
    const { session } = ends[role];
    for (const [action, { CALL, SEND }] of actions) {
      for (const [register, routes] of [
        [onSend, SEND],
        [onCall, CALL],
      ] as const) {
        const registered = () => untyped(register, session, action, () => {}) as () => void;
        if (leads(routes, peerOf[role])) registered()();
        else expect(registered).toThrow(TypeError);
      }
    }
  });
});
