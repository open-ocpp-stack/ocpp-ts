// Nominal sessions of this SDK under the fault plan of `/testing` (#33, ADR
// 0018), over real sockets on the loopback: a station under test behind a
// faulty client, a CSMS under test behind a faulty server. Each case reads the
// trace for what the wire carried, and the session for what it concluded.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import { createFaultyClient, createFaultyServer } from "../src/testing/index.js";
import type { FaultPlan, FaultRecord, FaultTrace } from "../src/testing/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback } from "./websocket-loopback.js";
import { offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const noPing = { pingIntervalMs: 0 };
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const deadlines = { responseMs: 300 };

/** A nominal 1.6 CSMS that answers Heartbeat, behind `server` when given. */
async function csmsUnderTest(plan?: FaultPlan) {
  const sessions: unknown[] = [];
  const handled: string[] = [];
  const bind: Middleware = (context, next) => {
    if (!sessions.includes(context.session)) {
      sessions.push(context.session);
      untyped(onCall, context.session, "Heartbeat", () => {
        handled.push("Heartbeat");
        return heartbeat;
      });
    }
    return next();
  };
  const csms = createCsms({ offers: [offer16], middleware: [bind], deadlines });
  const { server, url } = await loopback();
  const faulty = plan === undefined ? undefined : createFaultyServer(server, { plan });
  const listener = listenWebSocket(csms, { server: faulty?.server ?? server, limits: noPing });
  later(() => close(listener));
  return { url, sessions, handled, trace: faulty?.trace };
}

/** A nominal 1.6 station, behind a faulty client when `plan` is given. */
async function stationUnderTest(url: string, identity: string, plan?: FaultPlan) {
  const base = wsClient(WebSocket);
  const faulty = plan === undefined ? undefined : createFaultyClient(base, { plan });
  const connection = unwrap(
    await connectWebSocket(createStation({ offers: [offer16], deadlines }), {
      url: `${url}/ocpp`,
      identity,
      client: faulty?.client ?? base,
      limits: noPing,
    }),
  );
  later(() => close(connection));
  return { session: connection.session, trace: faulty?.trace };
}

const isReply = (text: string) => text.startsWith("[3,") || text.startsWith("[4,");
const deliveries = (trace: FaultTrace | undefined, direction: "sent" | "received") =>
  (trace?.records() ?? [])
    .filter(
      (record): record is Extract<FaultRecord, { type: "delivery" }> => record.type === "delivery",
    )
    .filter((record) => record.direction === direction)
    .map((record) => record.text);

describe("a station under test, behind a faulty client", () => {
  it("does not take a reply the network lost for one, and sends again in order", async () => {
    const csms = await csmsUnderTest();
    let replies = 0;
    const { session, trace } = await stationUnderTest(csms.url, "CP1", ({ direction, text }) =>
      direction === "received" && isReply(text) && replies++ === 0
        ? { kind: "drop" }
        : { kind: "deliver" },
    );
    const lost = await untyped(call, session, "Heartbeat", {});
    expect(lost).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown", reason: "response-deadline" },
    });
    // The CSMS did answer: the evidence says the wire had it and the core did not.
    expect(csms.handled).toEqual(["Heartbeat"]);
    expect(deliveries(trace, "received").filter(isReply)).toEqual([]);
    expect(await untyped(call, session, "Heartbeat", {})).toEqual({ ok: true, value: heartbeat });
  });

  it("settles a call once when its reply is duplicated", async () => {
    const csms = await csmsUnderTest();
    const { session, trace } = await stationUnderTest(csms.url, "CP1", ({ direction, text }) =>
      direction === "received" && isReply(text)
        ? { kind: "duplicate", copies: 2 }
        : { kind: "deliver" },
    );
    expect(await untyped(call, session, "Heartbeat", {})).toEqual({ ok: true, value: heartbeat });
    expect(await untyped(call, session, "Heartbeat", {})).toEqual({ ok: true, value: heartbeat });
    expect(deliveries(trace, "received").filter(isReply)).toHaveLength(6);
  });

  it("does not let a late reply settle the next call", async () => {
    const csms = await csmsUnderTest();
    let replies = 0;
    const { session } = await stationUnderTest(csms.url, "CP1", ({ direction, text }) =>
      direction === "received" && isReply(text) && replies++ === 0
        ? { kind: "delay", ms: 450 }
        : { kind: "deliver" },
    );
    const first = await untyped(call, session, "Heartbeat", {});
    expect(first).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
    // The late reply arrives while the second call waits for its own.
    expect(await untyped(call, session, "Heartbeat", {})).toEqual({ ok: true, value: heartbeat });
  });

  it("refuses a reply rewritten into a payload its schema excludes", async () => {
    const csms = await csmsUnderTest();
    const { session } = await stationUnderTest(csms.url, "CP1", ({ direction, text }) => {
      if (direction !== "received" || !text.startsWith("[3,")) return { kind: "deliver" };
      const [, id] = JSON.parse(text) as [number, string];
      return { kind: "rewrite", text: JSON.stringify([3, id, { currentTime: 7 }]) };
    });
    expect(await untyped(call, session, "Heartbeat", {})).toMatchObject({
      ok: false,
      error: { kind: "invalid-response" },
    });
  });

  it("ends with the code the plan chose", async () => {
    const csms = await csmsUnderTest();
    const { session, trace } = await stationUnderTest(csms.url, "CP1", ({ direction }) =>
      direction === "sent" ? { kind: "close", code: 4000, deliver: false } : { kind: "deliver" },
    );
    expect(await untyped(call, session, "Heartbeat", {})).toMatchObject({ ok: false });
    expect(csms.handled).toEqual([]);
    expect(trace?.records()).toContainEqual(
      expect.objectContaining({
        type: "decision",
        action: { kind: "close", code: 4000, deliver: false },
      }),
    );
  });
});

describe("a CSMS under test, behind a faulty server", () => {
  it("faults the station the plan names and spares the other", async () => {
    const csms = await csmsUnderTest(({ info, direction }) =>
      info?.path === "/ocpp/CP1" && direction === "sent" ? { kind: "drop" } : { kind: "deliver" },
    );
    const faulted = await stationUnderTest(csms.url, "CP1");
    const spared = await stationUnderTest(csms.url, "CP2");
    expect(await untyped(call, spared.session, "Heartbeat", {})).toEqual({
      ok: true,
      value: heartbeat,
    });
    expect(await untyped(call, faulted.session, "Heartbeat", {})).toMatchObject({
      ok: false,
      error: { kind: "outcome-unknown" },
    });
    // Both reached the CSMS handler: only CP1's answers were lost.
    expect(csms.handled).toEqual(["Heartbeat", "Heartbeat"]);
    const connections = new Set(
      csms
        .trace!.records()
        .filter((record) => record.type === "decision")
        .map((record) => record.connection),
    );
    expect(connections.size).toBe(2);
  });

  it("runs the handler once for a duplicated CALL, and answers both with one reply", async () => {
    const csms = await csmsUnderTest(({ direction, text }) =>
      direction === "received" && text.startsWith("[2,")
        ? { kind: "duplicate" }
        : { kind: "deliver" },
    );
    const station = await stationUnderTest(csms.url, "CP1");
    const result = await untyped(call, station.session, "Heartbeat", {});
    // Until ADR 0021 the copy was refused with a CALLERROR of the same id, which
    // settled the station's call before the handler's CALLRESULT.
    expect(result).toEqual({ ok: true, value: heartbeat });
    // The replies are written in order: one to a copy would come before the next.
    expect(await untyped(call, station.session, "Heartbeat", {})).toMatchObject({ ok: true });
    expect(csms.handled).toEqual(["Heartbeat", "Heartbeat"]);
    const received = deliveries(csms.trace, "received").filter((text) => text.startsWith("[2,"));
    expect(received).toHaveLength(4);
    const sent = deliveries(csms.trace, "sent").map((text) => JSON.parse(text)[0]);
    expect(sent).toEqual([3, 3]);
  });
});
