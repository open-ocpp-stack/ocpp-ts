import { describe, expect, it } from "vite-plus/test";
import { createCsms, createStation, onCall, onEvent, submit } from "../src/index.js";
import type { Clock, NegotiatedSession, SessionEvent } from "../src/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory } from "../src/transports/memory.js";
import { watchRejections } from "./rpc-integration-pair.js";
import { offer16, openPeer, unwrap } from "./session-peer.js";

const types = [
  "message-queued",
  "frame",
  "handler-error",
  "invalid-payload",
  "invalid-response",
  "late-response",
  "receive-error",
  "refused-frame",
  "write-failure",
] as const;

/** The events of `session` as they are emitted, whatever their type. */
function observe(session: NegotiatedSession) {
  const events: SessionEvent[] = [];
  for (const type of types) onEvent(session, type, (event) => events.push(event));
  return events;
}

const start = "2026-01-01T00:00:00.000Z";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const boot = { chargePointVendor: "Example", chargePointModel: "A" };
const sequences = (events: readonly SessionEvent[]) => events.map(({ sequence }) => sequence);

describe("events of a session", () => {
  watchRejections();

  it("are numbered from 1 across their types, and dated by the clock", async () => {
    const time = createVirtualTime({ start: new Date(start) });
    const { session, listener } = openPeer("1.6", "station", async () => {}, { clock: time.clock });
    const events = observe(session);
    onCall(session, "Reset", () => {
      throw new Error("handler failure");
    });
    listener.message('[2,"call-1","Reset",{"type":"Soft"}]');
    await turn();
    await time.advance(1500);
    listener.message('[2,"call-2","Reset",null]');
    await turn();
    expect(events.map(({ type, sequence, at }) => [type, sequence, at])).toEqual([
      ["frame", 1, start],
      ["handler-error", 2, start],
      ["message-queued", 3, start],
      ["frame", 4, start],
      ["frame", 5, "2026-01-01T00:00:01.500Z"],
      ["invalid-payload", 6, "2026-01-01T00:00:01.500Z"],
      ["message-queued", 7, "2026-01-01T00:00:01.500Z"],
      ["frame", 8, "2026-01-01T00:00:01.500Z"],
    ]);
    expect(events.every((event) => Object.isFrozen(event))).toBe(true);
  });

  it("are numbered per session, observed or not", async () => {
    const [first, second] = [0, 1].map(() => openPeer("1.6", "station", async () => {}));
    first!.listener.message('[4,"1","InternalError","",{}]');
    const [seen, others] = [observe(first!.session), observe(second!.session)];
    first!.listener.message('[4,"2","InternalError","",{}]');
    second!.listener.message('[4,"1","InternalError","",{}]');
    expect([sequences(seen), sequences(others)]).toEqual([
      [3, 4],
      [1, 2],
    ]);
  });

  it("are dated by the clock of their own endpoint", async () => {
    const times = ["2026-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"] as const;
    const [ofStation, ofCsms] = times.map(
      (at) => createVirtualTime({ start: new Date(at) }).clock,
    ) as [Clock, Clock];
    const { station, csms } = unwrap(
      connectMemory(
        createStation({ offers: [offer16], clock: ofStation }),
        createCsms({ offers: [offer16], clock: ofCsms }),
      ),
    );
    const [seen, others] = [observe(station), observe(csms)];
    await submit(station, "BootNotification", boot).outcome;
    await turn();
    expect(seen.map(({ at }) => at)).toEqual([times[0], times[0], times[0]]);
    expect(others.map(({ at }) => at)).toEqual([times[1], times[1], times[1]]);
  });

  it.each<[string, () => unknown]>([
    [
      "throws",
      () => {
        throw new Error("clock failure");
      },
    ],
    ["gives an invalid date", () => new Date(Number.NaN)],
    ["gives no date", () => undefined],
    ["gives a text", () => start],
    ["gives an imitation", () => ({ toISOString: () => 1 })],
    ["gives a rejected promise", () => Promise.reject(new Error("clock failure"))],
  ])("keep a real date with a clock that %s", async (_, date) => {
    const clock = { now: () => 0, date } as unknown as Clock;
    const written: unknown[] = [];
    const write = async (raw: string) => void written.push(JSON.parse(raw));
    const { session, listener } = openPeer("1.6", "station", write, { clock });
    const events = observe(session);
    onCall(session, "Reset", () => ({ status: "Accepted" }));
    const before = Date.now();
    listener.message('[2,"call-1","Reset",{"type":"Soft"}]');
    await turn();
    expect(written).toEqual([[3, "call-1", { status: "Accepted" }]]);
    expect(sequences(events)).toEqual([1, 2, 3]);
    for (const { at } of events) {
      expect(at).toBe(new Date(at).toISOString());
      expect(Date.parse(at)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(at)).toBeLessThanOrEqual(Date.now());
    }
  });

  it("call the clock on its own object", () => {
    class Fixed implements Clock {
      readonly #at = new Date(start);
      now = () => 0;
      date() {
        return this.#at;
      }
    }
    const { session, listener } = openPeer("1.6", "csms", async () => {}, { clock: new Fixed() });
    const events = observe(session);
    listener.message('[4,"1","InternalError","",{}]');
    expect(events.map(({ at }) => at)).toEqual([start, start]);
  });

  it("keep increasing when the clock has the session emit", () => {
    let again = true;
    const { session, listener } = openPeer("1.6", "csms", async () => {}, {
      clock: {
        now: () => 0,
        date: () => {
          if (again) {
            again = false;
            listener.message('[4,"inner","InternalError","",{}]');
          }
          return new Date(start);
        },
      },
    });
    const events = observe(session);
    listener.message('[4,"outer","InternalError","",{}]');
    expect(sequences(events)).toEqual([1, 2, 3, 4]);
  });

  /** A session whose clock runs `entered` once armed, the next time that it is read. */
  function openReentrant() {
    let entered: (() => void) | undefined;
    const reads = { count: 0 };
    const date = () => {
      reads.count += 1;
      const run = entered;
      entered = undefined;
      run?.();
      return new Date(start);
    };
    const peer = openPeer("1.6", "csms", async () => {}, { clock: { now: () => 0, date } });
    reads.count = 0;
    return { ...peer, reads, arm: (run: () => void) => void (entered = run) };
  }
  const received = (id: string) => `[4,"${id}","InternalError","",{}]`;
  type Frame = Extract<SessionEvent, { type: "frame" }>;
  const ids = (events: readonly Frame[]) =>
    events.map(({ sequence, messageId }) => [sequence, messageId]);

  it("come after those that the clock has the session emit, for every listener", () => {
    const { session, listener, reads, arm } = openReentrant();
    const [first, second]: Frame[][] = [[], []];
    onEvent(session, "frame", (event) => first!.push(event));
    onEvent(session, "frame", (event) => second!.push(event));
    arm(() => listener.message(received("inner")));
    listener.message(received("outer"));
    expect(reads.count).toBe(4);
    // Each frame gives a `late-response` too: 2 and 4.
    expect(ids(first!)).toEqual([
      [1, "inner"],
      [3, "outer"],
    ]);
    expect(second).toEqual(first);
  });

  it("go to the listeners there are once the clock is read", () => {
    const { session, listener, arm } = openReentrant();
    const [removed, added, kept]: Frame[][] = [[], [], []];
    const remove = onEvent(session, "frame", (event) => removed!.push(event));
    onEvent(session, "frame", (event) => kept!.push(event));
    arm(() => {
      remove();
      onEvent(session, "frame", (event) => added!.push(event));
    });
    listener.message(received("1"));
    expect(ids(kept!)).toEqual([[1, "1"]]);
    expect(added).toEqual(kept);
    expect(removed).toEqual([]);
  });

  it("are numbered, and lost, when the clock removes their only listener", () => {
    const { session, listener, reads, arm } = openReentrant();
    const events: Frame[] = [];
    arm(onEvent(session, "frame", (event) => events.push(event)));
    listener.message(received("1"));
    expect(reads.count).toBe(1);
    onEvent(session, "frame", (event) => events.push(event));
    listener.message(received("2"));
    expect(ids(events)).toEqual([[3, "2"]]);
  });

  it("do not enter the clock while no one gets them, whatever it would do", () => {
    const { session, listener, reads, arm } = openReentrant();
    const events: Frame[] = [];
    arm(() => {
      onEvent(session, "frame", (event) => events.push(event));
      listener.message(received("inner"));
    });
    listener.message(received("1"));
    expect([reads.count, events]).toEqual([0, []]);
    // Still armed: with a listener, of any type, the next event enters it.
    onEvent(session, "receive-error", () => {});
    listener.message(received("2"));
    expect(ids(events)).toEqual([
      [3, "inner"],
      [5, "2"],
    ]);
  });

  it("are numbered and nothing more while no one gets them", () => {
    let dates = 0;
    const clock = { now: () => 0, date: () => (dates++, new Date(start)) };
    const { session, listener } = openPeer("1.6", "csms", async () => {}, { clock });
    // What the opening of the session itself told.
    dates = 0;
    listener.message('[4,"1","InternalError","",{}]');
    expect(dates).toBe(0);
    const events = observe(session);
    listener.message('[4,"2","InternalError","",{}]');
    expect(dates).toBe(2);
    expect(sequences(events)).toEqual([3, 4]);
  });

  it("do not depend on their observers", async () => {
    const { session, listener } = openPeer("1.6", "csms", async () => {});
    const failing = [
      () => {
        throw new Error("observer failure");
      },
      () => Promise.reject(new Error("observer failure")),
    ];
    for (const observer of failing) onEvent(session, "frame", observer);
    const events = observe(session);
    const removed: SessionEvent[] = [];
    const remove = onEvent(session, "frame", (event) => removed.push(event));
    remove();
    remove();
    const unhandled: unknown[] = [];
    const probe = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", probe);
    try {
      listener.message('[4,"1","InternalError","",{}]');
      await turn();
      await turn();
    } finally {
      process.off("unhandledRejection", probe);
    }
    expect([sequences(events), removed, unhandled]).toEqual([[1, 2], [], []]);
  });
});
