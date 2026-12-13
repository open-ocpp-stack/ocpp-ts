// The negative matrix of #33: a Lab peer against a nominal session of this SDK,
// in both roles, over real sockets on the loopback. Each row sends one invalid
// exchange inside valid WebSocket framing, and states what the wire carried
// back and what reached the application, with the T case it is evidence for.
// Not an OCA certification: the verdicts are this SDK's documented answers
// (docs/rpc.md, "Answers"; docs/ocpp-j-codec.md, D1: on 1.6 a text that is no
// JSON, or a CALL whose id cannot be read, is not answered), observed.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import { connectLab, listenLab } from "../src/lab/index.js";
import type { LabConnection, LabFrame } from "../src/lab/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";
import { boot, offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const client = wsClient(WebSocket);
const noPing = { pingIntervalMs: 0 };
const heartbeat = { currentTime: "2026-01-01T00:00:00.000Z" };
const window = { timeoutMs: 300 };

/** What came back: the members of the first received frame, or silence. */
async function answer(lab: LabConnection, after: number) {
  const silence = await lab.expectSilence({ ...window, after });
  if (silence.ok) return "silence";
  if (silence.error.kind !== "frame") return silence.error.kind;
  return silence.error.frame.message?.value ?? silence.error.frame.text;
}

const last = (lab: LabConnection) => lab.frames().at(-1)?.sequence ?? 0;

describe("CSMS under test: a Lab station against a nominal CSMS", () => {
  async function setup() {
    const handled: string[] = [];
    const bind: Middleware = (context, next) => {
      untyped(onCall, context.session, "BootNotification", () => {
        handled.push("BootNotification");
        return { status: "Accepted", currentTime: heartbeat.currentTime, interval: 300 };
      });
      untyped(onCall, context.session, "Heartbeat", () => {
        handled.push("Heartbeat");
        return heartbeat;
      });
      return next();
    };
    const csms = createCsms({ offers: [offer16], middleware: [bind] });
    const { server, url } = await loopback();
    const listener = listenWebSocket(csms, { server, limits: noPing });
    later(() => close(listener));
    const connected = await connectLab({ url: `${url}/LAB1`, client, protocols: ["ocpp1.6"] });
    if (!connected.ok) throw new Error(connected.error.kind);
    later(() => void connected.value.close());
    return { lab: connected.value, handled };
  }

  // [T case, what the station sends, what the CSMS answers, what reaches a handler]
  const rows: readonly (readonly [string, string, (lab: LabConnection) => unknown, unknown])[] = [
    ["T32", "a text that is no JSON", (lab) => lab.sendText("[2,"), "silence"],
    [
      "T32",
      "a CALL with an id that is not a string",
      (lab) => lab.sendText('[2,7,"Heartbeat",{}]'),
      "silence",
    ],
    [
      "T31",
      "a CALL whose payload breaks its schema",
      (lab) =>
        lab.sendCall("BootNotification", { ...boot, chargePointVendor: 7 }, { messageId: "b1" }),
      [4, "b1", "TypeConstraintViolation", "", {}],
    ],
    [
      "T34",
      "a CALL of an action the station may not send",
      (lab) => lab.sendCall("ClearCache", {}, { messageId: "c1" }),
      [4, "c1", "NotSupported", "", {}],
    ],
    [
      "T30",
      "a CALL of an unknown action",
      (lab) => lab.sendCall("VendorThing", {}, { messageId: "v1" }),
      [4, "v1", "NotImplemented", "", {}],
    ],
    [
      "T32",
      "a CALLRESULT no CALL is waiting for",
      (lab) => lab.sendCallResult("nobody", {}),
      "silence",
    ],
    ["T32", "a CALLERROR with members missing", (lab) => lab.sendText('[4,"nobody"]'), "silence"],
  ];

  it.each(rows)(
    "%s: answers %s as documented, and calls no handler",
    async (_t, _what, send, expected) => {
      const { lab, handled } = await setup();
      const after = last(lab);
      expect(send(lab)).toMatchObject({ ok: true });
      expect(await answer(lab, after)).toEqual(expected);
      expect(handled).toEqual([]);
      // The session is unharmed: a valid CALL is still answered.
      const valid = lab.sendCall("BootNotification", boot, { messageId: "ok" });
      const reply = await lab.awaitReply("ok", { timeoutMs: 2000 });
      expect(valid.ok && reply.ok && reply.value.message?.messageType).toBe(3);
      expect(handled).toEqual(["BootNotification"]);
    },
  );
});

describe("station under test: a nominal station against a Lab CSMS", () => {
  async function setup() {
    const { server, url } = await loopback();
    const accepted: LabConnection[] = [];
    const stop = listenLab({
      server,
      onConnection: (connection) => void accepted.push(connection),
    });
    later(stop);
    const handled: string[] = [];
    const station = createStation({ offers: [offer16], deadlines: { responseMs: 300 } });
    const connection = unwrap(
      await connectWebSocket(station, {
        url: `${url}/ocpp`,
        identity: "CP1",
        client,
        limits: noPing,
      }),
    );
    later(() => close(connection));
    untyped(onCall, connection.session, "ClearCache", () => {
      handled.push("ClearCache");
      return { status: "Accepted" };
    });
    await until(() => accepted.length > 0);
    const lab = accepted[0]!;
    later(() => void lab.close());
    return { lab, session: connection.session, handled };
  }

  /** Starts a Heartbeat from the station and gives the Lab its CALL. */
  async function heartbeatCall(lab: LabConnection, session: unknown) {
    const outcome = untyped(call, session, "Heartbeat", {}) as Promise<unknown>;
    const frame = await lab.next({
      timeoutMs: 2000,
      match: (f: LabFrame) => f.message?.action === "Heartbeat",
    });
    if (!frame.ok) throw new Error(frame.error.kind);
    return { outcome, id: frame.value.message!.messageId! };
  }

  it("T32: takes no reply from a text that is no JSON, and answers nothing on 1.6", async () => {
    const { lab, session } = await setup();
    const { outcome, id } = await heartbeatCall(lab, session);
    const after = last(lab);
    lab.sendText(`[3,"${id}",`);
    expect(await answer(lab, after)).toBe("silence");
    expect(await outcome).toMatchObject({ ok: false, error: { kind: "outcome-unknown" } });
  });

  it("T32: is not settled by a CALLRESULT of another id", async () => {
    const { lab, session } = await setup();
    const { outcome, id } = await heartbeatCall(lab, session);
    lab.sendCallResult(id + "x", heartbeat);
    lab.sendCallResult(id, heartbeat);
    expect(await outcome).toEqual({ ok: true, value: heartbeat });
  });

  it("T32: is settled once by a duplicated CALLRESULT, and answers neither copy", async () => {
    const { lab, session } = await setup();
    const { outcome, id } = await heartbeatCall(lab, session);
    const after = last(lab);
    lab.sendCallResult(id, heartbeat);
    lab.sendCallResult(id, heartbeat);
    expect(await outcome).toEqual({ ok: true, value: heartbeat });
    expect(await answer(lab, after)).toBe("silence");
  });

  it("T34: refuses a CALLRESULT its schema excludes, and gives the application no value", async () => {
    const { lab, session } = await setup();
    const { outcome, id } = await heartbeatCall(lab, session);
    lab.sendCallResult(id, { currentTime: 7 });
    expect(await outcome).toMatchObject({ ok: false, error: { kind: "invalid-response" } });
  });

  // [T case, what the CSMS sends, what the station answers]
  const calls: readonly (readonly [string, string, (lab: LabConnection) => unknown, unknown])[] = [
    [
      "T34",
      "a CALL of an action the CSMS may not send",
      (lab) => lab.sendCall("BootNotification", boot, { messageId: "b1" }),
      [4, "b1", "NotSupported", "", {}],
    ],
    [
      "T31",
      "a CALL whose payload breaks its schema",
      (lab) => lab.sendCall("ClearCache", { extra: 1 }, { messageId: "c1" }),
      [4, "c1", "FormationViolation", "", {}],
    ],
    [
      "T30",
      "a CALL of an unknown action",
      (lab) => lab.sendCall("VendorThing", {}, { messageId: "v1" }),
      [4, "v1", "NotImplemented", "", {}],
    ],
  ];

  it.each(calls)(
    "%s: answers %s as documented, and calls no handler",
    async (_t, _what, send, expected) => {
      const { lab, handled } = await setup();
      const after = last(lab);
      send(lab);
      expect(await answer(lab, after)).toEqual(expected);
      expect(handled).toEqual([]);
      lab.sendCall("ClearCache", {}, { messageId: "ok" });
      const reply = await lab.awaitReply("ok", { timeoutMs: 2000 });
      expect(reply.ok && reply.value.message?.value).toEqual([3, "ok", { status: "Accepted" }]);
      expect(handled).toEqual(["ClearCache"]);
    },
  );
});
