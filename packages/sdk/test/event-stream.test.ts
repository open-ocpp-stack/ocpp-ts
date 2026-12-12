// The events of an endpoint as an `AsyncIterable` with a bounded
// buffer (ADR 0016, #28).
import { describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, events, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointEventsOf } from "../src/rpc/endpoint.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectMemory, createMemoryLink } from "../src/transports/memory.js";
import { accepted, boot, offer16, unwrap } from "./session-peer.js";

/** Lets the memory link deliver what was written. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const endpoints = () => ({
  station: createStation({ offers: [offer16] }),
  csms: createCsms({ offers: [offer16] }),
});

/** Every event of `endpoint` from now on, through listeners. */
function record(endpoint: object): EndpointEvent[] {
  const told: EndpointEvent[] = [];
  for (const type of ["session-opened", "session-ended", "message-queued", "frame"] as const) {
    onEvent(endpoint as never, type, (event: EndpointEvent) => {
      told.push(event);
    });
  }
  return told;
}

/** How many listeners `endpoint` has, from now on: a spy on its events. */
function countListeners(endpoint: object): () => number {
  const internal = endpointEventsOf(endpoint);
  if (internal === undefined) throw new TypeError("Expected an endpoint");
  const on = internal.on.bind(internal);
  let live = 0;
  internal.on = (listener) => {
    live += 1;
    const off = on(listener);
    return () => {
      live -= 1;
      off();
    };
  };
  return () => live;
}

/** What a stream holds now, without waiting for more. */
async function drain<E>(stream: AsyncIterator<E>, count: number): Promise<E[]> {
  const read: E[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = await stream.next();
    if (next.done === true) break;
    read.push(next.value);
  }
  return read;
}

/** Opens a session, has the station send a BootNotification, and lets it settle. */
async function boot1(
  station: ReturnType<typeof endpoints>["station"],
  csms: ReturnType<typeof endpoints>["csms"],
) {
  const sessions = unwrap(connectMemory(station, csms));
  onCall(sessions.csms, "BootNotification", () => accepted);
  await call(sessions.station, "BootNotification", boot);
  await settle();
  return sessions;
}

describe("a stream of events", () => {
  it("keeps the events told before the first read, in their order", async () => {
    const { station, csms } = endpoints();
    const told = record(station);
    const stream = events(station, { buffer: 64 });
    await boot1(station, csms);

    expect(told.length).toBeGreaterThan(3);
    expect(await drain(stream, told.length)).toStrictEqual(told);
    expect(stream.dropped).toBe(0);
  });

  it("drops the newest events past its buffer, and counts them", async () => {
    const { station, csms } = endpoints();
    const told = record(station);
    const stream = events(station, { buffer: 2 });
    await boot1(station, csms);

    expect(told.length).toBeGreaterThan(2);
    expect(stream.dropped).toBe(told.length - 2);
    expect(await drain(stream, 2)).toStrictEqual(told.slice(0, 2));
    // Read: room again for the next ones.
    const link = createMemoryLink();
    unwrap(connectMemory(station, createCsms({ offers: [offer16] }), { link }));
    const next = await stream.next();
    expect(next).toStrictEqual({ done: false, value: told.at(-1) });
    expect(next.value).toMatchObject({ type: "session-opened" });
    expect(stream.dropped).toBe(told.length - 3);
  });

  it("holds no more than its buffer under a burst, whatever the reader does", async () => {
    const { station, csms } = endpoints();
    const stream = events(csms, { buffer: 3 });
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);
    await Promise.all(
      Array.from({ length: 20 }, () => call(sessions.station, "BootNotification", boot)),
    );
    await settle();

    // session-opened, then each CALL received and its reply queued and sent.
    expect(stream.dropped).toBe(1 + 20 * 3 - 3);
    const read = await drain(stream, 3);
    expect(read.map(({ type }) => type)).toStrictEqual([
      "session-opened",
      "frame",
      "message-queued",
    ]);
    // The fourth read waits: nothing more was kept.
    let settled = false;
    void stream.next().then(() => {
      settled = true;
    });
    await settle();
    expect(settled).toBe(false);
    await stream.return();
    expect(settled).toBe(true);
  });

  it("gives a pending read the next event, outside its buffer", async () => {
    const { station, csms } = endpoints();
    const stream = events(station, { buffer: 1 });
    const pending = stream.next();
    unwrap(connectMemory(station, csms));
    expect(await pending).toMatchObject({ done: false, value: { type: "session-opened" } });
    expect(stream.dropped).toBe(0);
  });

  it("ends a pending read and drops what it holds on return", async () => {
    const { station, csms } = endpoints();
    const stream = events(station, { buffer: 8 });
    const first = stream.next();
    const second = stream.next();
    await stream.return();
    expect(await first).toStrictEqual({ done: true, value: undefined });
    expect(await second).toStrictEqual({ done: true, value: undefined });
    unwrap(connectMemory(station, csms));
    expect(await stream.next()).toStrictEqual({ done: true, value: undefined });
    expect(await stream.return()).toStrictEqual({ done: true, value: undefined });
  });

  it("stops listening when a loop breaks out of it", async () => {
    const { station, csms } = endpoints();
    const live = countListeners(station);
    const stream = events(station, { buffer: 1 });
    expect(live()).toBe(1);
    const link = createMemoryLink();
    unwrap(connectMemory(station, csms, { link }));
    for await (const event of stream) {
      expect(event.type).toBe("session-opened");
      break;
    }
    expect(live()).toBe(0);
    // Neither kept nor counted: the stream no longer listens.
    await boot1(station, createCsms({ offers: [offer16] }));
    link.disconnect();
    expect(stream.dropped).toBe(0);
    expect(await stream.next()).toStrictEqual({ done: true, value: undefined });
  });

  it("keeps only the types asked for, and counts only those it drops", async () => {
    const { station, csms } = endpoints();
    const told = record(station);
    const stream = events(station, { buffer: 2, types: ["session-opened", "message-queued"] });
    await boot1(station, csms);

    const kept = told.filter(({ type }) => type === "session-opened" || type === "message-queued");
    expect(kept).toHaveLength(2);
    expect(await drain(stream, 2)).toStrictEqual(kept);
    expect(stream.dropped).toBe(0);
  });

  it("refuses a session: its stream would never end", () => {
    const { station, csms } = endpoints();
    const sessions = unwrap(connectMemory(station, csms));
    expect(() => events(sessions.station as never, { buffer: 8 })).toThrow(
      new TypeError(
        "An event stream needs an endpoint that createStation, createCsms or createSoapEndpoint created",
      ),
    );
  });

  it("is its own iterator, frozen, with a dropped count that cannot be set", () => {
    const { station } = endpoints();
    const stream = events(station, { buffer: 1 });
    expect(stream[Symbol.asyncIterator]()).toBe(stream);
    expect(Object.isFrozen(stream)).toBe(true);
    expect(() => {
      (stream as { dropped: number }).dropped = 1;
    }).toThrow(TypeError);
    void stream.return();
  });

  // The message id a peer chooses is bounded before any event (#213).
  it("holds a refused frame with an over-long id cut to 37 code units", async () => {
    const { station, csms } = endpoints();
    const stream = events(csms, { buffer: 4, types: ["refused-frame"] });
    const link = createMemoryLink();
    unwrap(connectMemory(station, csms, { link }));
    await link.station.write(JSON.stringify([7, "x".repeat(4096), {}]));
    await settle();

    const [event] = await drain(stream, 1);
    expect(event).toMatchObject({ type: "refused-frame", messageId: `${"x".repeat(36)}…` });
    expect((event as { messageId: string }).messageId).toHaveLength(37);
    void stream.return();
  });

  it("refuses a buffer that is not a safe integer from 1, and options of another type", () => {
    const { station } = endpoints();
    for (const buffer of [0, -1, 1.5, Number.NaN, Infinity, 2 ** 53, "1"]) {
      expect(() => events(station, { buffer: buffer as number })).toThrow(
        new RangeError("The buffer of an event stream must be a safe integer from 1"),
      );
    }
    expect(() => events(station, undefined as never)).toThrow(
      new TypeError("The options of an event stream must be an object"),
    );
    for (const types of ["frame", [], [1], ["frame", null], [["frame"]]]) {
      expect(() => events(station, { buffer: 1, types: types as never })).toThrow(
        new TypeError("The types of an event stream must be a non-empty array of strings"),
      );
    }
    expect(() => events({} as never, { buffer: 1 })).toThrow(TypeError);
  });

  it("refuses a byte budget that is not a safe integer from 1", () => {
    const { station } = endpoints();
    for (const bufferBytes of [0, -1, 1.5, Number.NaN, Infinity, 2 ** 53, "1", null]) {
      expect(() => events(station, { buffer: 1, bufferBytes: bufferBytes as number })).toThrow(
        new RangeError("The byte budget of an event stream must be a safe integer from 1"),
      );
    }
    void events(station, { buffer: 1, bufferBytes: 1 }).return();
  });
});

/** The size a stream counts for an event: the UTF-8 length of its JSON text. */
const sizeOf = (event: EndpointEvent): number =>
  new TextEncoder().encode(JSON.stringify(event)).length;

/** Opens a session on `csms` for each identity, in their order, from its own station. */
function openAll(csms: ReturnType<typeof endpoints>["csms"], identities: readonly string[]) {
  for (const identity of identities) {
    unwrap(connectMemory(createStation({ offers: [offer16] }), csms, { identity }));
  }
}

/**
 * The sizes of the `session-opened` events of a CSMS that opens a session for each
 * identity, measured on a twin: an event differs from its twin's only by its
 * `connectionId` (a UUID) and `at` (an ISO date), of the same lengths. Both number
 * their events alike, so the `endpointSequence` each carries is the same.
 */
function openedSizes(identities: readonly string[]): number[] {
  const twin = createCsms({ offers: [offer16] });
  const told = record(twin);
  openAll(twin, identities);
  return told.filter(({ type }) => type === "session-opened").map(sizeOf);
}

/** Whether a read of `stream` settles before the memory link has delivered. */
async function settlesNow(stream: AsyncIterator<unknown>): Promise<boolean> {
  let settled = false;
  void stream.next().then(() => {
    settled = true;
  });
  await settle();
  return settled;
}

/** What `stream` keeps now: each read that settles at once. Leaves one read waiting. */
async function keptNow<E>(stream: AsyncIterator<E>): Promise<E[]> {
  const kept: E[] = [];
  for (;;) {
    let result: IteratorResult<E> | undefined;
    void stream.next().then((next) => {
      result = next;
    });
    await settle();
    if (result === undefined || result.done === true) return kept;
    kept.push(result.value);
  }
}

const opened = ["session-opened"] as const;

describe("the byte budget of a stream of events (#214)", () => {
  it("keeps an event whose size equals what is left of the budget", async () => {
    const identities = ["first", "second"];
    const [first, second] = openedSizes(identities) as [number, number];
    const csms = createCsms({ offers: [offer16] });
    const told = record(csms);
    const stream = events(csms, { buffer: 64, bufferBytes: first + second, types: opened });
    openAll(csms, identities);

    const openedEvents = told.filter(({ type }) => type === "session-opened");
    // The size counts every field of the event, `endpointSequence` included (#221).
    expect(
      openedEvents.every((event) => JSON.stringify(event).includes('"endpointSequence":')),
    ).toBe(true);
    expect(openedEvents.map(sizeOf)).toStrictEqual([first, second]);
    expect(stream.dropped).toBe(0);
    expect((await drain(stream, 2)).map(({ identity }) => identity)).toStrictEqual(identities);
    void stream.return();
  });

  it("drops an event one byte larger than what is left of the budget, and counts it", async () => {
    const identities = ["first", "second"];
    const [first, second] = openedSizes(identities) as [number, number];
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 64, bufferBytes: first + second - 1, types: opened });
    openAll(csms, identities);

    expect(stream.dropped).toBe(1);
    expect(await stream.next()).toMatchObject({ value: { identity: "first" } });
    expect(await settlesNow(stream)).toBe(false);
    void stream.return();
  });

  it("drops an event larger than the whole budget, even with nothing kept", async () => {
    const [size] = openedSizes(["station"]) as [number];
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 64, bufferBytes: size - 1, types: opened });
    openAll(csms, ["station"]);

    expect(stream.dropped).toBe(1);
    expect(await settlesNow(stream)).toBe(false);
    void stream.return();
  });

  it("still bounds the count of events within the byte budget", async () => {
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 1, bufferBytes: 2 ** 20, types: opened });
    openAll(csms, ["first", "second", "third"]);

    expect(stream.dropped).toBe(2);
    expect(await stream.next()).toMatchObject({ value: { identity: "first" } });
    expect(await settlesNow(stream)).toBe(false);
    void stream.return();
  });

  it("gives back the size of an event once it is read", async () => {
    // A 1.6 identity has no maximum in the SDK: only the budget bounds it.
    const identities = ["a".repeat(1000), "b".repeat(1000), "c".repeat(1000)];
    const [size] = openedSizes(identities.slice(0, 1)) as [number];
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 64, bufferBytes: size, types: opened });
    openAll(csms, identities.slice(0, 2));
    expect(stream.dropped).toBe(1);

    expect(await stream.next()).toMatchObject({ value: { identity: identities[0] } });
    openAll(csms, identities.slice(2));
    expect(stream.dropped).toBe(1);
    expect(await stream.next()).toMatchObject({ value: { identity: identities[2] } });
    void stream.return();
  });

  it("gives a pending read an event larger than the budget: it is not kept", async () => {
    const [size] = openedSizes(["station"]) as [number];
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 1, bufferBytes: size - 1, types: opened });
    const pending = stream.next();
    openAll(csms, ["station"]);
    expect(await pending).toMatchObject({ done: false, value: { identity: "station" } });
    expect(stream.dropped).toBe(0);
    void stream.return();
  });

  it("keeps nothing and ends every read once returned", async () => {
    const [size] = openedSizes(["station"]) as [number];
    const csms = createCsms({ offers: [offer16] });
    const stream = events(csms, { buffer: 64, bufferBytes: size, types: opened });
    openAll(csms, ["station"]);
    await stream.return();
    expect(await stream.next()).toStrictEqual({ done: true, value: undefined });
    openAll(csms, ["station"]);
    expect(stream.dropped).toBe(0);
    expect(await stream.next()).toStrictEqual({ done: true, value: undefined });
  });

  it("keeps at most its budget for a reader that never reads, and counts the rest", async () => {
    const { station, csms } = endpoints();
    const told = record(csms);
    const bufferBytes = 1024;
    const stream = events(csms, { buffer: 1024, bufferBytes });
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);
    await Promise.all(
      Array.from({ length: 20 }, () => call(sessions.station, "BootNotification", boot)),
    );
    await settle();

    const kept = await keptNow(stream);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.map(sizeOf).reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(bufferBytes);
    expect(stream.dropped).toBe(told.length - kept.length);
    // Kept in their order, and never taken back: the first ones are there.
    expect(kept[0]).toBe(told[0]);
    expect(told.filter((event) => kept.includes(event))).toStrictEqual(kept);
    await stream.return();
  });

  it("never holds up the calls of its endpoint when full by bytes and never read", async () => {
    const time = createVirtualTime();
    const ports = { clock: time.clock, scheduler: time.scheduler };
    const station = createStation({ offers: [offer16], ...ports });
    const csms = createCsms({ offers: [offer16], ...ports });
    const stream = events(csms, { buffer: 1024, bufferBytes: 1 });
    const sessions = unwrap(connectMemory(station, csms));
    onCall(sessions.csms, "BootNotification", () => accepted);

    const settled: number[] = [];
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        call(sessions.station, "BootNotification", boot).then((result) => {
          settled.push(index);
          return result;
        }),
      ),
    );
    expect(results.every(({ ok }) => ok)).toBe(true);
    expect(settled).toStrictEqual(Array.from({ length: 20 }, (_, index) => index));
    expect(time.clock.now()).toBe(0);
    // session-opened, then each CALL received and its reply queued and sent.
    expect(stream.dropped).toBe(1 + 20 * 3);
    await stream.return();
  });
});
