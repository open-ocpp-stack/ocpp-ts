// The Lab (#32) over real sockets on the loopback: a raw station and a raw
// CSMS through the `ws` adapters, and a raw station against a nominal CSMS,
// which answers it as it would any station.
import { afterEach, describe, expect, it } from "vite-plus/test";

import WebSocket from "ws";

import { call, createCsms, createStation, onCall, onEvent } from "../src/index.js";
import type { Middleware } from "../src/index.js";
import { connectLab, listenLab, readMessage } from "../src/lab/index.js";
import type { LabConnection, LabUpgradeAnswer } from "../src/lab/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import { closeAll, later, loopback, until } from "./websocket-loopback.js";
import { offer16, untyped, unwrap } from "./session-peer.js";

afterEach(closeAll);

const client = wsClient(WebSocket);

async function labCsms(
  upgrade?: Parameters<typeof listenLab>[0]["upgrade"],
  limits?: Parameters<typeof listenLab>[0]["limits"],
) {
  const { server, url } = await loopback();
  const accepted: LabConnection[] = [];
  const paths: string[] = [];
  const stop = listenLab({
    server,
    ...(upgrade !== undefined && { upgrade }),
    ...(limits !== undefined && { limits }),
    onConnection: (connection, info) => {
      accepted.push(connection);
      paths.push(info.path);
      later(() => void connection.close());
    },
  });
  later(stop);
  return { url, accepted, paths };
}

async function labStation(url: string, protocols: readonly string[] = ["ocpp1.6"]) {
  const result = await connectLab({ url, client, protocols });
  if (!result.ok) throw new Error("Lab connection failed: " + result.error.kind);
  later(() => void result.value.close());
  return result.value;
}

const arrived = async (csms: { accepted: LabConnection[] }) => {
  for (let tries = 0; csms.accepted.length === 0; tries += 1) {
    if (tries > 200) throw new Error("No connection");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return csms.accepted[0]!;
};

describe("readMessage", () => {
  it("reads the members of an OCPP-J frame, each only with its type", () => {
    expect(readMessage('[2,"a","Heartbeat",{}]')).toEqual({
      messageType: 2,
      messageId: "a",
      action: "Heartbeat",
      value: [2, "a", "Heartbeat", {}],
    });
    expect(readMessage('[3,"a",{}]')).toEqual({
      messageType: 3,
      messageId: "a",
      value: [3, "a", {}],
    });
    expect(readMessage('[6,"a","DataTransfer",{}]')?.action).toBe("DataTransfer");
    expect(readMessage('[3,"a","Heartbeat"]')).not.toHaveProperty("action");
    expect(readMessage("[9,7]")).toEqual({ messageType: 9, value: [9, 7] });
    expect(readMessage("[]")).toEqual({ messageType: undefined, value: [] });
  });

  it("reads nothing from a text that is no JSON array", () => {
    expect(readMessage("not json")).toBeUndefined();
    expect(readMessage('{"0":2}')).toBeUndefined();
    expect(readMessage("2")).toBeUndefined();
  });
});

describe("a Lab station and a Lab CSMS", () => {
  it("carry any text as is, both ways, and capture it in order", async () => {
    const csms = await labCsms();
    const station = await labStation(csms.url + "/any/path?x=1");
    expect(station.protocol).toBe("ocpp1.6");
    const peer = await arrived(csms);
    expect(peer.protocol).toBe("ocpp1.6");
    expect(csms.paths).toEqual(["/any/path?x=1"]);

    expect(station.sendText("not json").ok).toBe(true);
    const call = station.sendCall("NoSuchAction", { not: "a schema" }, { messageId: 42 });
    expect(call.ok && call.value.text).toBe('[2,42,"NoSuchAction",{"not":"a schema"}]');

    const first = await peer.next({ timeoutMs: 1000 });
    expect(first.ok && first.value).toMatchObject({ kind: "text", text: "not json" });
    expect(first.ok && first.value).not.toHaveProperty("message");
    const second = await peer.next({ timeoutMs: 1000 });
    expect(second.ok && second.value.message).toMatchObject({
      messageType: 2,
      action: "NoSuchAction",
    });

    expect(peer.sendCallResult("wrong-id", { status: "Whatever" }).ok).toBe(true);
    expect(peer.sendCallError(42, "NotACode").ok).toBe(true);
    const result = await station.next({ timeoutMs: 1000 });
    expect(result.ok && result.value.text).toBe('[3,"wrong-id",{"status":"Whatever"}]');
    const error = await station.next({ timeoutMs: 1000 });
    expect(error.ok && error.value.text).toBe('[4,42,"NotACode","",{}]');

    expect(station.frames().map(({ sequence, direction }) => [sequence, direction])).toEqual([
      [1, "sent"],
      [2, "sent"],
      [3, "received"],
      [4, "received"],
    ]);
    expect(station.lost()).toEqual({ sent: 0, received: 0, through: 0, receivedThrough: 0 });
    expect(Object.isFrozen(second.ok && second.value.message?.value[3])).toBe(true);
  });

  it("make a whole trace from their listeners alone, on each side", async () => {
    const { server, url } = await loopback();
    const csms: string[] = [];
    const station: string[] = [];
    later(
      listenLab({
        server,
        // Sent at once: the station has it before `connectLab` resolves, or just after.
        onConnection: (connection) => void connection.sendCall("Reset", {}, { messageId: "r" }),
        onFrame: ({ direction, text, message }, connection, { path }) => {
          csms.push(`${path} ${direction} ${text}`);
          if (message?.messageId === "h") void connection.close();
        },
      }),
    );
    const result = await connectLab({
      url: `${url}/LAB1`,
      client,
      protocols: ["ocpp1.6"],
      onFrame: ({ direction, text, timestamp }) => {
        expect(new Date(timestamp).toISOString()).toBe(timestamp);
        station.push(`${direction} ${text}`);
      },
    });
    const connection = unwrap(result);
    expect((await connection.next({ timeoutMs: 1000 })).ok).toBe(true);
    connection.sendCall("Heartbeat", {}, { messageId: "h" });
    await connection.closed;
    expect(station).toEqual(['received [2,"r","Reset",{}]', 'sent [2,"h","Heartbeat",{}]']);
    expect(csms).toEqual([
      '/LAB1 sent [2,"r","Reset",{}]',
      '/LAB1 received [2,"h","Heartbeat",{}]',
    ]);
  });

  it("selects a subprotocol that is no OCPP token, or none", async () => {
    const csms = await labCsms(({ protocols }) => ({ accept: true, protocol: protocols.at(-1)! }));
    const station = await labStation(csms.url, ["ocpp1.6", "not-ocpp"]);
    expect(station.protocol).toBe("not-ocpp");

    const none = await labCsms(() => ({ accept: true }));
    const bare = await labStation(none.url, []);
    expect(bare.protocol).toBe("");
    expect((await arrived(none)).protocol).toBe("");
  });

  it("tells a subprotocol the runtime refused from a network failure", async () => {
    const csms = await labCsms(() => ({ accept: true, protocol: "never-offered" }));
    expect(await connectLab({ url: csms.url, client, protocols: ["ocpp1.6"] })).toEqual({
      ok: false,
      error: { kind: "subprotocol", selected: "never-offered" },
    });
    const none = await labCsms(() => ({ accept: true }));
    expect(await connectLab({ url: none.url, client, protocols: ["ocpp1.6"] })).toEqual({
      ok: false,
      error: { kind: "subprotocol" },
    });
  });

  it("closes a connection whose handler throws or rejects, and tells onError", async () => {
    for (const handler of [
      () => {
        throw new Error("handler");
      },
      () => Promise.reject(new Error("handler")),
    ]) {
      const { server, url } = await loopback();
      const errors: unknown[] = [];
      const stop = listenLab({
        server,
        onConnection: handler,
        onError: (error) => {
          errors.push(error);
          throw new Error("onError too");
        },
      });
      later(stop);
      const station = await labStation(url);
      expect(await station.closed).toMatchObject({ code: 1011 });
      expect(errors).toEqual([new Error("handler")]);
    }
  });

  it("refuses an upgrade with the status asked for", async () => {
    const csms = await labCsms(() => ({ accept: false, status: 418 }));
    const result = await connectLab({ url: csms.url, client, protocols: ["ocpp1.6"] });
    expect(result).toEqual({ ok: false, error: { kind: "http-status", status: 418 } });
    expect(csms.accepted).toEqual([]);
  });

  it("finds a reply that came before the wait, by id only", async () => {
    const csms = await labCsms();
    const station = await labStation(csms.url);
    const peer = await arrived(csms);
    const sent = station.sendCall("Heartbeat", {});
    expect(sent.ok).toBe(true);
    const id = sent.ok ? sent.value.message.messageId! : "";
    const call = await peer.next({ timeoutMs: 1000 });
    expect(call.ok && call.value.message?.messageId).toBe(id);
    peer.sendText('[3,"other",{}]');
    peer.sendCallResultError(id, "Anything");
    await until(() => station.frames().length === 3);
    const reply = await station.awaitReply(id, { timeoutMs: 1000 });
    expect(reply.ok && reply.value.message?.messageType).toBe(5);
    // The earlier frame stays readable: it is after no wait of the connection.
    const other = await station.next({ timeoutMs: 1000, after: 0 });
    expect(other.ok && other.value.text).toBe('[3,"other",{}]');
  });

  it("times out, expects silence and fails it on a frame", async () => {
    const csms = await labCsms();
    const station = await labStation(csms.url);
    const peer = await arrived(csms);
    expect(await station.next({ timeoutMs: 20 })).toEqual({
      ok: false,
      error: { kind: "timeout" },
    });
    expect(await station.expectSilence({ timeoutMs: 20 })).toEqual({ ok: true, value: undefined });
    peer.sendSend("NotifyPeriodicEventStream", {}, { messageId: "s" });
    const noisy = await station.expectSilence({ timeoutMs: 1000 });
    expect(noisy).toMatchObject({
      ok: false,
      error: { kind: "frame", frame: { text: '[6,"s","NotifyPeriodicEventStream",{}]' } },
    });
  });

  it("does not take an end of the connection for a silence", async () => {
    const csms = await labCsms();
    const station = await labStation(csms.url);
    const peer = await arrived(csms);
    const silence = station.expectSilence({ timeoutMs: 5000 });
    void peer.close(4002);
    expect(await silence).toEqual({
      ok: false,
      error: { kind: "closed", code: 4002, clean: true },
    });
    expect(await station.expectSilence({ timeoutMs: 10 })).toMatchObject({
      ok: false,
      error: { kind: "closed" },
    });
  });

  it("keeps the most recent frames, and refuses to answer for the ones it lost", async () => {
    const csms = await labCsms(undefined, { maxCapturedFrames: 2 });
    const station = await labStation(csms.url);
    const peer = await arrived(csms);
    for (const text of ["a", "b", "c"]) station.sendText(text);
    await until(() => peer.lost().received === 1);
    expect(peer.frames().map(({ text }) => text)).toEqual(["b", "c"]);
    expect(peer.lost()).toEqual({ sent: 0, received: 1, through: 1, receivedThrough: 1 });
    // "a" came after no wait yet: whether it matched, the capture cannot tell.
    expect(await peer.next({ timeoutMs: 1000, match: ({ text }) => text === "c" })).toEqual({
      ok: false,
      error: { kind: "capture-overflow", receivedThrough: 1 },
    });
    expect(await peer.expectSilence({ timeoutMs: 10 })).toEqual({
      ok: false,
      error: { kind: "capture-overflow", receivedThrough: 1 },
    });
    // From a sequence it still holds, it answers.
    const found = await peer.next({ timeoutMs: 1000, after: 1 });
    expect(found.ok && found.value.text).toBe("b");
  });

  it("reports how the connection ended, and refuses to send after", async () => {
    const csms = await labCsms();
    const station = await labStation(csms.url);
    const peer = await arrived(csms);
    const pending = station.next({ timeoutMs: 1000 });
    expect(await peer.close(4000, "lab")).toMatchObject({ code: 4000 });
    expect(await pending).toMatchObject({ ok: false, error: { kind: "closed", code: 4000 } });
    expect(await station.closed).toEqual({ code: 4000, clean: true });
    expect(station.sendText("late")).toEqual({ ok: false, error: { kind: "closed" } });
  });
});

describe("a Lab station against a nominal CSMS", () => {
  it("is answered as any station, and its invalid frames reach no handler", async () => {
    const csms = createCsms({ offers: [offer16] });
    const opened: string[] = [];
    onEvent(csms, "connection-opened", (event) => void opened.push(event.identity));
    const { server, url } = await loopback();
    const listener = listenWebSocket(csms, { server, limits: { pingIntervalMs: 0 } });
    later(() => close(listener));
    const station = await labStation(`${url}/LAB1`);
    expect(station.protocol).toBe("ocpp1.6");
    const sent = station.sendCall("BootNotification", { chargePointVendor: 7 });
    expect(sent.ok).toBe(true);
    const id = sent.ok ? sent.value.message.messageId! : "";
    const reply = await station.awaitReply(id, { timeoutMs: 2000 });
    expect(reply.ok && reply.value.message?.messageType).toBe(4);
    expect(opened).toEqual(["LAB1"]);
  });
});

describe("a Lab station beside a nominal station", () => {
  it("cannot settle a CALL of another session, nor settle its own twice", async () => {
    const csms = createCsms({ offers: [offer16] });
    const queued = new Map<string, string>();
    onEvent(csms, "message-queued", ({ identity, messageType, messageId }) => {
      if (messageType === 2) queued.set(identity, messageId);
    });
    const calls = new Map<string, Promise<unknown>>();
    const { server, url } = await loopback();
    const listener = listenWebSocket(csms, {
      server,
      limits: { pingIntervalMs: 0 },
      onConnection: ({ identity, session }) => {
        calls.set(identity, untyped(call, session, "ClearCache", {}) as Promise<unknown>);
      },
    });
    later(() => close(listener));

    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const slow: Middleware = (context, next) => {
      untyped(onCall, context.session, "ClearCache", async () => {
        await answered;
        return { status: "Accepted" };
      });
      return next();
    };
    const nominal = unwrap(
      await connectWebSocket(createStation({ offers: [offer16], middleware: [slow] }), {
        url: `${url}/ocpp`,
        identity: "CP1",
        client,
        limits: { pingIntervalMs: 0 },
      }),
    );
    later(() => close(nominal));
    await until(() => calls.has("CP1"));

    const lab = await labStation(`${url}/LAB1`);
    const received = await lab.next({ timeoutMs: 2000 });
    expect(received.ok && received.value.message).toMatchObject({
      messageType: 2,
      messageId: queued.get("LAB1"),
      action: "ClearCache",
    });
    expect(queued.get("CP1")).toEqual(expect.any(String));
    // The id of the CALL to CP1, then its own, twice.
    lab.sendCallResult(queued.get("CP1"), { status: "Rejected" });
    lab.sendCallResult(queued.get("LAB1"), { status: "Rejected" });
    lab.sendCallResult(queued.get("LAB1"), { status: "Accepted" });
    expect(await calls.get("LAB1")).toStrictEqual({ ok: true, value: { status: "Rejected" } });

    let settled = false;
    void calls.get("CP1")!.then(() => (settled = true));
    // The CSMS reads a connection in order: once it answers the next CALL, it
    // has read the replies before it.
    const probe = lab.sendCall("Heartbeat", {});
    const probed = await lab.awaitReply(probe.ok ? probe.value.message.messageId! : "", {
      timeoutMs: 2000,
    });
    expect(probed.ok).toBe(true);
    expect(settled).toBe(false);
    answer();
    expect(await calls.get("CP1")).toStrictEqual({ ok: true, value: { status: "Accepted" } });
  });
});

describe("Lab options", () => {
  it("throws on a malformed option before any I/O", async () => {
    const { server, url } = await loopback();
    expect(() => listenLab({ server, onConnection: undefined as never })).toThrow(TypeError);
    expect(() =>
      listenLab({ server, onConnection: () => {}, limits: { maxCapturedFrames: 0 } }),
    ).toThrow(TypeError);
    expect(() => connectLab({ url, client, protocols: [7 as never] })).toThrow(TypeError);
    expect(() =>
      connectLab({ url, client, protocols: [], limits: { maxCapturedBytes: 1.5 } }),
    ).toThrow(TypeError);
    expect(() =>
      connectLab({
        url,
        client: { ...client, capabilities: {} },
        protocols: [],
        open: { headers: { a: "b" } },
      }),
    ).toThrow(TypeError);
    const station = await labStation((await labCsms()).url);
    await expect(station.next({ timeoutMs: 0 })).rejects.toThrow(TypeError);
    await expect(station.next({ timeoutMs: 10, after: 0.5 })).rejects.toThrow(TypeError);
  });

  it("drops an upgrade whose answer is malformed, or that throws", async () => {
    const answers = [
      () => ({}) as LabUpgradeAnswer,
      () => ({ accept: false, status: 200 }) as const,
      () => ({ accept: true, protocol: 7 }) as never,
      () => {
        throw new Error("upgrade");
      },
    ];
    for (const answer of answers) {
      const csms = await labCsms(answer);
      const result = await connectLab({ url: csms.url, client, protocols: [] });
      expect(result).toEqual({ ok: false, error: { kind: "network", reason: "reset" } });
      expect(csms.accepted).toEqual([]);
    }
  });
});
