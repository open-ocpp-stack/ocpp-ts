// Listeners of events cannot change what the protocol does (ADR 0016, #28).
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, events, onCall, onEvent } from "../src/index.js";
import type { Clock, EndpointEvent, SessionEvent } from "../src/index.js";
import { createEvents } from "../src/rpc/events.js";
import type { SessionEvents } from "../src/rpc/events.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import type { MemoryLink } from "../src/transports/memory.js";
import { offer16, unwrap } from "./session-peer.js";

const boot = { chargePointVendor: "Example", chargePointModel: "A" } as const;
const accepted = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;

const sessionTypes = [
  "message-queued",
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
] as const satisfies readonly SessionEvent["type"][];
const endpointTypes = [
  "session-opened",
  "session-ended",
  ...sessionTypes,
] as const satisfies readonly EndpointEvent["type"][];

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const unhandled: unknown[] = [];
const probe = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => void process.on("unhandledRejection", probe));
afterEach(async () => {
  await settle();
  await settle();
  process.off("unhandledRejection", probe);
  expect(unhandled.splice(0)).toEqual([]);
});

/** Adds a listener that throws and one that rejects for every type. */
function faulty(target: object, types: readonly string[]): void {
  for (const type of types) {
    onEvent(target as never, type as never, () => {
      throw new Error("listener");
    });
    onEvent(target as never, type as never, () => Promise.reject(new Error("listener")) as never);
  }
}

describe("listeners of events", () => {
  it("that throw or reject break no CALL and no other listener, of a session or an endpoint", async () => {
    const station = createStation({ offers: [offer16] });
    const csms = createCsms({ offers: [offer16] });
    faulty(station, endpointTypes);
    faulty(csms, endpointTypes);
    const ofEndpoint: string[] = [];
    onEvent(csms, "frame", ({ type }) => void ofEndpoint.push(type));
    const sessions = unwrap(connectMemory(station, csms));
    faulty(sessions.station, sessionTypes);
    faulty(sessions.csms, sessionTypes);
    const ofSession: string[] = [];
    onEvent(sessions.csms, "frame", ({ direction }) => void ofSession.push(direction));
    const stream = events(csms, { buffer: 8, types: ["frame"] });
    onCall(sessions.csms, "BootNotification", () => accepted);

    const result = await call(sessions.station, "BootNotification", boot);
    await settle();

    expect(result).toStrictEqual({ ok: true, value: accepted });
    expect(ofSession).toStrictEqual(["incoming", "outgoing"]);
    expect(ofEndpoint).toStrictEqual(["frame", "frame"]);
    const first = await stream.next();
    expect(first).toMatchObject({ value: { type: "frame", direction: "incoming" } });
    await stream.return();
  });

  it("that call from a session event are not entered again, and stop at the queue", async () => {
    const station = createStation({ offers: [offer16], limits: { maxMessages: 4 } });
    const csms = createCsms({ offers: [offer16] });
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);
    let depth = 0;
    let deepest = 0;
    let queued = 0;
    onEvent(sessions.station, "message-queued", () => {
      depth += 1;
      queued += 1;
      deepest = Math.max(deepest, depth);
      void call(sessions.station, "BootNotification", boot);
      depth -= 1;
    });

    void call(sessions.station, "BootNotification", boot);
    await settle();

    expect(deepest).toBe(1);
    // The queue holds 4: the first CALL leaves it for its write once the second is
    // taken, so 4 more get in and the sixth, refused, tells no `message-queued`.
    expect(queued).toBe(5);
  });

  it("that call from an endpoint event are not entered again, and stop at the queue", async () => {
    const station = createStation({ offers: [offer16], limits: { maxMessages: 4 } });
    const csms = createCsms({ offers: [offer16] });
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);
    let depth = 0;
    let deepest = 0;
    let queued = 0;
    onEvent(station, "message-queued", () => {
      depth += 1;
      queued += 1;
      deepest = Math.max(deepest, depth);
      void call(sessions.station, "BootNotification", boot);
      depth -= 1;
    });

    void call(sessions.station, "BootNotification", boot);
    await settle();

    expect(deepest).toBe(1);
    // The queue holds 4: the first CALL leaves it for its write once the second is
    // taken, so 4 more get in and the sixth, refused, tells no `message-queued`.
    expect(queued).toBe(5);
  });

  it("leave a stream nothing of a session after its end, and each session in its order", async () => {
    const station = createStation({ offers: [offer16] });
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 64 });
    // The reply of the CSMS ends the link as it is written: its write fails late.
    let link: MemoryLink | undefined;
    link = createMemoryLink({
      intercept({ from }) {
        if (from === "csms") link?.disconnect();
        return { kind: "deliver" };
      },
    });
    const sessions = unwrap(connectMemory(station, csms, { link }));
    const other = unwrap(connectMemory(createStation({ offers: [offer16] }), csms));
    const ofSession: string[] = [];
    onEvent(sessions.csms, "write-failure", ({ type }) => void ofSession.push(type));
    onCall(sessions.csms, "BootNotification", () => accepted);
    onCall(other.csms, "BootNotification", () => accepted);
    void call(sessions.station, "BootNotification", boot);
    await call(other.station, "BootNotification", boot);
    await settle();
    // Not vacuous: the session tells of its reply after the end.
    expect(ofSession).toStrictEqual(["write-failure"]);

    const read: EndpointEvent[] = [];
    for (let index = 0; index < 64; index += 1) {
      const event = await Promise.race([stream.next(), settle().then(() => undefined)]);
      if (event === undefined || event.done === true) break;
      read.push(event.value);
    }
    await stream.return();
    expect(stream.dropped).toBe(0);
    const byConnection = new Map<string, EndpointEvent[]>();
    for (const event of read) {
      byConnection.set(event.connectionId, [
        ...(byConnection.get(event.connectionId) ?? []),
        event,
      ]);
    }
    expect(byConnection.size).toBe(2);
    for (const told of byConnection.values()) {
      expect(told[0]?.type).toBe("session-opened");
      const ofSessionOnly = told.filter(({ type }) => !type.startsWith("session-"));
      const sequences = ofSessionOnly.map(({ sequence }) => sequence);
      expect(sequences).toStrictEqual([...sequences].sort((a, b) => a - b));
    }
    const endedAt = read.findIndex(({ type }) => type === "session-ended");
    expect(endedAt).toBeGreaterThan(0);
    const { connectionId } = read[endedAt] as EndpointEvent;
    expect(read.slice(endedAt + 1).filter((event) => event.connectionId === connectionId)).toEqual(
      [],
    );
    expect(read.map(({ type }) => type)).not.toContain("write-failure");
  });

  it("of a session get its events in their order when one of them calls", async () => {
    const station = createStation({ offers: [offer16], limits: { maxMessages: 16 } });
    const csms = createCsms({ offers: [offer16] });
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);
    let calls = 0;
    onEvent(sessions.station, "message-queued", () => {
      if (calls >= 2) return;
      calls += 1;
      void call(sessions.station, "BootNotification", boot);
      void call(sessions.station, "BootNotification", boot);
    });
    const seen: number[] = [];
    onEvent(sessions.station, "message-queued", ({ sequence }) => void seen.push(sequence));

    void call(sessions.station, "BootNotification", boot);
    await settle();

    expect(seen).toStrictEqual([1, 2, 3, 4, 5]);
  });
});

describe("events of a session, as they are emitted", () => {
  const start = "2026-01-01T00:00:00.000Z";
  const occurrence = (messageId: string) =>
    ({ type: "late-response", messageId }) as unknown as Parameters<SessionEvents["emit"]>[0];

  it("are given to the listeners in their order when the clock emits while one is told", () => {
    let emitted: SessionEvents | undefined;
    let inner = false;
    const clock: Clock = {
      now: () => 0,
      date: () => {
        if (inner) {
          inner = false;
          emitted?.emit(occurrence("from-clock"));
        }
        return new Date(start);
      },
    };
    const events = createEvents(clock);
    emitted = events;
    const told: string[] = [];
    events.on(({ sequence }) => {
      told.push(`first ${sequence}`);
      if (sequence === 1) {
        inner = true;
        events.emit(occurrence("from-listener"));
      }
    });
    events.on(({ sequence }) => void told.push(`second ${sequence}`));

    events.emit(occurrence("outer"));

    // The clock dates the event of the listener after its own: 2 before 3.
    expect(told).toStrictEqual([
      "first 1",
      "second 1",
      "first 2",
      "second 2",
      "first 3",
      "second 3",
    ]);
  });

  it("are captured right after their own listeners", () => {
    const told: string[] = [];
    const events = createEvents(
      { now: () => 0, date: () => new Date(start) },
      ({ event }) => void told.push(`capture ${event.sequence}`),
    );
    const content = () => ({ code: "x", description: "", details: {} });
    events.on(({ sequence }) => {
      told.push(`listener ${sequence}`);
      if (sequence === 1) events.emit(occurrence("inner"), content);
    });

    events.emit(occurrence("outer"), content);

    expect(told).toStrictEqual(["listener 1", "capture 1", "listener 2", "capture 2"]);
  });
});
