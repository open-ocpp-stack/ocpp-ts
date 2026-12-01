// The events of an endpoint (ADR 0016): the start and the end of its sessions,
// and every event of its sessions with the connection it came from.
import { describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent, IdGenerator, NegotiatedSession, SessionEvent } from "../src/index.js";
import { createSeededIds } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryLink } from "../src/transports/memory.js";
import { profile, acceptLong } from "./compatibility-offer.js";
import { offer16, offer201, untyped, unwrap } from "./session-peer.js";

const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;

const types = [
  "session-opened",
  "session-ended",
  "frame",
  "handler-error",
  "invalid-payload",
  "compatibility",
  "late-response",
  "invalid-response",
  "call-result-error",
  "overload",
  "receive-error",
  "refused-frame",
  "write-failure",
] as const satisfies readonly EndpointEvent["type"][];

/** An event of a session, or its start or end: each names its connection. */
type Recorded = Extract<EndpointEvent, { readonly type: (typeof types)[number] }>;

/** Every event of the sessions of `endpoint` from now on, in the order of its listeners. */
function record(endpoint: object): Recorded[] {
  const events: Recorded[] = [];
  for (const type of types) {
    onEvent(endpoint as never, type, (event: Recorded) => {
      events.push(event);
    });
  }
  return events;
}

/** Every event of a session from now on. */
function recordSession(session: NegotiatedSession): SessionEvent[] {
  const events: SessionEvent[] = [];
  for (const type of types.slice(2)) {
    onEvent(session as never, type as SessionEvent["type"], (event: SessionEvent) => {
      events.push(event);
    });
  }
  return events;
}

type Counted = IdGenerator & { readonly drawn: number };

/** Counts the ids it gives. */
function counting(ids: IdGenerator): Counted {
  let drawn = 0;
  return {
    next() {
      drawn += 1;
      return ids.next();
    },
    get drawn() {
      return drawn;
    },
  };
}

const endpoints = (seed = 1) => ({
  station: createStation({ offers: [offer16], ids: createSeededIds(seed) }),
  csms: createCsms({ offers: [offer16], ids: createSeededIds(seed + 100) }),
});

/** Lets the memory link deliver what was written. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the events of an endpoint", () => {
  it("open each session with its connection, before any event of it", async () => {
    const { station, csms } = endpoints();
    const ofStation = record(station);
    const ofCsms = record(csms);
    const sessions = unwrap(connectMemory(station, csms, { identity: "CP-1" }));
    const stationSession = recordSession(sessions.station);
    onCall(sessions.csms, "BootNotification", () => accepted);
    await call(sessions.station, "BootNotification", boot);
    await settle();

    for (const [events, role] of [
      [ofStation, "station"],
      [ofCsms, "csms"],
    ] as const) {
      expect(events[0]).toMatchObject({ type: "session-opened", sequence: 1, identity: "CP-1" });
      expect(Object.isFrozen(events[0])).toBe(true);
      const { connectionId } = events[0] as Recorded;
      expect(typeof connectionId).toBe("string");
      expect(events.length, role).toBeGreaterThan(1);
      for (const event of events) {
        expect(event).toMatchObject({ connectionId, identity: "CP-1" });
        expect(Object.isFrozen(event)).toBe(true);
      }
    }
    // Forwarded events keep the sequence they have in their session.
    // Each also has its endpointSequence, which a type not recorded here may skip.
    const numbers = ofStation.map(({ endpointSequence }) => endpointSequence);
    expect(numbers[0]).toBe(1);
    expect(numbers).toStrictEqual([...new Set(numbers)].sort((a, b) => a - b));
    expect(
      ofStation.slice(1).map(({ endpointSequence: _numbered, ...event }) => event),
    ).toStrictEqual(
      stationSession.map((event) => ({
        ...event,
        connectionId: ofStation[0]?.connectionId,
        identity: "CP-1",
      })),
    );
    expect(ofStation[0]?.connectionId).not.toBe(ofCsms[0]?.connectionId);
  });

  it("number their own events per endpoint, from 1", () => {
    const { station, csms } = endpoints();
    const events = record(csms);
    const first = createMemoryLink();
    unwrap(connectMemory(station, csms, { link: first }));
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms, { identity: "CP-2" }));
    first.disconnect();
    return settle().then(() => {
      const own = events.filter(({ type }) => type.startsWith("session-"));
      expect(own.map(({ type, sequence }) => [type, sequence])).toStrictEqual([
        ["session-opened", 1],
        ["session-opened", 2],
        ["session-ended", 3],
      ]);
    });
  });

  it("give each connection its own id, drawn from the ids of the endpoint first", async () => {
    const run = async () => {
      const { station, csms } = endpoints(7);
      const ofStation = record(station);
      const ofCsms = record(csms);
      const first = createMemoryLink();
      const sessions = unwrap(connectMemory(station, csms, { link: first }));
      onCall(sessions.csms, "BootNotification", () => accepted);
      const frames = recordSession(sessions.station);
      await call(sessions.station, "BootNotification", boot);
      unwrap(connectMemory(createStation({ offers: [offer16] }), csms, { identity: "CP-2" }));
      first.disconnect();
      // A reconnection, on a new link.
      unwrap(connectMemory(station, csms));
      await settle();
      const opened = (events: Recorded[]) =>
        events.filter(({ type }) => type === "session-opened").map((event) => event.connectionId);
      return { station: opened(ofStation), csms: opened(ofCsms), frames };
    };
    const once = await run();
    const again = await run();
    expect(again.station).toStrictEqual(once.station);
    expect(again.csms).toStrictEqual(once.csms);
    expect(new Set(once.csms).size).toBe(3);
    expect(new Set(once.station).size).toBe(2);

    const stationIds = createSeededIds(7);
    const csmsIds = createSeededIds(107);
    const [connection, message, reconnection] = [0, 1, 2].map(() => stationIds.next());
    expect(once.station).toStrictEqual([connection, reconnection]);
    expect(once.frames[0]).toMatchObject({ type: "frame", messageId: message });
    expect(once.csms).toStrictEqual([0, 1, 2].map(() => csmsIds.next()));
  });

  it("draw again an id that a live connection of the endpoint has", () => {
    const repeated = createSeededIds(3).next();
    const fresh = createSeededIds(4).next();
    const given = [repeated, repeated, fresh];
    const csms = createCsms({ offers: [offer16], ids: { next: () => given.shift() ?? "" } });
    const events = record(csms);
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms));
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms));
    expect(events.map(({ connectionId }) => connectionId)).toStrictEqual([repeated, fresh]);
  });

  it("refuse a connection when the ids keep giving one of a live connection", () => {
    const repeated = createSeededIds(3).next();
    let given = 0;
    const csms = createCsms({
      offers: [offer16],
      ids: {
        next() {
          given += 1;
          return repeated;
        },
      },
    });
    const stationIds = counting(createSeededIds(5));
    const station = createStation({ offers: [offer16], ids: stationIds });
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms));
    const events = [record(station), record(csms)];
    const link = createMemoryLink();
    expect(() => connectMemory(station, csms, { link })).toThrow(
      new Error("The id generator gave 16 ids in a row already used"),
    );
    // One for the live connection, 16 for the refused one.
    expect(given).toBe(17);
    // The station had drawn its own before: that draw is spent.
    expect(stationIds.drawn).toBe(1);
    expect(events.flat()).toStrictEqual([]);
    expect(link.connected).toBe(true);
    // The link is still free.
    expect(connectMemory(station, createCsms({ offers: [offer16] }), { link }).ok).toBe(true);
  });

  it("give the id of an ended connection again, and not that of a live one", async () => {
    const repeated = createSeededIds(3).next();
    const csms = createCsms({ offers: [offer16], ids: { next: () => repeated } });
    const events = record(csms);
    const first = createMemoryLink();
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms, { link: first }));
    // Live: its id is refused (the bound is pinned by the test above).
    expect(() => connectMemory(createStation({ offers: [offer16] }), csms)).toThrow();
    first.disconnect();
    await settle();
    // Ended: its id is no longer live, so the next connection may have it.
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms));
    expect(events.map(({ type, connectionId }) => [type, connectionId])).toStrictEqual([
      ["session-opened", repeated],
      ["session-ended", repeated],
      ["session-opened", repeated],
    ]);
  });

  it("tell every listener the events in their order, even those told from a listener", async () => {
    const { station, csms } = endpoints();
    const before = record(csms);
    const first = createMemoryLink();
    let reconnected = false;
    onEvent(csms, "session-ended", () => {
      if (reconnected) return;
      reconnected = true;
      unwrap(connectMemory(station, csms));
    });
    const after = record(csms);
    unwrap(connectMemory(station, csms, { link: first }));
    first.disconnect();
    await settle();
    for (const events of [before, after]) {
      expect(events.map(({ type, sequence }) => [type, sequence])).toStrictEqual([
        ["session-opened", 1],
        ["session-ended", 2],
        ["session-opened", 3],
      ]);
      expect(events[1]?.connectionId).toBe(events[0]?.connectionId);
      expect(events[2]?.connectionId).not.toBe(events[0]?.connectionId);
    }
  });

  it("give a listener added while an event is told the next events, not that one", async () => {
    // As the listeners of a session: each event goes to those listening when it is told.
    const { station, csms } = endpoints();
    const added: EndpointEvent[] = [];
    const removed: EndpointEvent[] = [];
    let stop = () => {};
    let reconnected = false;
    onEvent(csms, "session-ended", () => {
      if (reconnected) return;
      reconnected = true;
      for (const type of ["session-opened", "session-ended"] as const) {
        onEvent(csms, type, (event: EndpointEvent) => {
          added.push(event);
        });
      }
      stop();
      // Told after this one, to the listeners of then.
      unwrap(connectMemory(station, csms));
    });
    for (const type of ["session-opened", "session-ended"] as const) {
      const remove = onEvent(csms, type, (event: EndpointEvent) => {
        removed.push(event);
      });
      if (type === "session-ended") stop = remove;
    }
    const first = createMemoryLink();
    unwrap(connectMemory(station, csms, { link: first }));
    first.disconnect();
    await settle();
    const seen = (events: EndpointEvent[]) => events.map(({ type, sequence }) => [type, sequence]);
    expect(seen(added)).toStrictEqual([["session-opened", 3]]);
    // Removed while `session-ended` was told: it still gets that one.
    expect(seen(removed)).toStrictEqual([
      ["session-opened", 1],
      ["session-ended", 2],
      ["session-opened", 3],
    ]);
  });

  it.each([
    ["the station closes", (link: MemoryLink) => link.station.close(), "local", "peer"],
    ["the CSMS closes", (link: MemoryLink) => link.csms.close(), "peer", "local"],
    [
      "the link is lost",
      (link: MemoryLink) => link.disconnect(new Error("lost")),
      "network",
      "network",
    ],
  ] as const)(
    "end a session with the side that ended it: %s",
    async (_, end, ofStation, ofCsms) => {
      const { station, csms } = endpoints();
      const stationEvents = record(station);
      const csmsEvents = record(csms);
      const link = createMemoryLink();
      unwrap(connectMemory(station, csms, { link }));
      end(link);
      await settle();
      expect(stationEvents.at(-1)).toMatchObject({ type: "session-ended", initiator: ofStation });
      expect(csmsEvents.at(-1)).toMatchObject({ type: "session-ended", initiator: ofCsms });
    },
  );

  it("never carry the cause of a disconnection", async () => {
    const secret = `secret-${Math.random().toString(36).slice(2)}`;
    const { station, csms } = endpoints();
    const all = [record(station), record(csms)];
    const link = createMemoryLink();
    const sessions = unwrap(connectMemory(station, csms, { link }));
    onCall(sessions.csms, "BootNotification", () => accepted);
    await call(sessions.station, "BootNotification", boot);
    link.disconnect(new Error(secret));
    await settle();
    const seen = all.flat();
    expect(seen.some(({ type }) => type === "session-ended")).toBe(true);
    for (const event of seen) expect(JSON.stringify(event)).not.toContain(secret);
  });

  it("never carry what a handler throws, nor the cause of a refused write", async () => {
    const random = () => `secret-${Math.random().toString(36).slice(2)}`;
    const [thrown, refused] = [random(), random()];
    const { station, csms } = endpoints();
    const all = [record(station), record(csms)];
    // The CALLERROR of the CSMS arrives, but its write is refused.
    const link = createMemoryLink({
      intercept: ({ from }) =>
        from === "csms"
          ? { kind: "reject", delivered: true, cause: new Error(refused) }
          : { kind: "deliver" },
    });
    const sessions = unwrap(connectMemory(station, csms, { link }));
    onCall(sessions.csms, "BootNotification", () => {
      throw new Error(thrown);
    });
    await call(sessions.station, "BootNotification", boot);
    await settle();
    const seen = all.flat();
    // Not vacuous: both reach the events of the CSMS.
    expect(seen.map(({ type }) => type)).toEqual(
      expect.arrayContaining(["handler-error", "write-failure"]),
    );
    for (const event of seen) {
      for (const secret of [thrown, refused]) {
        expect(JSON.stringify(event)).not.toContain(secret);
        expect(String(event)).not.toContain(secret);
      }
    }
  });

  it("keep listeners that throw or reject from processing and from each other", async () => {
    const { station, csms } = endpoints();
    for (const endpoint of [station, csms]) {
      for (const type of types) {
        onEvent(endpoint, type, () => {
          throw new Error("listener");
        });
        onEvent(endpoint, type, () => Promise.reject(new Error("listener")) as never);
      }
    }
    const events = record(csms);
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);
    const result = await call(sessions.station, "BootNotification", boot);
    await settle();
    expect(result).toMatchObject({ ok: true });
    expect(events.map(({ type }) => type)).toStrictEqual(["session-opened", "frame", "frame"]);
  });

  it("tell nothing of a session after its end, even what its session still tells", async () => {
    const { station, csms } = endpoints();
    const events = record(csms);
    // The reply of the CSMS ends the link as it is written: its write fails late.
    let link: MemoryLink | undefined;
    link = createMemoryLink({
      intercept({ from }) {
        if (from === "csms") link?.disconnect();
        return { kind: "deliver" };
      },
    });
    const sessions = unwrap(connectMemory(station, csms, { link }));
    const timeline: string[] = [];
    onEvent(csms, "session-ended", () => {
      timeline.push("session-ended");
    });
    for (const event of types.slice(2)) {
      onEvent(sessions.csms, event as SessionEvent["type"], ({ type }) => {
        timeline.push(type);
      });
    }
    onCall(sessions.csms, "BootNotification", () => accepted);
    void call(sessions.station, "BootNotification", boot);
    await settle();
    // Not vacuous: the session tells of its reply after the end.
    const after = timeline.slice(timeline.indexOf("session-ended") + 1);
    expect(after).toContain("write-failure");
    expect(events.at(-1)).toMatchObject({ type: "session-ended" });
    expect(events.map(({ type }) => type)).not.toContain("write-failure");
  });

  it("tell an event of a session before the listeners of the session do", async () => {
    const { station, csms } = endpoints();
    const sessions = unwrap(connectMemory(station, csms));
    const timeline: string[] = [];
    // Added first: the endpoint still has the event before it.
    onEvent(sessions.csms, "frame", ({ direction }) => {
      timeline.push(`session ${direction}`);
    });
    onEvent(csms, "frame", ({ direction }) => {
      timeline.push(`endpoint ${direction}`);
    });
    onCall(sessions.csms, "BootNotification", () => accepted);
    unwrap(await call(sessions.station, "BootNotification", boot));
    await settle();
    expect(timeline).toStrictEqual([
      "endpoint incoming",
      "session incoming",
      "endpoint outgoing",
      "session outgoing",
    ]);
  });

  it("tell nothing and draw no id on a connection that fails", () => {
    const [ofStation, ofCsms, ofCsms201] = [1, 2, 3].map((seed) =>
      counting(createSeededIds(seed)),
    ) as [Counted, Counted, Counted];
    const ids = [ofStation, ofCsms, ofCsms201];
    const station = createStation({ offers: [offer16], ids: ofStation });
    const csms = createCsms({ offers: [offer16], ids: ofCsms });
    const csms201 = createCsms({ offers: [offer201], ids: ofCsms201 });
    const events = [record(station), record(csms), record(csms201)];
    const drawn = () => ids.map((counted) => counted.drawn);

    expect(connectMemory(station, csms201)).toMatchObject({ ok: false });
    const ended = createMemoryLink();
    ended.disconnect();
    expect(connectMemory(station, csms, { link: ended })).toMatchObject({ ok: false });
    const link = createMemoryLink();
    const refused = { mode: "apply", profiles: [profile("2.0.1", [acceptLong("Heartbeat")])] };
    expect(() =>
      untyped(connectMemory, station, csms, { link, compatibility: { csms: refused } }),
    ).toThrow(TypeError);
    expect(link.connected).toBe(true);
    expect(events.flat()).toStrictEqual([]);
    expect(drawn()).toStrictEqual([0, 0, 0]);
    // The link is still free.
    expect(connectMemory(station, csms, { link }).ok).toBe(true);
  });

  it("can be listened to before any connection, and stopped once", async () => {
    const { station, csms } = endpoints();
    const events: EndpointEvent[] = [];
    const stop = onEvent(csms, "session-opened", (event) => {
      events.push(event);
    });
    stop();
    stop();
    unwrap(connectMemory(station, csms));
    expect(events).toStrictEqual([]);
    expect(() => untyped(onEvent, {}, "frame", () => {})).toThrow(
      new TypeError("Expected an SDK-negotiated session"),
    );
  });
});
