// Several stations on one listener, followed through the CSMS's one stream of
// events (#223, scenarios 5, 8 and 9): interleaved sessions, a stream that
// is never read, and repeated reconnections that leave nothing behind. Over a
// client wired to the listener in memory, on one virtual time.
import { afterEach, describe, expect, it } from "vite-plus/test";

import { call, createCsms, createStation, events, onCall } from "../src/index.js";
import type { EndpointEvent, IdGenerator, Role } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import { createSeededIds, createVirtualTime } from "../src/testing/index.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { WebSocketConnection } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { offer16, unwrap } from "./session-peer.js";
import { memoryWire } from "./websocket-fake-client.js";
import { closeAll, later } from "./websocket-loopback.js";
import { connectionOf, ofConnection, opened } from "./websocket-secure-reconnect-fixtures.js";

afterEach(closeAll);

const at = "2026-01-01T00:00:00Z";

/** The ids of `ids`, unless the test asked for some again in `replay`. */
function replayable(ids: IdGenerator) {
  const replay: string[] = [];
  return { next: () => replay.shift() ?? ids.next(), replay };
}

/**
 * The connection ids of `past` that `endpoint` still holds: asked for each of
 * them again, its events give another one. Its live connections and those
 * between their `connection-opened` and `connection-closed` hold theirs.
 */
function held(
  endpoint: object,
  role: Role,
  ids: ReturnType<typeof replayable>,
  past: readonly (string | undefined)[],
) {
  const { events: told } = endpointInternals(endpoint, role);
  return past.filter((id) => {
    if (id === undefined) return true;
    ids.replay.push(id);
    return told.connectionId() !== id;
  });
}

/**
 * A 1.6 CSMS that answers Heartbeat, listening over {@link memoryWire} with
 * `listening` on one virtual time, and `station`, which connects a 1.6
 * station there, reconnecting with no delay unless told otherwise. Both
 * sides ping every `pingIntervalMs`, never by default. `told` keeps every
 * event of the CSMS; everything is closed in the next `closeAll`.
 */
function bench(
  listening: Pick<Parameters<typeof listenWebSocket>[1], "duplicates" | "limits"> = {},
  pingIntervalMs = 0,
) {
  const pings = { pingIntervalMs };
  const time = createVirtualTime();
  const wire = memoryWire();
  const ids = replayable(createSeededIds(1));
  const csms = createCsms({ offers: [offer16], clock: time.clock, scheduler: time.scheduler, ids });
  const told: EndpointEvent[] = [];
  endpointInternals(csms, "csms").events.on((event) => told.push(event));
  const listener = listenWebSocket(csms, {
    server: wire.server,
    ...listening,
    limits: { ...pings, ...listening.limits },
    onConnection: ({ session }) => void onCall(session, "Heartbeat", () => ({ currentTime: at })),
  });
  later(() => close(listener));
  let seed = 100;
  const station = async (identity: string, reconnect = true) => {
    const stationIds = replayable(createSeededIds((seed += 1)));
    const endpoint = createStation({
      offers: [offer16],
      clock: time.clock,
      scheduler: time.scheduler,
      ids: stationIds,
    });
    const own: EndpointEvent[] = [];
    endpointInternals(endpoint, "station").events.on((event) => own.push(event));
    const result = await connectWebSocket(endpoint, {
      url: "ws://csms/ocpp",
      identity,
      client: wire.client,
      limits: pings,
      ...(reconnect && { reconnect: { backoff: () => 0 } }),
    });
    if (result.ok) later(() => close(result.value));
    return { endpoint, ids: stationIds, result, told: own };
  };
  return { time, wire, ids, csms, told, listener, station, flush: () => time.advance(0) };
}

type Station16 = ReturnType<typeof createStation<readonly [typeof offer16]>>;

const heartbeat = (connection: WebSocketConnection<Station16>) =>
  call(connection.session, "Heartbeat", {});

/** The lifecycle of a connection, outside its frames. */
const LIFE: readonly string[] = [
  "connection-opened",
  "session-opened",
  "session-ended",
  "connection-closed",
];

/**
 * What scenario 5 asks of `stream`, the events of a CSMS whose four
 * connections (CP2 twice) interleaved while a duplicate of CP2 was refused.
 */
function expectInterleaved(stream: readonly EndpointEvent[]) {
  // One number per event over the whole stream, refusals included.
  const numbers = stream.map(({ endpointSequence }) => endpointSequence);
  expect(numbers).toStrictEqual(numbers.map((_, index) => index + 1));
  const rejected = stream.filter(({ type }) => type === "handshake-rejected");
  expect(rejected).toStrictEqual([
    expect.objectContaining({ identity: "CP2", failure: { kind: "duplicate-identity" } }),
  ]);
  expect(rejected.some((event) => connectionOf(event) !== undefined)).toBe(false);

  const ids = opened(stream);
  expect(ids).toHaveLength(4);
  for (const id of ids) {
    const own = stream.filter((event) => connectionOf(event) === id);
    // Each connection in its own order, its frames within its session.
    expect(ofConnection(stream, id).filter((type) => LIFE.includes(type))).toStrictEqual(LIFE);
    const types = own.map(({ type }) => type);
    const frames = types.flatMap((type, index) => (type === "frame" ? [index] : []));
    expect(frames.length).toBeGreaterThan(0);
    expect(Math.min(...frames)).toBeGreaterThan(types.indexOf("session-opened"));
    expect(Math.max(...frames)).toBeLessThan(types.indexOf("session-ended"));
    expect(new Set(own.map(({ identity }) => identity)).size).toBe(1);
  }
  expect(stream.filter(({ type }) => type === "session-opened")).toHaveLength(4);
  expect(stream.filter(({ type }) => type === "session-ended")).toHaveLength(4);
  // CP2's two connections, one after the other.
  const cp2Ids = stream.flatMap((event) =>
    event.type === "connection-opened" && event.identity === "CP2" ? [event.connectionId] : [],
  );
  expect(cp2Ids).toHaveLength(2);
  // Interleaved indeed: some event of another connection lies within each
  // connection's span. Which one, the test does not say.
  for (const id of ids) {
    const span = stream.flatMap((event, index) => (connectionOf(event) === id ? [index] : []));
    const within = stream.slice(Math.min(...span), Math.max(...span) + 1);
    expect(within.some((event) => ![id, undefined].includes(connectionOf(event)))).toBe(true);
  }
}

describe("the one stream of a CSMS with several stations", () => {
  it("keeps each connection in order and pairs each session-opened with one session-ended", async () => {
    const { csms, told, station, wire, flush, listener } = bench({ duplicates: "refuse" });
    // The public stream, opened before the activity and read once it is over,
    // large enough to drop nothing.
    const stream = events(csms, { buffer: 4096 });
    const stations = [await station("CP1"), await station("CP2"), await station("CP3")];
    const [cp1, cp2, cp3] = stations.map(({ result }) => unwrap(result));
    if (cp1 === undefined || cp2 === undefined || cp3 === undefined) throw new Error("Missing");

    // Interleaved: calls of all three in flight together, a duplicate of CP2
    // refused meanwhile, then CP2 dropped while CP1 calls, and reconnected.
    const [first, duplicate] = await Promise.all([
      Promise.all([cp1, cp2, cp3, cp1, cp3].map(heartbeat)),
      station("CP2", false),
    ]);
    expect(duplicate.result).toMatchObject({ ok: false, error: { kind: "http-status" } });
    const during = heartbeat(cp1);
    wire.drop("/ocpp/CP2");
    await flush();
    const then = await Promise.all([during, ...[cp2, cp3, cp2, cp1].map(heartbeat)]);
    for (const result of [...first, ...then]) expect(result).toMatchObject({ ok: true });
    expect(cp2.state).toBe("connected");

    for (const connection of [cp1, cp2, cp3]) await close(connection);
    await close(listener);
    await flush();

    // What the stream holds now, without waiting for more: the recorder
    // counts how many to read.
    const read: EndpointEvent[] = [];
    for (let index = 0; index < told.length; index += 1) {
      const next = await stream.next();
      if (next.done === true) break;
      read.push(next.value);
    }
    expect(stream.dropped).toBe(0);
    await stream.return();
    expectInterleaved(read);
    expectInterleaved(told);
  });
});

describe("a stream of a CSMS that no one reads", () => {
  it("drops what its buffer cannot hold while every call resolves and every station reconnects", async () => {
    const { csms, told, station, wire, flush } = bench();
    const stream = events(csms, { buffer: 1 });
    const stations = [await station("CP1"), await station("CP2"), await station("CP3")];
    const connections = stations.map(({ result }) => unwrap(result));

    const results = [];
    for (const round of [0, 1]) {
      if (round === 1) {
        wire.drop();
        await flush();
      }
      results.push(
        ...(await Promise.all(
          connections.flatMap((connection) => [1, 2, 3].map(() => heartbeat(connection))),
        )),
      );
    }

    expect(results).toHaveLength(18);
    for (const result of results) expect(result).toMatchObject({ ok: true });
    for (const { told: own } of stations) {
      expect(opened(own)).toHaveLength(2);
      expect(own.filter(({ type }) => type === "reconnect-scheduled")).toHaveLength(1);
    }
    expect(opened(told)).toHaveLength(6);
    // It kept the first event, and counted every other one as dropped.
    expect(stream.dropped).toBeGreaterThan(0);
    expect(stream.dropped).toBe(told.length - 1);
    expect(await stream.next()).toStrictEqual({ done: false, value: told[0] });
    await stream.return();
  });
});

describe("reconnecting a station 50 times", () => {
  // Structural proxies, never the heap: each collection is probed through
  // what it changes, since none has an accessor. A listener that let one
  // grow would refuse a reconnection: maxConnections 1 counts its pending
  // handshakes and live connections, and "refuse" its identity claims. Each
  // side pings, so that a connection left behind keeps a timer.
  it("leaves the listener, the endpoints, the history and the timers as they were", async () => {
    const { time, wire, ids, csms, told, station, flush, listener } = bench(
      { duplicates: "refuse", limits: { maxConnections: 1, maxPendingHandshakes: 1 } },
      60_000,
    );
    const { historyOf } = endpointInternals(csms, "csms");
    // The history of cp1, before its first connection: released at once.
    const before = historyOf("cp1");
    before.release();
    const cp1 = await station("cp1");
    const connection = unwrap(cp1.result);
    expect(await heartbeat(connection)).toMatchObject({ ok: true });
    // The pings of both sides, and nothing else.
    const baseline = time.pending;
    expect(baseline).toBe(2);

    for (let cycle = 0; cycle < 50; cycle += 1) {
      wire.drop();
      await flush();
      expect(connection.state).toBe("connected");
      expect(await heartbeat(connection)).toMatchObject({ ok: true });
      expect(time.pending).toBe(baseline);
    }
    // The listener refused none of them, and still holds its limit: a second
    // station is refused while cp1 is connected.
    expect(told.filter(({ type }) => type === "handshake-rejected" || type === "limit")).toEqual(
      [],
    );
    expect(opened(told)).toHaveLength(51);
    expect(opened(cp1.told)).toHaveLength(51);
    const second = await station("cp2", false);
    expect(second.result).toMatchObject({ ok: false });
    expect(told.at(-1)).toMatchObject({
      type: "handshake-rejected",
      failure: { kind: "limit", bound: "connections" },
    });
    // One history for cp1 over its 51 connections.
    const kept = historyOf("cp1");
    kept.release();
    expect(kept.history).toBe(before.history);

    await close(connection);
    await close(listener);
    await flush();
    expect(time.pending).toBe(0);
    // Neither endpoint holds any of the connection ids it gave.
    expect(held(csms, "csms", ids, opened(told))).toStrictEqual([]);
    expect(held(cp1.endpoint, "station", cp1.ids, opened(cp1.told))).toStrictEqual([]);
    // Released by its last connection: identities disconnected after it push
    // its history out (1024 are retained).
    for (let index = 0; index <= 1024; index += 1) historyOf(`other-${index}`).release();
    expect(historyOf("cp1").history).not.toBe(before.history);
  });
});
