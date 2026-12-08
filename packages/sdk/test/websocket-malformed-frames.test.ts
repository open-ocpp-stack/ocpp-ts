// Malformed frames replayed over real WebSocket sockets on the loopback (#112,
// acceptance criteria 2 and 3): what an SDK endpoint writes back to a raw `ws`
// peer, per version. The expected frames follow the decoder table of
// docs/ocpp-j-codec.md ("Decoder decisions") and the session's due responses;
// they pin today's behaviour. Silence is bounded by a sentinel: after the
// refused frames the peer sends a valid CALL, and the frames are read once its
// answer arrives, so a refusal written in between would be seen first.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation, onCall } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";
import { offer16, offer201, offer21, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

type Offer = typeof offer16 | typeof offer201 | typeof offer21;
type Version = Offer["version"];

const noPing = { pingIntervalMs: 0 };
const offers = { "1.6": offer16, "2.0.1": offer201, "2.1": offer21 } as const;
const versions: readonly Version[] = ["1.6", "2.0.1", "2.1"];
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const stream = { id: 0, pending: 0, basetime: "2026-01-01T00:00:00Z", data: [{ t: 0, v: "10" }] };

/** A raw `ws` peer of an SDK endpoint, and the text frames the endpoint wrote to it. */
interface Peer {
  readonly written: string[];
  readonly send: (raw: string) => void;
  /** A valid CALL the endpoint answers, and its answer. */
  readonly sentinel: { readonly call: string; readonly answer: string };
  readonly closed: () => boolean;
  /** From now on, sends back each error frame (type 4 or 5) the endpoint writes. */
  readonly echoErrors: () => void;
  /** How many error frames were sent back. */
  readonly echoed: () => number;
}

/** An SDK CSMS behind listenWebSocket, and a raw `ws` client as the station. */
async function sdkCsms(version: Version): Promise<Peer> {
  // The listener gives no handle on its sessions: the middleware takes it.
  let bound = false;
  const bind: Middleware = (context, next) => {
    if (!bound) {
      bound = true;
      untyped(onCall, context.session, "Heartbeat", () => heartbeat);
    }
    return next();
  };
  const csms = createCsms({ offers: [offers[version]], middleware: [bind] });
  const { server, url } = await loopback();
  const listener = listenWebSocket(csms, { server, limits: noPing });
  later(() => close(listener));
  const ws = new WebSocket(`${url}/ocpp/CP1`, [`ocpp${version}`], { perMessageDeflate: false });
  later(() => void ws.terminate());
  return rawPeer(ws, {
    call: '[2,"sentinel","Heartbeat",{}]',
    answer: `[3,"sentinel",${JSON.stringify(heartbeat)}]`,
  });
}

/** An SDK station behind connectWebSocket, and a raw `ws` server as the CSMS. */
async function sdkStation(version: Version): Promise<Peer> {
  const { http, url } = await loopback();
  const server = new WebSocketServer({
    server: http,
    perMessageDeflate: false,
    handleProtocols: () => `ocpp${version}`,
  });
  later(() => {
    // ws waits for its clients before it closes.
    for (const client of server.clients) client.terminate();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const accepted = new Promise<WebSocket>((resolve) => server.once("connection", resolve));
  const connection = unwrap(
    await connectWebSocket(createStation({ offers: [offers[version]] }), {
      url: `${url}/ocpp`,
      identity: "CP1",
      client: wsClient(WebSocket),
      limits: noPing,
    }),
  );
  later(() => close(connection));
  untyped(onCall, connection.session, "ClearCache", () => ({ status: "Accepted" }));
  return rawPeer(await accepted, {
    call: '[2,"sentinel","ClearCache",{}]',
    answer: '[3,"sentinel",{"status":"Accepted"}]',
  });
}

async function rawPeer(ws: WebSocket, sentinel: Peer["sentinel"]): Promise<Peer> {
  const written: string[] = [];
  let closed = false;
  let echo = false;
  let echoed = 0;
  ws.on("message", (data: Buffer, binary: boolean) => {
    if (binary) return;
    const text = data.toString();
    written.push(text);
    if (echo && /^\[[45],/.test(text)) {
      echoed += 1;
      ws.send(text);
    }
  });
  ws.on("close", () => {
    closed = true;
  });
  if (ws.readyState !== WebSocket.OPEN) {
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
  }
  return {
    written,
    send: (raw) => ws.send(raw),
    sentinel,
    closed: () => closed,
    echoErrors: () => {
      echo = true;
    },
    echoed: () => echoed,
  };
}

/**
 * Sends `frames`, then the sentinel CALL, and gives what the endpoint wrote
 * once the sentinel is answered, the answer left out. The session is still
 * open: the sentinel was answered and the socket did not close.
 */
async function replay(peer: Peer, frames: readonly string[]): Promise<string[]> {
  for (const frame of frames) peer.send(frame);
  peer.send(peer.sentinel.call);
  await until(() => peer.written.includes(peer.sentinel.answer));
  expect(peer.closed()).toBe(false);
  expect(peer.written.at(-1)).toBe(peer.sentinel.answer);
  return peer.written.slice(0, -1);
}

/** The CALLERROR a version owes, with the empty description and details the session writes. */
const callError = (id: string, code: string): string => JSON.stringify([4, id, code, "", {}]);

/** The CALLERROR with id "-1" that 2.x owes for a frame it cannot read (P4 §4.2.3); none on 1.6. */
const unreadable = (version: Version, count: number): string[] =>
  version === "1.6"
    ? []
    : Array.from({ length: count }, () => callError("-1", "RpcFrameworkError"));

/**
 * The CALLRESULTERROR with id "-1" that 2.1 owes for a CALLRESULT it cannot read
 * (P2-21 FR.06); dropped on 1.6 and 2.0.1 (P4-201 §4.2.3, "allowed to drop").
 */
const unreadableResult = (version: Version, count: number): string[] =>
  version === "2.1"
    ? Array.from({ length: count }, () => JSON.stringify([5, "-1", "RpcFrameworkError", "", {}]))
    : [];

/** The code of a CALL whose envelope is wrong: rows 6 and 7 of the decoder table. */
const wrapperCode = (version: Version): string =>
  version === "1.6" ? "FormationViolation" : "RpcFrameworkError";

const sides = [
  ["CSMS behind listenWebSocket, with a raw ws station", sdkCsms],
  ["station behind connectWebSocket, with a raw ws CSMS", sdkStation],
] as const;

describe.each(sides)("an SDK %s", (_name, open) => {
  it.each(versions)(
    'answers a text that is not JSON, or not an array, with "-1" on 2.x and ignores it on 1.6 (%s)',
    async (version) => {
      const peer = await open(version);
      const frames = ['[2,"m1","Heartbeat",{}', "not json", "{}", '"text"', "42", "null"];
      expect(await replay(peer, frames)).toStrictEqual(unreadable(version, frames.length));
    },
  );

  it.each(versions)(
    'answers a CALL whose id cannot be read with "-1" on 2.x and ignores it on 1.6 (%s)',
    async (version) => {
      const peer = await open(version);
      const frames = ['[2,7,"Heartbeat",{}]', '[2,"","Heartbeat",{}]', '[2,null,"Heartbeat",{}]'];
      expect(await replay(peer, frames)).toStrictEqual(unreadable(version, frames.length));
    },
  );

  it.each(versions)(
    "answers a CALL with an invalid action or arity with the code of its version (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = [
        '[2,"a1","",{}]',
        '[2,"a2",7,{}]',
        '[2,"a3","Heartbeat"]',
        '[2,"a4"]',
        '[2,"a5","Heartbeat",{},{},{}]',
      ];
      const code = wrapperCode(version);
      expect(await replay(peer, frames)).toStrictEqual(
        ["a1", "a2", "a3", "a4", "a5"].map((id) => callError(id, code)),
      );
    },
  );

  it.each(versions)(
    "answers a five-element CALL with the code of its version, but ignores a signed CALL on 2.x (%s)",
    async (version) => {
      const peer = await open(version);
      // [2, id, extension, signedAction, signedPayload] on 2.x (P4 §7.1).
      const frames = [
        '[2,"g1","Heartbeat",{},{}]',
        '[2,"g2",{},"Heartbeat-Signed",{}]',
        '[2,"g3",{},"Heartbeat-Signed",[]]',
      ];
      const code = wrapperCode(version);
      // Signed CALLs, valid or with a malformed extension or payload, are dropped (#54).
      const answered = version === "1.6" ? ["g1", "g2", "g3"] : ["g1"];
      expect(await replay(peer, frames)).toStrictEqual(answered.map((id) => callError(id, code)));
    },
  );

  it.each(versions)("ignores an unknown numeric message type (%s)", async (version) => {
    const peer = await open(version);
    const frames = ['[0,"u1","Heartbeat",{}]', '[1,"u2",{}]', '[7,"u3",{}]', '[2.5,"u4",{}]'];
    expect(await replay(peer, frames)).toStrictEqual([]);
  });

  it.each(["1.6", "2.0.1"] as const)(
    "ignores a SEND or a CALLRESULTERROR on a version that does not define it (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = [
        `[6,"n1","NotifyPeriodicEventStream",${JSON.stringify(stream)}]`,
        '[5,"n2","GenericError","",{}]',
      ];
      expect(await replay(peer, frames)).toStrictEqual([]);
    },
  );

  it.each(versions)(
    "ignores a message type that is missing or not a number (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = ["[]", '["2","t1","Heartbeat",{}]', '[null,"t2","Heartbeat",{}]', "[[2]]"];
      expect(await replay(peer, frames)).toStrictEqual([]);
    },
  );

  it.each(versions)(
    "never answers a CALLERROR, even malformed, so two peers cannot loop (%s)",
    async (version) => {
      const peer = await open(version);
      // The peer echoes every error frame it reads, as a peer that answers errors would.
      peer.echoErrors();
      const malformed = [
        '[4,"l1","GenericError","",{}]',
        '[4,"unknown","GenericError","",{}]',
        '[4,"l1",7,"",{}]',
        '[4,"l1","GenericError",7,{}]',
        '[4,"l1","GenericError","",[]]',
        '[4,"l1","GenericError"]',
        '[4,7,"GenericError","",{}]',
        `[4,"l1","GenericError","${"x".repeat(300)}",{}]`,
      ];
      // A refused CALL starts the exchange: the endpoint owes it one CALLERROR,
      // which the peer echoes before the next round.
      expect(await replay(peer, ['[2,"l1","",{}]', ...malformed])).toStrictEqual([
        callError("l1", wrapperCode(version)),
      ]);
      // Each round bounds the echoes of the one before with its sentinel.
      for (let round = 1; round <= 3; round += 1) {
        peer.written.splice(0);
        expect(await replay(peer, malformed)).toStrictEqual([]);
      }
      expect(peer.echoed()).toBe(1);
    },
  );

  it.each(["2.1"] as const)(
    "never answers a SEND or a CALLRESULTERROR on %s, valid or malformed",
    async (version) => {
      const peer = await open(version);
      const frames = [
        `[6,"s1","NotifyPeriodicEventStream",${JSON.stringify(stream)}]`,
        '[6,"s2","",{}]',
        '[6,"s3","NotifyPeriodicEventStream"]',
        '[6,"s4","NotifyPeriodicEventStream",[]]',
        '[6,7,"NotifyPeriodicEventStream",{}]',
        '[5,"r1","GenericError","",{}]',
        '[5,"r2","GenericError"]',
        '[5,"r3",7,"",{}]',
        '[5,7,"GenericError","",{}]',
      ];
      expect(await replay(peer, frames)).toStrictEqual([]);
    },
  );

  it.each(versions)(
    'answers a CALLRESULT whose id cannot be read with "-1" on 2.1 and ignores it on 1.6 and 2.0.1 (%s)',
    async (version) => {
      const peer = await open(version);
      const frames = ["[3,7,{}]", '[3,"",{}]', `[3,"${"r".repeat(37)}",{}]`];
      expect(await replay(peer, frames)).toStrictEqual(unreadableResult(version, frames.length));
    },
  );

  it.each(versions)("treats an id over 36 characters as unreadable (%s)", async (version) => {
    const peer = await open(version);
    const longest = "i".repeat(36);
    const frames = [`[2,"${"i".repeat(37)}","",{}]`, `[2,"${longest}","",{}]`];
    expect(await replay(peer, frames)).toStrictEqual([
      ...unreadable(version, 1),
      callError(longest, wrapperCode(version)),
    ]);
  });

  it.each(versions)(
    "keeps the session open after each refusal: a valid CALL is still answered (%s)",
    async (version) => {
      const peer = await open(version);
      const frames = [
        "not json",
        '[2,7,"Heartbeat",{}]',
        '[2,"k1","",{}]',
        '[7,"k2",{}]',
        '["2","k3","Heartbeat",{}]',
        '[4,"k4","GenericError"]',
        '[3,"k5",{}]',
        "[3,7,{}]",
      ];
      for (const frame of frames) {
        await replay(peer, [frame]);
        peer.written.splice(0);
      }
      expect(peer.closed()).toBe(false);
    },
  );
});
