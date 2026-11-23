import { describe, expect, it } from "vite-plus/test";
import {
  call,
  connectMemory,
  decodeFrame,
  onCall,
  onEvent,
  onSend,
  send,
  submit,
} from "../src/index.js";

import { bindSession } from "../src/rpc/session.js";

const legacy = { version: "1.6", binding: "json" } as const;
const latest = { version: "2.1", binding: "json" } as const;
const request = { chargePointVendor: "Example", chargePointModel: "A" };
const response = { status: "Accepted", currentTime: "2026-01-01T00:00:00Z", interval: 60 } as const;

describe("functional API prototype", () => {
  it("exchanges BootNotification and Reset in opposite directions", async () => {
    const { station, csms } = connectMemory(legacy, legacy);
    expect(Object.isFrozen(station)).toBe(true);

    const bootCalls: string[] = [];
    const observed: number[] = [];
    const unsubscribe = onEvent(station, "frame", async ({ messageType }) => {
      observed.push(messageType);
      throw Error("observer failure");
    });
    const removeBoot = onCall(csms, "BootNotification", (payload) => {
      bootCalls.push(payload.chargePointVendor);
      return response;
    });
    onCall(station, "Reset", () => ({ status: "Accepted" }));

    const exchange = submit(station, "BootNotification", request);
    expect(exchange.messageId).toBeTruthy();
    await expect(exchange.outcome).resolves.toEqual({ ok: true, value: response });
    await expect(call(csms, "Reset", { type: "Soft" })).resolves.toEqual({
      ok: true,
      value: { status: "Accepted" },
    });

    expect(bootCalls).toEqual(["Example"]);
    expect(observed).toEqual([2, 3, 2, 3]);
    unsubscribe();
    unsubscribe();
    removeBoot();
    await expect(call(station, "BootNotification", request)).resolves.toMatchObject({
      ok: false,
      error: { kind: "remote", code: "NotImplemented" },
    });
  });

  it("reports a local SEND independently of asynchronous peer processing", async () => {
    const { station, csms } = connectMemory(latest, latest);
    let receive!: (value: string) => void;
    const received = new Promise<string>((resolve) => {
      receive = resolve;
    });
    let finish!: () => void;
    const completion = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const inboundTypes: number[] = [];
    onEvent(station, "frame", (event) => {
      if (event.type === "frame" && event.direction === "incoming")
        inboundTypes.push(event.messageType);
    });
    onSend(csms, "NotifyPeriodicEventStream", async ({ data }) => {
      receive(data[0]?.v ?? "");
      await completion;
    });

    const result = await send(station, "NotifyPeriodicEventStream", {
      id: 0,
      pending: 0,
      basetime: "2026-01-01T00:00:00Z",
      data: [{ t: 0, v: "10" }],
    });
    expect(result).toMatchObject({
      ok: true,
      value: { messageId: expect.any(String), written: true },
    });
    await expect(received).resolves.toBe("10");
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(inboundTypes).toEqual([]);
  });

  it("waits for local transport completion before reporting SEND written", async () => {
    let resolveWrite!: () => void;
    const write = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    const station = bindSession(
      "2.1",
      "station",
      () => write,
      () => {},
    );
    const events: string[] = [];
    onEvent(station, "frame", ({ direction }) => {
      events.push(direction);
    });
    let settled = false;
    const sending = send(station, "NotifyPeriodicEventStream", {
      id: 0,
      pending: 0,
      basetime: "2026-01-01T00:00:00Z",
      data: [{ t: 0, v: "10" }],
    }).then((result) => {
      settled = true;
      return result;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    expect(events).toEqual([]);
    resolveWrite();
    await expect(sending).resolves.toMatchObject({ ok: true, value: { written: true } });
    expect(events).toEqual(["outgoing"]);
  });

  it("reports handler faults as results and rejects forged sessions", async () => {
    const { station, csms } = connectMemory(legacy, legacy);
    onCall(csms, "BootNotification", () => {
      throw Error("application failure");
    });

    await expect(call(station, "BootNotification", request)).resolves.toMatchObject({
      ok: false,
      error: { kind: "remote", code: "InternalError" },
    });
    const forged = { ...station };
    expect(() => Reflect.apply(call, undefined, [forged, "BootNotification", request])).toThrow(
      TypeError,
    );
  });

  it.each([false, true])(
    "contains a failed reply write (handler present: %s)",
    async (hasHandler) => {
      let receive!: (raw: string) => void;
      const writes: number[] = [];
      const events: string[] = [];
      const csms = bindSession(
        "1.6",
        "csms",
        (raw) => {
          writes.push(JSON.parse(raw)[0]);
          const error = new Error("transport write failed");
          if (hasHandler) return Promise.reject(error);
          throw error;
        },
        (receiver) => {
          receive = receiver;
        },
      );
      if (hasHandler) onCall(csms, "BootNotification", () => response);
      onEvent(csms, "handler-error", ({ type }) => events.push(type));
      onEvent(csms, "receive-error", ({ type }) => events.push(type));

      receive(JSON.stringify([2, "boot-1", "BootNotification", request]));
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(writes).toEqual([hasHandler ? 3 : 4]);
      expect(events).toEqual(["receive-error"]);
    },
  );

  for (const version of ["1.2", "1.5"]) {
    for (const binding of ["json", "soap"]) {
      it(`refuses an offer of OCPP ${version} over ${binding} forced past the types`, () => {
        const offer = { version, binding } as never;
        expect(() => connectMemory(offer, offer)).toThrow(
          new TypeError("In-memory endpoints must agree on a supported JSON profile"),
        );
      });
    }
  }

  it("preserves original input while decoding frames without a session", () => {
    const raw = ' [2, "request-1", "Reset", { "type": "Soft" }] ';
    expect(decodeFrame(raw, legacy)).toEqual({
      ok: true,
      raw,
      frame: [2, "request-1", "Reset", { type: "Soft" }],
    });
    expect(decodeFrame("invalid json", legacy)).toMatchObject({
      ok: false,
      raw: "invalid json",
      diagnostic: { reason: "invalid-json" },
    });
    expect(decodeFrame('[2,"x","Reset",[]]', legacy)).toMatchObject({
      ok: false,
      diagnostic: { reason: "invalid-payload" },
    });
  });
});
