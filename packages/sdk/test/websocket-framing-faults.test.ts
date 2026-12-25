// What an SDK endpoint reports when its peer breaks RFC 6455 framing (#285,
// T36), next to what it reports for invalid OCPP in a valid TEXT frame. The
// faults come from the lower-layer adapter, qualified on its own by
// `lower-layer-adapter.test.ts`; the endpoint runs on `ws` here, and on
// `Bun.serve` in `websocket-framing-faults-bun.ts`. A framing fault fails the
// connection: the runtime sends the close code of the fault, no message reaches
// the session, and the endpoint reports that this side closed it with that
// code. Invalid OCPP in a valid frame is answered, and the connection stays.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { TOO_BIG, bunFailures } from "../src/transports/websocket/adapters/bun-server.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeCodeOf, encodeFrame, KEY, OPCODE } from "./lower-layer/frames.js";
import { framingFaults, validFramings } from "./lower-layer/framing-faults.js";
import type { Direction, FramingCase } from "./lower-layer/framing-faults.js";
import { rawClient, rawServer } from "./lower-layer/raw-peer.js";
import type { RawConnection } from "./lower-layer/raw-peer.js";
import { closeAll, later, loopback, spyClient, spyServer, until } from "./websocket-loopback.js";
import { offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };

/** An SDK endpoint, its raw peer, and what the endpoint reported and handled. */
interface Side {
  readonly raw: RawConnection;
  /** The CALL the peer sends, which the endpoint handles, and its answer. */
  readonly call: string;
  readonly answer: string;
  /** The endpoint's connection events, summarised. */
  readonly told: string[];
  /** How many times the handler of `call` ran. */
  readonly handled: () => number;
  /** Starts a close of this side. */
  readonly closeLocally: () => void;
  /** The code of the close this side starts: 1001 for a listener, 1000 for a connection. */
  readonly localCode: number;
  /** What the runtime's socket told its listener, error codes included. */
  readonly seen: string[];
}

const summary = (event: EndpointEvent): string => {
  if (event.type === "connection-closed") {
    return `connection-closed ${event.code} ${event.clean ? "clean" : "not-clean"} ${event.initiator}`;
  }
  if (event.type === "session-ended") return `session-ended ${event.initiator}`;
  return event.type;
};

function record(endpoint: Parameters<typeof onEvent>[0]): string[] {
  const told: string[] = [];
  for (const type of ["session-ended", "connection-closed", "limit"] as const) {
    onEvent(endpoint, type, (event) => told.push(summary(event)));
  }
  return told;
}

/** An SDK CSMS behind listenWebSocket on ws, and a raw station. */
async function csms(): Promise<Side> {
  let handled = 0;
  const endpoint = createCsms({
    offers: [offer16],
    middleware: [
      (context, next) => {
        untyped(onCall, context.session, "Heartbeat", () => {
          handled += 1;
          return heartbeat;
        });
        return next();
      },
    ],
  });
  const told = record(endpoint);
  const seen: string[] = [];
  const { server, url } = await loopback();
  const listener = listenWebSocket(endpoint, {
    server: spyServer(server, seen),
    limits: { pingIntervalMs: 0 },
  });
  later(() => close(listener));
  const raw = await rawClient(`${url}/ocpp/CP1`, "ocpp1.6");
  later(() => raw.destroy());
  return {
    closeLocally: () => void close(listener),
    localCode: 1001,
    seen,
    raw,
    call: '[2,"\u00e91","Heartbeat",{}]',
    answer: `[3,"\u00e91",${JSON.stringify(heartbeat)}]`,
    told,
    handled: () => handled,
  };
}

/** An SDK station behind connectWebSocket on ws, and a raw CSMS. */
async function station(): Promise<Side> {
  const server = await rawServer();
  later(() => server.close());
  const endpoint = createStation({ offers: [offer16] });
  const told = record(endpoint);
  const seen: string[] = [];
  const accepted = server.accepted();
  const connection = unwrap(
    await connectWebSocket(endpoint, {
      url: `${server.url}/ocpp`,
      identity: "CP1",
      client: spyClient(wsClient(WebSocket), seen),
      limits: { pingIntervalMs: 0 },
    }),
  );
  later(() => close(connection));
  let handled = 0;
  untyped(onCall, connection.session, "ClearCache", () => {
    handled += 1;
    return { status: "Accepted" };
  });
  const raw = await accepted;
  // First: the raw CSMS answers no close, so the station's close waits for its end.
  later(() => raw.destroy());
  return {
    closeLocally: () => void close(connection),
    localCode: 1000,
    seen,
    raw,
    call: '[2,"\u00e91","ClearCache",{}]',
    answer: '[3,"\u00e91",{"status":"Accepted"}]',
    told,
    handled: () => handled,
  };
}

const sides: readonly (readonly [string, () => Promise<Side>, Direction])[] = [
  ["CSMS on ws, faults from its station", csms, "toServer"],
  ["station on ws, faults from its CSMS", station, "toClient"],
];

/** The texts the endpoint wrote, and the close codes it sent. */
const written = (raw: RawConnection) => ({
  texts: raw.frames.filter((f) => f.opcode === OPCODE.text).map((f) => f.payload.toString()),
  closes: raw.frames.filter((f) => f.opcode === OPCODE.close).map(closeCodeOf),
});

/** A valid TEXT frame from `direction`'s writer. */
const text = (direction: Direction, data: string): Buffer =>
  encodeFrame({
    opcode: OPCODE.text,
    payload: data,
    ...(direction === "toServer" ? { mask: KEY } : {}),
  });

describe.each(sides)("an SDK %s", (_name, open, direction) => {
  it.each(framingFaults.map((c) => [c.name, c] as const))(
    "reports that it closed the connection with the code of the fault: %s",
    async (_case, fault: FramingCase) => {
      if (fault.verdict.kind !== "fail") throw new Error("A fault fails");
      const side = await open();
      side.raw.write(fault.bytes(direction, side.call));
      await until(() => side.told.some((line) => line.startsWith("connection-closed")));
      // A late end of the stream tells nothing more: one end, told once.
      side.raw.destroy();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const { code } = fault.verdict;
      // 1009 of a length past what the runtime takes is a limit of this endpoint.
      const limit = code === 1009 ? ["limit"] : [];
      expect(side.told).toStrictEqual([
        ...limit,
        `session-ended ${code === 1009 ? "limit" : "local"}`,
        `connection-closed ${code} not-clean ${code === 1009 ? "limit" : "local"}`,
      ]);
      expect(written(side.raw)).toStrictEqual({ texts: [], closes: [code] });
      expect(side.handled()).toBe(0);
    },
  );

  it.each(validFramings.map((c) => [c.name, c] as const))(
    "handles the CALL of a valid framing as any other: %s",
    async (_case, valid: FramingCase) => {
      const side = await open();
      side.raw.write(valid.bytes(direction, side.call));
      await until(() => written(side.raw).texts.length > 0);
      expect(written(side.raw)).toStrictEqual({ texts: [side.answer], closes: [] });
      expect(side.handled()).toBe(1);
      expect(side.told).toStrictEqual([]);
    },
  );

  // A framing fault the runtime meets once this side has sent its close frame
  // may not end the connection a second time, nor with its own code: the end is
  // the close this side started, told once, and no second close frame is sent.
  it.each(framingFaults.map((c) => [c.name, c] as const))(
    "keeps its own close when a framing fault follows it: %s",
    async (_case, fault: FramingCase) => {
      if (fault.verdict.kind !== "fail") throw new Error("A fault fails");
      const side = await open();
      side.closeLocally();
      await until(() => written(side.raw).closes.length > 0);
      const code = side.localCode;
      expect(written(side.raw).closes).toStrictEqual([code]);
      side.raw.write(fault.bytes(direction, side.call));
      // The runtime reports the fault before the peer goes: a row that destroyed
      // the peer first would pass without the fault ever being read.
      const reported = fault.verdict.code === 1009 ? "oversized" : `error:${fault.verdict.code}`;
      await until(() => side.seen.includes(reported), 2000);
      side.raw.destroy();
      await until(() => side.told.some((line) => line.startsWith("connection-closed")));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(side.told).toStrictEqual([
        "session-ended local",
        `connection-closed ${code} not-clean local`,
      ]);
      expect(written(side.raw)).toStrictEqual({ texts: [], closes: [code] });
      expect(side.seen.filter((line) => line === reported)).toStrictEqual([reported]);
      expect(side.handled()).toBe(0);
    },
  );

  it("answers invalid OCPP in a valid TEXT frame, and keeps the connection", async () => {
    const side = await open();
    side.raw.write(text(direction, '[2,"\u00e92","NoSuchAction",{}]'));
    side.raw.write(text(direction, side.call));
    await until(() => written(side.raw).texts.length > 1);
    expect(written(side.raw)).toStrictEqual({
      texts: ['[4,"\u00e92","NotImplemented","",{}]', side.answer],
      closes: [],
    });
    expect(side.told).toStrictEqual([]);
    expect(side.raw.ended()).toBe(false);
  });

  it("reports a peer that drops the connection as the network, unlike a framing fault", async () => {
    const side = await open();
    side.raw.destroy();
    await until(() => side.told.length > 1);
    expect(side.told).toStrictEqual([
      "session-ended network",
      "connection-closed 1006 not-clean network",
    ]);
  });
});

describe("an SDK CSMS on Bun.serve", () => {
  it("reports the framing faults as on ws, from the script run under Bun", () => {
    const script = fileURLToPath(new URL("websocket-framing-faults-bun.ts", import.meta.url));
    const ran = spawnSync("bun", [script], { encoding: "utf8", timeout: 40_000 });
    expect(ran.status, ran.stderr).toBe(0);
    const rows = JSON.parse(ran.stdout) as Record<string, { readonly reasons: string[] }>;
    // The regression gate of the Bun adapter's allowlist (#285): Bun gives, for
    // the matrix, exactly the reasons the adapter names, each for a fault of its
    // code. A Bun that renames one, or adds one, fails here, not a connection.
    const seen = new Map<string, Set<number>>();
    for (const fault of framingFaults) {
      const code = fault.verdict.kind === "fail" ? fault.verdict.code : 0;
      for (const reason of rows[fault.name]?.reasons ?? []) {
        seen.set(reason, (seen.get(reason) ?? new Set()).add(code));
      }
    }
    expect(seen).toStrictEqual(
      new Map([
        ...Object.entries(bunFailures).map(([reason, code]) => [reason, new Set([code])] as const),
        [TOO_BIG, new Set([1009])],
      ]),
    );
    const expected = Object.fromEntries([
      ...framingFaults.map((fault) => {
        const code = fault.verdict.kind === "fail" ? fault.verdict.code : 0;
        // Bun names a length past what it takes as it names `maxPayloadLength`.
        const by = code === 1009 ? "limit" : "local";
        return [
          fault.name,
          {
            told: [
              ...(code === 1009 ? ["limit"] : []),
              `session-ended ${by}`,
              `connection-closed ${code} not-clean ${by}`,
            ],
            texts: [],
            closes: [code],
            handled: 0,
            reasons: rows[fault.name]?.reasons,
          },
        ];
      }),
      ...validFramings.map((valid) => [
        valid.name,
        {
          told: [],
          texts: ['[3,"\u00e91",' + JSON.stringify(heartbeat) + "]"],
          closes: [],
          handled: 1,
          // Bun's end of the connection the script drops, after the row is taken.
          reasons: [],
        },
      ]),
    ]);
    expect(rows).toStrictEqual(expected);
  });
});
