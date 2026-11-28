// The events of an endpoint as an `AsyncIterable` with a bounded
// buffer (ADR 0016, #28).
import { describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, events, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointEventsOf } from "../src/rpc/endpoint.js";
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
      new TypeError("An event stream needs an endpoint that createStation or createCsms created"),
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

  // What bounds the size of an event held (#214): its peer strings are bounded (#213).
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
});
