// Any text on the connection of a nominal session, and the frames that the application
// takes from it (#427, ADR 0023).
import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
} from "../src/index.js";
import { claimFrames, sendRaw } from "../src/rpc/testing.js";
import { createMemoryLink } from "../src/transports/memory.js";
import type { SessionEvent } from "../src/index.js";
import type { ReceivedFrame } from "../src/rpc/testing.js";
import { drainSession } from "../src/rpc/session.js";
import { schemas } from "../src/validation/v16.js";
import { exchangeRaw } from "./samples/raw-frames.js";
import { deferred } from "./rpc-integration-pair.js";
import { boot, openPeer, reported, untyped } from "./session-peer.js";

const accepted = { status: "Accepted" };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const taken = { ok: true, value: { taken: true } };

function open(options: Parameters<typeof openPeer>[3] = {}, write?: () => Promise<void>) {
  const written: string[] = [];
  const events: SessionEvent[] = [];
  const { session, listener } = openPeer(
    "1.6",
    "station",
    async (raw) => {
      written.push(raw);
      await write?.();
    },
    options as object,
  );
  for (const type of [
    "frame",
    "raw-frame",
    "refused-frame",
    "message-queued",
    "message-observed",
    "late-response",
    "queue-full",
    "duplicate-call",
  ] as const) {
    onEvent(session, type, (event) => void events.push(event));
  }
  return {
    session,
    listener,
    written,
    told: () => events.splice(0).map(reported),
    receive: async (frame: unknown) => {
      listener.message(typeof frame === "string" ? frame : JSON.stringify(frame));
      await turn();
    },
  };
}

describe("sendRaw", () => {
  it.each([
    ["a truncated JSON", '[2,"x","Heartb', {}],
    ["an unknown message type", '[9,"x"]', { messageId: "x" }],
    ["a text that is no array", '{"a":1}', {}],
    ["an empty text", "", {}],
    ["a CALL", '[2,"x","Nope",[]]', { messageType: 2, messageId: "x" }],
    [
      "an id too long",
      `[3,"${"i".repeat(40)}",{}]`,
      { messageType: 3, messageId: `${"i".repeat(36)}…` },
    ],
  ])("writes %s as it is, and tells it", async (_, text, head) => {
    const { session, written, told } = open();
    await expect(sendRaw(session, text)).resolves.toEqual(taken);
    expect(written).toEqual([text]);
    expect(told()).toEqual([{ type: "raw-frame", direction: "outgoing", ...head }]);
  });

  it("waits its turn, ahead of the CALLs that wait", async () => {
    const { session, written } = open();
    const first = call(session, "Heartbeat", {});
    const second = call(session, "BootNotification", boot);
    const raw = sendRaw(session, "raw");
    await raw;
    expect(written).toEqual(['[2,"1","Heartbeat",{}]', "raw"]);
    void [first, second];
  });

  it("has bounds of its own, and a signal", async () => {
    const gate = deferred();
    const limits = { maxMessages: 1, maxBytes: 100 };
    const { session, told, receive, written } = open(
      { limits },
      () => gate.promise as Promise<void>,
    );
    onCall(session, "Reset", () => accepted as never);
    const first = sendRaw(session, "1");
    const controller = new AbortController();
    const second = sendRaw(session, "2", { signal: controller.signal });
    await expect(sendRaw(session, "3")).resolves.toEqual({
      ok: false,
      error: { kind: "queue-full" },
    });
    await expect(sendRaw(session, "x".repeat(101))).resolves.toMatchObject({
      error: { kind: "queue-full" },
    });
    // The reply to the peer still has its place.
    await receive([2, "a", "Reset", { type: "Soft" }]);
    controller.abort("enough");
    await expect(second).resolves.toEqual({
      ok: false,
      error: { kind: "canceled", cause: "enough" },
    });
    gate.resolve(undefined);
    await expect(first).resolves.toEqual(taken);
    await turn();
    expect(written).toEqual(["1", '[3,"a",{"status":"Accepted"}]']);
    expect(told().map(({ type }) => type)).not.toContain("queue-full");
  });

  it("writes nothing while the session drains, nor after its end", async () => {
    const { session, listener, written } = open();
    const drained = drainSession(session);
    await expect(sendRaw(session, "x")).resolves.toMatchObject({ error: { kind: "closed" } });
    await drained;
    listener.closed("over");
    await expect(sendRaw(session, "x")).resolves.toEqual({
      ok: false,
      error: { kind: "closed", cause: "over" },
    });
    expect(written).toEqual([]);
  });

  it("refuses what is not a string, and what is no JSON session", async () => {
    const { session } = open();
    await expect(untyped(sendRaw, session, { a: 1 })).rejects.toThrow(TypeError);
    await expect(untyped(sendRaw, {}, "x")).rejects.toThrow(TypeError);
  });
});

describe("claimFrames", () => {
  it("takes a frame from the session, whatever it is, and leaves the others", async () => {
    const { session, receive, told, written } = open({ observation: "raw" });
    onCall(session, "Reset", () => accepted as never);
    const seen: ReceivedFrame[] = [];
    const release = claimFrames(session, (frame) => {
      seen.push(frame);
      return frame.raw.includes("mine");
    });
    const mine = [
      '[3,"mine",{}]',
      '[2,"mine","Reset",{"type":"Soft"}]',
      "mine, no JSON",
      '[9,"mine"]',
    ];
    for (const raw of mine) await receive(raw);
    expect(written).toEqual([]);
    const raw = { type: "raw-frame", direction: "incoming" };
    const observed = {
      type: "message-observed",
      direction: "incoming",
      verdict: { kind: "unchecked" },
    };
    expect(told()).toEqual([
      { ...raw, messageType: 3, messageId: "mine" },
      { ...observed, messageType: 3, messageId: "mine", raw: mine[0] },
      { ...raw, messageType: 2, messageId: "mine" },
      { ...observed, messageType: 2, messageId: "mine", action: "Reset", raw: mine[1] },
      raw,
      { ...observed, raw: mine[2] },
      { ...raw, messageId: "mine" },
      { ...observed, messageId: "mine", raw: mine[3] },
    ]);
    expect(seen[0]!.decoded).toEqual({ ok: true, raw: mine[0], frame: [3, "mine", {}] });
    expect(seen[2]!.decoded).toMatchObject({ ok: false, diagnostic: { reason: "invalid-json" } });

    await receive([2, "b", "Reset", { type: "Soft" }]);
    expect(written).toEqual(['[3,"b",{"status":"Accepted"}]']);
    expect(seen).toHaveLength(5);
    release();
    told();
    await receive([3, "mine", {}]);
    expect(seen).toHaveLength(5);
    expect(told()).toMatchObject([
      { type: "frame" },
      { type: "message-observed", verdict: { kind: "unchecked" } },
      { type: "late-response", reply: "unmatched" },
    ]);
  });

  it.each([
    ["a promise of true", async () => true],
    ["another value", () => 1],
    ["a rejection", async () => Promise.reject(new Error("no"))],
    [
      "an exception",
      () => {
        throw new Error("no");
      },
    ],
  ])("takes nothing on %s", async (_, claim) => {
    const { session, receive, told } = open();
    untyped(claimFrames, session, claim);
    await receive([3, "x", {}]);
    expect(told()).toMatchObject([{ type: "frame" }, { type: "late-response" }]);
  });

  it.each([
    ["returns false", () => false],
    [
      "throws",
      () => {
        throw new Error("no");
      },
    ],
  ])("gives a frozen copy, which leaves the session its own frame when it %s", async (_, end) => {
    const { session, receive, told, written } = open();
    const requests: unknown[] = [];
    onCall(session, "Reset", (request) => {
      requests.push(request);
      return accepted as never;
    });
    const changes: boolean[] = [];
    untyped(claimFrames, session, (frame: ReceivedFrame) => {
      const { decoded } = frame;
      const parts = (decoded.ok ? decoded.frame : decoded.value) as unknown[];
      const holder = decoded.ok ? decoded : decoded.diagnostic;
      changes.push(
        Reflect.set(frame, "raw", "[]"),
        Reflect.set(frame, "decoded", undefined),
        Reflect.set(decoded, "ok", !decoded.ok),
        Reflect.set(holder, decoded.ok ? "frame" : "messageId", "other"),
        Reflect.set(parts, 1, "other"),
        Reflect.set(parts[3] as object, "type", "Hard"),
      );
      expect(() => parts.push("more")).toThrow(TypeError);
      expect(frame.decoded).toBe(decoded);
      return end();
    });
    await receive([2, "a", "Reset", { type: "Soft" }]);
    // Refused by the codec, for a payload that is an array.
    await receive([2, "b", "Reset", ["Soft"]]);
    expect(changes).toEqual(Array.from({ length: 12 }, () => false));
    expect(requests).toEqual([{ type: "Soft" }]);
    expect(written).toEqual([
      '[3,"a",{"status":"Accepted"}]',
      expect.stringMatching(/^\[4,"b","FormationViolation"/),
    ]);
    expect(told().filter(({ type }) => type === "refused-frame")).toMatchObject([
      { messageId: "b" },
    ]);
  });

  it("leaves the request of a handler writable, and tells the text all the same", async () => {
    const { session, receive } = open();
    const seen: ReceivedFrame[] = [];
    claimFrames(session, (frame) => {
      seen.push(frame);
      return false;
    });
    const changed: unknown[] = [];
    onCall(session, "Reset", (request) => {
      changed.push(Reflect.set(request, "type", "Hard"), request.type);
      return accepted as never;
    });
    await receive([2, "a", "Reset", { type: "Soft" }]);
    expect(changed).toEqual([true, "Hard"]);
    // Read only now, after the handler has changed its own.
    expect(seen[0]!.decoded).toMatchObject({ frame: [2, "a", "Reset", { type: "Soft" }] });
  });

  it.each([
    ["at once", true],
    ["only once the session is done with it", false],
  ])("keeps for a function that leaves the frames what it reads %s", async (_, atOnce) => {
    const { session, receive, told, written } = open();
    const seen: ReceivedFrame[] = [];
    const kept: unknown[] = [];
    claimFrames(session, (frame) => {
      seen.push(frame);
      if (atOnce) kept.push(frame.decoded);
      return false;
    });
    const requests: unknown[] = [];
    onCall(session, "SendLocalList", (request) => {
      const list = request.localAuthorizationList as { idTag: string }[];
      requests.push(structuredClone(request));
      // The request is the handler's own, at every depth.
      list[0]!.idTag = "changed";
      list.push({ idTag: "more" });
      return accepted as never;
    });
    const list = { listVersion: 1, updateType: "Full", localAuthorizationList: [{ idTag: "A" }] };
    const answer = { idTagInfo: { status: "Accepted" } };
    const frames = [
      [2, "a", "SendLocalList", list],
      // Refused by the validation, then by the codec, then of no CALL.
      [2, "b", "SendLocalList", { ...list, listVersion: "1" }],
      [2, "c", "SendLocalList", [list]],
      [3, "unknown", answer],
    ];
    for (const frame of frames) await receive(frame);
    const authorized = call(session, "Authorize", { idTag: "A" });
    await turn();
    const [, id] = JSON.parse(written.at(-1)!) as [number, string];
    frames.push([3, id, answer]);
    await receive(frames.at(-1));
    const result = await authorized;
    if (!result.ok) throw new Error(result.error.kind);
    expect(result.value).toEqual(answer);
    expect(Reflect.set(result.value.idTagInfo, "status", "Blocked")).toBe(true);
    await receive([2, "d", "SendLocalList", list]);
    frames.push([2, "d", "SendLocalList", list]);

    // The session did all that it does without the function.
    expect(requests).toEqual([list, list]);
    expect(written).toEqual([
      '[3,"a",{"status":"Accepted"}]',
      expect.stringMatching(/^\[4,"b","TypeConstraintViolation"/),
      expect.stringMatching(/^\[4,"c","FormationViolation"/),
      `[2,"${id}","Authorize",{"idTag":"A"}]`,
      '[3,"d",{"status":"Accepted"}]',
    ]);
    expect(told().filter(({ type }) => type === "late-response")).toMatchObject([
      { messageId: "unknown", reply: "unmatched" },
    ]);

    // What the function kept is that of the texts, whatever became of the messages.
    const isFrozen = (value: unknown): boolean =>
      typeof value !== "object" ||
      value === null ||
      (Object.isFrozen(value) && Object.values(value).every(isFrozen));
    const decoded = seen.map((frame) => frame.decoded);
    expect(decoded.map((one) => (one.ok ? one.frame : one.value))).toEqual(frames);
    expect(decoded.every(isFrozen)).toBe(true);
    for (const [index, one] of kept.entries()) expect(decoded[index]).toBe(one);
    expect(kept).toHaveLength(atOnce ? frames.length : 0);
  });

  it("is one function at a time, and none after the end", async () => {
    const { session, listener, receive } = open();
    const seen: unknown[] = [];
    const claim = (frame: ReceivedFrame) => {
      seen.push(frame);
      return true;
    };
    const first = claimFrames(session, claim);
    expect(() => claimFrames(session, claim)).toThrow("already claimed");
    first();
    const second = claimFrames(session, claim);
    // Removes its own registration, not that of the same function made later.
    first();
    expect(() => claimFrames(session, claim)).toThrow("already claimed");
    listener.closed();
    await receive([3, "x", {}]);
    expect(seen).toEqual([]);
    second();
    expect(() => untyped(claimFrames, session, "no")).toThrow(TypeError);
    expect(() => untyped(claimFrames, {}, () => true)).toThrow(TypeError);
  });
});

describe("a raw exchange beside a nominal session", () => {
  it("has its reply, and the session goes on", async () => {
    const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
    const stations = createStation({ offers });
    const connected = connectMemory(stations, createCsms({ offers }), { identity: "CP-1" });
    if (!connected.ok) throw new Error(connected.error.kind);
    const { station, csms } = connected.value;
    onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    const late: unknown[] = [];
    onEvent(stations, "late-response", (event) => void late.push(event));
    const raw: string[] = [];
    onEvent(stations, "raw-frame", ({ direction }) => void raw.push(direction));

    const { signal } = new AbortController();
    const text = '[2,"mine","Heartbeat",{"extra":1}]';
    const [reply, nominal] = await Promise.all([
      exchangeRaw(stations, station, "mine", text, signal),
      call(station, "Heartbeat", {}),
    ]);
    expect(reply).toMatchObject({
      kind: "reply",
      frame: { decoded: { ok: true, frame: [4, "mine", expect.any(String), "", {}] } },
    });
    expect(nominal).toMatchObject({ ok: true });
    expect(late).toEqual([]);
    expect(raw.sort()).toEqual(["incoming", "outgoing"]);
    await expect(call(station, "Heartbeat", {})).resolves.toMatchObject({ ok: true });
  });

  it("tells the end of the connection from a silence", async () => {
    const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
    const link = createMemoryLink();
    const stations = createStation({ offers });
    const connected = connectMemory(stations, createCsms({ offers }), { link });
    if (!connected.ok) throw new Error(connected.error.kind);
    const { station } = connected.value;
    // No one answers a type that no edition defines.
    const ignored = (signal: AbortSignal) =>
      exchangeRaw(stations, station, "mine", '[9,"mine"]', signal);
    const silence = new AbortController();
    const silent = ignored(silence.signal);
    await turn();
    silence.abort();
    expect(await silent).toEqual({ kind: "aborted" });

    const { signal } = new AbortController();
    const cut = ignored(signal);
    await turn();
    link.disconnect();
    expect(await cut).toEqual({ kind: "closed" });
    expect(await ignored(signal)).toEqual({ kind: "closed" });
  });

  it("leaves a CALL of the peer with the same id to its handler, and claims one reply", async () => {
    const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
    const stations = createStation({ offers });
    // Every CALL of this CSMS has the id of the raw one.
    const connected = connectMemory(stations, createCsms({ offers, ids: { next: () => "mine" } }));
    if (!connected.ok) throw new Error(connected.error.kind);
    const { station, csms } = connected.value;
    onCall(station, "ClearCache", () => ({ status: "Accepted" }));
    const late: string[] = [];
    onEvent(stations, "late-response", ({ messageId }) => void late.push(messageId));
    let outcome: unknown;
    const { signal } = new AbortController();
    const exchange = exchangeRaw(stations, station, "mine", '[9,"mine"]', signal);
    void exchange.then((value) => (outcome = value));
    expect(await call(csms, "ClearCache", {})).toMatchObject({ ok: true });
    await turn();
    expect(outcome).toBeUndefined();

    // Both at once: the exchange has not released its claim yet when the second comes.
    void sendRaw(csms, '[4,"mine","Malformed"]');
    void sendRaw(csms, '[3,"mine",{}]');
    await turn();
    expect(outcome).toMatchObject({ kind: "reply", frame: { raw: '[4,"mine","Malformed"]' } });
    expect(late).toEqual(["mine"]);
  });

  it("is aborted before, during and after the write, and leaves nothing on the signal", async () => {
    const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
    const stations = createStation({ offers });
    const connected = connectMemory(stations, createCsms({ offers }));
    if (!connected.ok) throw new Error(connected.error.kind);
    const { station, csms } = connected.value;
    onCall(csms, "Heartbeat", () => ({ currentTime: "2026-01-01T00:00:00Z" }));
    const text = '[2,"mine","Heartbeat",{}]';
    const before = exchangeRaw(stations, station, "mine", text, AbortSignal.abort());
    expect(await before).toEqual({ kind: "aborted" });
    const controller = new AbortController();
    const during = exchangeRaw(stations, station, "mine", '[9,"mine"]', controller.signal);
    controller.abort();
    expect(await during).toEqual({ kind: "aborted" });

    const { signal } = new AbortController();
    const listeners = new Set<unknown>();
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (type: string, listener: never) => {
      listeners.add(listener);
      addEventListener.call(signal, type, listener);
    };
    signal.removeEventListener = (type: string, listener: never) => {
      listeners.delete(listener);
      removeEventListener.call(signal, type, listener);
    };
    const replied = await exchangeRaw(stations, station, "mine", text, signal);
    expect(replied).toMatchObject({ kind: "reply" });
    expect(listeners.size).toBe(0);
  });
});
