import { describe, expect, it } from "vite-plus/test";
import { call, NotTransmittedError, onCall, onEvent, onSend, send } from "../src/index.js";
import * as root from "../src/index.js";
import * as wire from "../src/wire/index.js";
import { refusedWith } from "./refused-payload.js";
import { openPeer, reported } from "./session-peer.js";

type Role = "station" | "csms";

// The session decodes incoming text with `decodeFrame` for its negotiated
// version: frame shapes J16 §4.2.1-4.2.3, P4-201 §4.2.1-4.2.3 and §7.1,
// P4-21 §4.2.1-4.2.4; payload `null` allowed by J16 Table 4 and P4 §4.1.5.
function peer<V extends "1.6" | "2.0.1" | "2.1", R extends Role>(version: V, role: R) {
  const written: unknown[] = [];
  const incoming: number[] = [];
  const { session, listener } = openPeer(version, role, async (raw) => {
    written.push(JSON.parse(raw));
  });
  onEvent(session, "frame", ({ direction, messageType }) => {
    if (direction === "incoming") incoming.push(messageType);
  });
  const invalid: unknown[] = [];
  onEvent(session, "invalid-payload", (event) => {
    invalid.push(reported(event));
  });
  const receive = async (frame: unknown) => {
    listener.message(JSON.stringify(frame));
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  return { session, written, incoming, invalid, receive };
}

async function settles(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  return settled;
}

const legacyBoot = { chargePointVendor: "Example", chargePointModel: "A" };
const modernBoot = {
  chargingStation: { model: "A", vendorName: "Example" },
  reason: "PowerUp",
} as const;

describe("session frame decoding", () => {
  it.each([
    ["null", null],
    ["an array", []],
    ["a number", 1],
  ] as const)(
    "settles a CALLRESULT whose payload is %s as an invalid-response failure",
    async (_, payload) => {
      const station = peer("1.6", "station");
      const outcome = call(station.session, "BootNotification", legacyBoot);
      await station.receive([3, "1", payload]);
      expect(await settles(outcome)).toBe(true);
      await expect(outcome).resolves.toEqual({
        ok: false,
        error: { kind: "invalid-response", message: expect.any(String) },
      });
    },
  );

  it.each([
    ["1.6", "FormationViolation"],
    ["2.0.1", "ProtocolError"],
    ["2.1", "ProtocolError"],
  ] as const)(
    "refuses a CALL whose payload is null on %s with %s, before its handler",
    async (version, code) => {
      // Typed as 2.1 to pick one payload shape; the session runs on `version`.
      const station = peer(version as "2.1", "station");
      const received: unknown[] = [];
      onCall(station.session, "Reset", (request) => {
        received.push(request);
        return { status: "Accepted" };
      });
      await station.receive([2, "reset-1", "Reset", null]);
      expect(received).toEqual([]);
      expect(station.written).toEqual([[4, "reset-1", code, "", {}]]);
      expect(station.invalid).toEqual([
        {
          type: "invalid-payload",
          messageType: 2,
          messageId: "reset-1",
          action: "Reset",
          ...refusedWith(code),
        },
      ]);
    },
  );

  it("answers a CALL with a null payload and no handler with the payload code", async () => {
    const csms = peer("1.6", "csms");
    await csms.receive([2, "boot-1", "BootNotification", null]);
    expect(csms.written).toEqual([[4, "boot-1", "FormationViolation", "", {}]]);
    expect(csms.invalid).toEqual([
      {
        type: "invalid-payload",
        messageType: 2,
        messageId: "boot-1",
        action: "BootNotification",
        ...refusedWith("FormationViolation"),
      },
    ]);
  });

  it("answers a CALL with an object payload and no handler with NotSupported", async () => {
    const csms = peer("1.6", "csms");
    await csms.receive([2, "boot-1", "BootNotification", legacyBoot]);
    expect(csms.written).toEqual([[4, "boot-1", "NotSupported", "", {}]]);
    expect(csms.invalid).toEqual([]);
  });

  // Cataloguing the 1.6 Security Whitepaper actions (ADR 0007) does not change
  // the answer: every catalogued action without handler is recognized and not
  // supported, theirs alike.
  it.each([
    ["csms", "SignCertificate", { csr: "-----BEGIN CERTIFICATE REQUEST-----" }],
    [
      "station",
      "GetLog",
      { logType: "SecurityLog", requestId: 1, log: { remoteLocation: "https://logs.example.com" } },
    ],
  ] as const)(
    "answers a valid whitepaper CALL without handler with NotSupported (%s, %s)",
    async (receiver, action, payload) => {
      const session = peer("1.6", receiver);
      await session.receive([2, "sec-1", action, payload]);
      expect(session.written).toEqual([[4, "sec-1", "NotSupported", "", {}]]);
      expect(session.invalid).toEqual([]);
    },
  );

  it.each([
    ["1.6", "an array", [], "FormationViolation"],
    ["1.6", "a scalar", 1, "FormationViolation"],
    ["2.0.1", "an array", [], "ProtocolError"],
    ["2.0.1", "a scalar", "x", "ProtocolError"],
    ["2.1", "an array", [], "ProtocolError"],
    ["2.1", "a scalar", true, "ProtocolError"],
  ] as const)(
    "refuses a %s CALL whose payload is %s with its payload code",
    async (version, _, payload, code) => {
      // Typed as 2.1 to pick one payload shape; the session runs on `version`.
      const station = peer(version as "2.1", "station");
      const received: unknown[] = [];
      onCall(station.session, "Reset", (request) => {
        received.push(request);
        return { status: "Accepted" };
      });
      await station.receive([2, "reset-1", "Reset", payload]);
      expect(received).toEqual([]);
      expect(station.written).toEqual([[4, "reset-1", code, "", {}]]);
      expect(station.invalid).toEqual([
        {
          type: "invalid-payload",
          messageType: 2,
          messageId: "reset-1",
          action: "Reset",
          ...refusedWith(code),
        },
      ]);
    },
  );

  it.each([
    ["null", null],
    ["an array", []],
  ] as const)("drops a 2.1 SEND whose payload is %s before its handler", async (_, payload) => {
    const csms = peer("2.1", "csms");
    const received: unknown[] = [];
    onSend(csms.session, "NotifyPeriodicEventStream", (request) => {
      received.push(request);
    });
    await csms.receive([6, "send-1", "NotifyPeriodicEventStream", payload]);
    expect(received).toEqual([]);
    expect(csms.written).toEqual([]);
    expect(csms.invalid).toEqual([
      {
        type: "invalid-payload",
        messageType: 6,
        messageId: "send-1",
        action: "NotifyPeriodicEventStream",
        ...refusedWith("ProtocolError"),
      },
    ]);
  });

  // A string in the third position is where an unsigned CALL has its action.
  it.each(
    (["2.0.1", "2.1"] as const).flatMap((version) =>
      [[], "BootNotification", "Nothing"].map((extension) => [version, extension] as const),
    ),
  )(
    "neither answers nor reports a %s signed CALL with the malformed extension %j",
    async (version, extension) => {
      const csms = peer(version, "csms");
      const frame = [2, "signed-1", extension, "BootNotification-Signed", { payload: "x" }];
      // Refused for its payload, as an unsigned CALL that gets an answer is.
      expect(wire.decodeFrame(JSON.stringify(frame), { version })).toMatchObject({
        ok: false,
        diagnostic: { reason: "invalid-payload", messageType: 2, messageId: "signed-1" },
      });
      await csms.receive(frame);
      expect(csms.written).toEqual([]);
      expect(csms.invalid).toEqual([]);
    },
  );

  it.each([
    ["1.6", 5],
    ["1.6", 6],
    ["2.0.1", 5],
    ["2.0.1", 6],
  ] as const)("ignores message type %s/%i the version does not define", async (version, type) => {
    const csms = peer(version, "csms");
    const frame =
      type === 5
        ? [5, "x-1", "InternalError", "", {}]
        : [6, "x-1", "NotifyPeriodicEventStream", {}];
    await csms.receive(frame);
    expect(csms.incoming).toEqual([]);
    expect(csms.written).toEqual([]);
  });

  it("still observes a CALLRESULTERROR on 2.1", async () => {
    const csms = peer("2.1", "csms");
    await csms.receive([5, "x-1", "InternalError", "", {}]);
    expect(csms.incoming).toEqual([5]);
    expect(csms.written).toEqual([]);
  });

  it.each([
    ["an empty message id", [2, "", "Reset", { type: "Soft" }], []],
    [
      "a message id over 36 characters",
      [2, "x".repeat(37), "Reset", { type: "Soft" }],
      [[4, "x".repeat(37), "FormationViolation", "", {}]],
    ],
    [
      "an empty action",
      [2, "a-1", "", { type: "Soft" }],
      [[4, "a-1", "FormationViolation", "", {}]],
    ],
  ])("does not observe a 1.6 CALL with %s, and answers if it can", async (_, frame, answers) => {
    const station = peer("1.6", "station");
    await station.receive(frame);
    expect(station.incoming).toEqual([]);
    expect(station.written).toEqual(answers);
  });

  it.each(["2.0.1", "2.1"] as const)(
    "refuses a %s CALLERROR whose description exceeds 255 characters, which settles its call",
    async (version) => {
      // Typed as 2.1 to pick one payload shape; the session runs on `version`.
      const station = peer(version as "2.1", "station");
      const outcome = call(station.session, "BootNotification", modernBoot);
      // P4 Table 7: ErrorDescription is string[255].
      await station.receive([4, "1", "InternalError", "x".repeat(256), { at: 1 }]);
      expect(station.incoming).toEqual([]);
      await expect(outcome).resolves.toEqual({
        ok: false,
        error: { kind: "invalid-response", message: expect.stringMatching(/./) },
      });
    },
  );

  it("leaves a call pending on a 2.1 CALLERROR with an over-long description and an unusable message id", async () => {
    const station = peer("2.1", "station");
    const outcome = call(station.session, "BootNotification", modernBoot);
    await station.receive([4, "", "InternalError", "x".repeat(256), {}]);
    expect(station.incoming).toEqual([]);
    expect(await settles(outcome)).toBe(false);
  });

  it("resolves a 1.6 CALLERROR whatever its description length", async () => {
    const station = peer("1.6", "station");
    const outcome = call(station.session, "BootNotification", legacyBoot);
    await station.receive([4, "1", "InternalError", "x".repeat(256), {}]);
    await expect(outcome).resolves.toMatchObject({
      ok: false,
      error: { kind: "remote", code: "InternalError" },
    });
  });

  it.each(["2.0.1", "2.1"] as const)(
    "neither observes nor answers a signed CALL on %s",
    async (version) => {
      const csms = peer(version, "csms");
      await csms.receive([2, "signed-1", {}, "BootNotification-Signed", { payload: "x" }]);
      expect(csms.incoming).toEqual([]);
      expect(csms.written).toEqual([]);
    },
  );

  it("no longer exports inspectWire", () => {
    expect("inspectWire" in wire).toBe(false);
    expect("inspectWire" in root).toBe(false);
  });
});

// #67: `encodeFrame` refuses values JSON would rewrite; the session's encode
// step turns that refusal into a TypeError (ADR 0001, programmer error).
describe("session encoding of values JSON would alter", () => {
  it("resolves a call whose payload holds undefined as a transport failure carrying the TypeError", async () => {
    const station = peer("1.6", "station");
    const outgoing: number[] = [];
    onEvent(station.session, "frame", ({ direction, messageType }) => {
      if (direction === "outgoing") outgoing.push(messageType);
    });
    const request = { ...legacyBoot, firmwareVersion: undefined } as unknown as typeof legacyBoot;
    const outcome = await call(station.session, "BootNotification", request);
    expect(outcome).toEqual({
      ok: false,
      error: { kind: "transport", cause: expect.any(TypeError) },
    });
    const cause = (outcome as { error: { cause: Error } }).error.cause;
    expect(cause.message).toContain("/3/firmwareVersion");
    expect(station.written).toEqual([]);
    expect(outgoing).toEqual([]);
  });

  it("answers InternalError when a handler response holds undefined", async () => {
    const station = peer("2.1", "station");
    const events: string[] = [];
    onEvent(station.session, "handler-error", ({ type }) => events.push(type));
    onCall(station.session, "Reset", () => ({ status: "Accepted", extra: undefined }) as never);
    await station.receive([2, "reset-1", "Reset", { type: "Immediate" }]);
    expect(events).toEqual(["handler-error"]);
    expect(station.written).toEqual([[4, "reset-1", "InternalError", "", {}]]);
  });
});

// A `Transport.write` that rejects may have sent the text, unless it proves otherwise.
describe("session over a transport that refuses a text", () => {
  const cause = new Error("The peer is gone");
  const proof = new NotTransmittedError("Not sent", { cause });
  const refusing = <V extends "1.6" | "2.1">(version: V, error: unknown) => {
    const { session } = openPeer(version, "station", () => Promise.reject(error));
    const frames: unknown[] = [];
    onEvent(session, "frame", (event) => frames.push(event));
    return { session, frames };
  };
  const refusals = [
    [
      "does not know the outcome of",
      cause,
      { kind: "outcome-unknown", reason: "transport", cause },
    ],
    ["fails", proof, { kind: "transport", cause: proof }],
  ] as const;

  it.each(refusals)("%s a call whose write is refused", async (_, error, expected) => {
    const { session, frames } = refusing("1.6", error);
    await expect(call(session, "BootNotification", legacyBoot)).resolves.toEqual({
      ok: false,
      error: expected,
    });
    expect(frames).toEqual([]);
  });

  it.each(refusals)("%s a send whose write is refused", async (_, error, expected) => {
    const { session, frames } = refusing("2.1", error);
    const outcome = send(session, "NotifyPeriodicEventStream", {
      id: 0,
      pending: 0,
      basetime: "2026-01-01T00:00:00Z",
      data: [{ t: 0, v: "10" }],
    });
    await expect(outcome).resolves.toEqual({ ok: false, error: expected });
    expect(frames).toEqual([]);
  });

  it.each([
    ["a CALLRESULT", { type: "Soft" }, 3],
    ["a CALLERROR", null, 4],
  ])("reports %s that cannot be written", async (_, payload, messageType) => {
    const { session, listener } = openPeer("1.6", "station", () => Promise.reject(cause));
    const events: unknown[] = [];
    onEvent(session, "frame", ({ direction }) => events.push(direction));
    for (const type of ["receive-error", "write-failure"] as const) {
      onEvent(session, type, (event) => events.push(reported(event)));
    }
    onCall(session, "Reset", () => ({ status: "Accepted" }));
    listener.message(JSON.stringify([2, "reset-1", "Reset", payload]));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(events).toEqual([
      "incoming",
      { type: "write-failure", messageType, messageId: "reset-1" },
    ]);
  });
});
