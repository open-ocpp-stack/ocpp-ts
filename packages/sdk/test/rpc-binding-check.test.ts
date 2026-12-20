// The binding check of a SOAP offer (ADR 0020): the contract of its sessions on
// the four message paths, its failures, and no fallback to the JSON schemas.
import { describe, expect, it } from "vite-plus/test";
import { call, defineOffer, onCall } from "../src/index.js";
import type { SessionEvent } from "../src/index.js";
import {
  PayloadRefusedError,
  createSoapEndpoint,
  defineBindingOffer,
  openLogicalSession,
} from "../src/rpc/transport.js";
import type {
  BindingCheck,
  BindingDiagnostic,
  Channel,
  ChannelListener,
  MessageHead,
  OutboundMessage,
  PayloadTarget,
} from "../src/rpc/transport.js";
import { onEvent } from "../src/rpc/index.js";
import { createVirtualTime } from "../src/testing/index.js";
import { createValidator, defineDataTransfer } from "../src/validation/index.js";
import { STRUCTURAL_CHECK } from "../src/validation/extensions.js";
import { schemas } from "../src/validation/v16.js";
import { allActions16, bindingOffer16, jsonCheck, soapActions } from "./binding-offer.js";
import { accepted, boot, countingIds, untyped } from "./session-peer.js";

/** A channel that writes each message as its JSON, or refuses it with `refuse`. */
function fakeChannel(refuse?: (message: OutboundMessage) => unknown) {
  const writes: {
    readonly raw: string;
    readonly head: MessageHead | undefined;
  }[] = [];
  let listener: ChannelListener | undefined;
  const channel: Channel = {
    encode(message: OutboundMessage) {
      const refusal = refuse?.(message);
      if (refusal !== undefined) return { ok: false, error: refusal };
      // As the peer reads it: decoded from the text, as a real channel gives it.
      const raw = JSON.stringify(message);
      const decoded = JSON.parse(raw) as {
        payload?: unknown;
        details?: unknown;
      };
      const payload: unknown = "payload" in message ? decoded.payload : decoded.details;
      return { ok: true, value: { raw, payload } };
    },
    write(raw, head) {
      writes.push({ raw, head });
      return Promise.resolve();
    },
    subscribe(given) {
      listener = given;
    },
  };
  return { channel, writes, peer: () => listener! };
}

/** A logical session of `role` whose offer checks with `check`. */
function open<const R extends "station" | "csms">(
  role: R,
  check: BindingCheck,
  refuse?: (message: OutboundMessage) => unknown,
) {
  const time = createVirtualTime();
  const endpoint = createSoapEndpoint(role, {
    offers: [bindingOffer16(check)],
    clock: time.clock,
    scheduler: time.scheduler,
    ids: countingIds(),
  });
  const fake = fakeChannel(refuse);
  const { session } = openLogicalSession(endpoint, role, {
    identity: "CP1",
    channel: fake.channel,
    initiator: () => "peer",
    reason: () => "closed",
  });
  const told: SessionEvent[] = [];
  onEvent(session, "receive-error", (event) => void told.push(event));
  return { time, session, ...fake, told };
}

/** A check that records its targets and gives `verdict` for each. */
function recording(
  verdict: (target: PayloadTarget, payload: unknown) => unknown = () => undefined,
) {
  const targets: PayloadTarget[] = [];
  const check = ((target, payload) => {
    targets.push({ ...target });
    return verdict(target, payload);
  }) as BindingCheck;
  return { targets, check };
}

const refusal: BindingDiagnostic = {
  instancePath: "/meterValue",
  keyword: "minOccurs",
  category: "occurrence",
};
const time0 = { currentTime: "2026-12-19T00:00:00Z" };

/** The CALLERROR a fake peer was answered with, as written. */
const errorOf = (raw: string) => JSON.parse(raw) as { kind: string; code: string };

describe("defineOffer and defineBindingOffer", () => {
  it("keeps defineOffer to the JSON binding, naming the SOAP offer", () => {
    expect(() => untyped(defineOffer, { version: "1.6", binding: "soap", schemas })).toThrow(
      new TypeError(
        "defineOffer is for the JSON binding: a SOAP offer is defineSoapOffer's, of @open-ocpp-stack/ocpp-ts-soap",
      ),
    );
  });

  it("defines a frozen SOAP offer of 1.6", () => {
    const offer = bindingOffer16();
    expect(Object.isFrozen(offer)).toBe(true);
    expect(offer).toStrictEqual({ version: "1.6", binding: "soap" });
  });

  it("defines a SOAP offer of 1.2 and of 1.5, on the actions of their own catalogs", () => {
    for (const version of ["1.2", "1.5"] as const) {
      const actions = {
        station: soapActions(version, "station"),
        csms: soapActions(version, "csms"),
      };
      const offer = defineBindingOffer({ version, binding: "soap", check: jsonCheck, actions });
      expect(offer).toStrictEqual({ version, binding: "soap" });
    }
  });

  const base = {
    version: "1.6",
    binding: "soap",
    check: jsonCheck,
    actions: allActions16,
  };
  it.each([
    ["no options", undefined, "The options of a binding offer must be an object"],
    [
      "OCPP 2.0.1",
      { ...base, version: "2.0.1" },
      "A binding offer is for SOAP on OCPP 1.2, 1.5 or 1.6",
    ],
    [
      "the JSON binding",
      { ...base, binding: "json" },
      "A binding offer is for SOAP on OCPP 1.2, 1.5 or 1.6",
    ],
    [
      "the 1.6 actions on OCPP 1.5",
      { ...base, version: "1.5" },
      "The 1.5 SOAP binding has no ClearChargingProfile CALL of the csms",
    ],
    ["no check", { ...base, check: undefined }, "The check of a binding offer must be a function"],
    [
      "a capture",
      { ...base, capture: () => undefined },
      "A binding offer takes no capture (ADR 0020)",
    ],
    ["schemas", { ...base, schemas }, "A binding offer takes no schemas (ADR 0020)"],
    [
      "a compatibility",
      { ...base, compatibility: { profiles: [] } },
      "A binding offer takes no compatibility (ADR 0020)",
    ],
    [
      "no actions",
      { ...base, actions: undefined },
      "The actions of a binding offer must be an object",
    ],
    [
      "no actions of the CSMS",
      { ...base, actions: { station: allActions16.station } },
      "The actions of a binding offer list the csms's",
    ],
    [
      "an authorized action missing",
      { ...base, actions: { ...allActions16, station: ["Heartbeat"] } },
      "The binding carries no Authorize CALL of the station",
    ],
    [
      "vendor actions",
      { ...base, extensions: { actions: [] } },
      "A binding offer takes a DataTransfer registry only",
    ],
  ])("refuses %s", (_, options, message) => {
    expect(() => untyped(defineBindingOffer, options)).toThrow(new TypeError(message));
  });

  it.each([
    [
      "an action of the JSON-only catalog",
      { station: [...allActions16.station, "SignCertificate"] },
      "The 1.6 SOAP binding has no SignCertificate CALL of the station",
    ],
    [
      "an action of the other role",
      { csms: [...allActions16.csms, "BootNotification"] },
      "The 1.6 SOAP binding has no BootNotification CALL of the csms",
    ],
    [
      "a vendor name",
      { station: [...allActions16.station, "VendorPing"] },
      "The 1.6 SOAP binding has no VendorPing CALL of the station",
    ],
    [
      "a value that is no string",
      { station: [...allActions16.station, 1] },
      "The 1.6 SOAP binding has no 1 CALL of the station",
    ],
    [
      "an action listed twice",
      { station: [...allActions16.station, "Heartbeat"] },
      "The actions of the station list Heartbeat twice",
    ],
  ])("refuses %s, an action list that drifts from the catalog", (_, listed, message) => {
    expect(() =>
      untyped(defineBindingOffer, { ...base, actions: { ...allActions16, ...listed } }),
    ).toThrow(new TypeError(message));
  });

  it("takes the exact lists of the 1.6 SOAP catalog, in any order", () => {
    const reversed = {
      station: [...allActions16.station].reverse(),
      csms: [...allActions16.csms].reverse(),
    };
    expect(() => defineBindingOffer({ ...base, actions: reversed } as never)).not.toThrow();
    expect(allActions16.station).not.toContain("SignCertificate");
    expect(allActions16.station).toContain("MeterValues");
  });
});

describe("the binding check of a SOAP session", () => {
  it("is given the requester of the CALL on each of the four paths", async () => {
    const { targets, check } = recording();
    const { session, peer, writes, time } = open("csms", check);
    onCall(session, "Heartbeat", () => time0);
    // An inbound CALL, then the answer of its handler: both are the station's CALL.
    peer().message({
      kind: "call",
      messageId: "m1",
      action: "Heartbeat",
      payload: {},
    });
    await time.advance(0);
    // An outbound CALL, then its CALLRESULT: both are the CSMS's.
    const outcome = call(session, "Reset", { type: "Soft" });
    await time.advance(0);
    const sent = writes.find(({ head }) => head?.kind === "call")!.head!.messageId;
    peer().message({
      kind: "result",
      messageId: sent,
      payload: { status: "Accepted" },
    });
    expect(await outcome).toEqual({ ok: true, value: { status: "Accepted" } });
    expect(targets).toEqual([
      { action: "Heartbeat", kind: "request", requester: "station" },
      { action: "Heartbeat", kind: "response", requester: "station" },
      { action: "Reset", kind: "request", requester: "csms" },
      { action: "Reset", kind: "response", requester: "csms" },
    ]);
  });

  it("gets the payload the channel decoded, frozen, never the caller's object", async () => {
    const seen: unknown[] = [];
    const { session, time } = open("station", (_, payload) => void seen.push(payload));
    const given = { ...boot };
    const outcome = call(session, "BootNotification", given);
    await time.advance(0);
    void outcome;
    expect(seen[0]).toEqual(given);
    expect(seen[0]).not.toBe(given);
    expect(Object.isFrozen(seen[0])).toBe(true);
  });

  it("refuses an inbound CALL with the code of its category, before any handler", async () => {
    const { check } = recording(() => refusal);
    const { session, peer, writes, time } = open("csms", check);
    let ran = false;
    onCall(session, "MeterValues", () => ((ran = true), {}));
    peer().message({
      kind: "call",
      messageId: "m1",
      action: "MeterValues",
      payload: { connectorId: 1 },
    });
    await time.advance(0);
    expect(ran).toBe(false);
    expect(errorOf(writes[0]!.raw)).toMatchObject({
      kind: "error",
      code: "OccurenceConstraintViolation",
    });
  });

  it("settles a CALL whose CALLRESULT it refuses as invalid-response, with the failure", async () => {
    const { session, peer, writes, time } = open("station", ({ kind }) =>
      kind === "response"
        ? { instancePath: "/status", keyword: "enumeration", category: "value" }
        : undefined,
    );
    const outcome = call(session, "BootNotification", boot);
    await time.advance(0);
    peer().message({
      kind: "result",
      messageId: writes[0]!.head!.messageId,
      payload: accepted,
    });
    expect(await outcome).toMatchObject({
      ok: false,
      error: {
        kind: "invalid-response",
        failure: {
          version: "1.6",
          action: "BootNotification",
          kind: "response",
          code: "PropertyConstraintViolation",
          diagnostics: [
            {
              instancePath: "/status",
              keyword: "enumeration",
              category: "value",
              code: "PropertyConstraintViolation",
            },
          ],
        },
      },
    });
  });

  it("refuses an outbound CALL as invalid-payload, and writes nothing", async () => {
    const { session, writes, time } = open("station", ({ kind }) =>
      kind === "request"
        ? { instancePath: "/meterStart", keyword: "type", category: "type" }
        : undefined,
    );
    const start = {
      connectorId: 1,
      idTag: "T",
      timestamp: "2026-12-19T00:00:00Z",
      meterStart: 2 ** 31,
    };
    const outcome = await call(session, "StartTransaction", start);
    await time.advance(0);
    expect(outcome).toMatchObject({
      ok: false,
      error: {
        kind: "invalid-payload",
        failure: { code: "TypeConstraintViolation" },
      },
    });
    expect(writes).toEqual([]);
  });

  it("answers InternalError for a handler's answer it refuses", async () => {
    const { session, peer, writes, time } = open("csms", ({ kind }) =>
      kind === "response"
        ? { instancePath: "/currentTime", keyword: "type", category: "type" }
        : undefined,
    );
    onCall(session, "Heartbeat", () => time0);
    peer().message({
      kind: "call",
      messageId: "m1",
      action: "Heartbeat",
      payload: {},
    });
    await time.advance(0);
    expect(errorOf(writes[0]!.raw)).toMatchObject({
      kind: "error",
      code: "InternalError",
    });
  });

  it("names an unknown action NotImplemented, as the validator does", async () => {
    const { session, peer, writes, time } = open("csms", () => ({
      instancePath: "",
      keyword: "action",
      category: "unknown-action",
    }));
    onCall(session, "Heartbeat", () => time0);
    peer().message({
      kind: "call",
      messageId: "m1",
      action: "Heartbeat",
      payload: {},
    });
    await time.advance(0);
    expect(errorOf(writes[0]!.raw)).toMatchObject({ code: "NotImplemented" });
  });

  describe("never falls back to the JSON schemas", () => {
    it("accepts what it accepts, which the JSON schemas refuse", async () => {
      const { session, peer, writes, time } = open("csms", () => undefined);
      let received: unknown;
      onCall(session, "MeterValues", (request) => ((received = request), {}));
      // The JSON schema requires meterValue; OCPP-S does not.
      peer().message({
        kind: "call",
        messageId: "m1",
        action: "MeterValues",
        payload: { connectorId: 1 },
      });
      await time.advance(0);
      expect(received).toEqual({ connectorId: 1 });
      expect(JSON.parse(writes[0]!.raw)).toMatchObject({
        kind: "result",
        payload: {},
      });
    });

    it("refuses what it refuses, which the JSON schemas accept", async () => {
      const { session, peer, writes, time } = open("csms", () => refusal);
      onCall(session, "Heartbeat", () => time0);
      peer().message({
        kind: "call",
        messageId: "m1",
        action: "Heartbeat",
        payload: {},
      });
      await time.advance(0);
      expect(errorOf(writes[0]!.raw)).toMatchObject({
        code: "OccurenceConstraintViolation",
      });
    });
  });

  describe("that throws or returns a malformed diagnostic", () => {
    const failures: readonly (readonly [string, BindingCheck])[] = [
      [
        "throws",
        () => {
          throw new Error("broken");
        },
      ],
      ["returns a string", (() => "refused") as never],
      ["returns null", (() => null) as never],
      ["returns no category", (() => ({ instancePath: "", keyword: "type" })) as never],
      [
        "returns the limit category",
        (() => ({
          instancePath: "",
          keyword: "x",
          category: "limit",
        })) as never,
      ],
      [
        "returns an empty keyword",
        (() => ({ instancePath: "", keyword: "", category: "type" })) as never,
      ],
      [
        "returns a path that is no pointer",
        (() => ({
          instancePath: "a",
          keyword: "type",
          category: "type",
        })) as never,
      ],
    ];

    it.each(failures)(
      "answers an inbound CALL InternalError, telling it, when it %s",
      async (_, broken) => {
        const { session, peer, writes, time, told } = open("csms", broken);
        let ran = false;
        onCall(session, "Heartbeat", () => ((ran = true), time0));
        peer().message({
          kind: "call",
          messageId: "m1",
          action: "Heartbeat",
          payload: {},
        });
        await time.advance(0);
        expect(ran).toBe(false);
        expect(errorOf(writes[0]!.raw)).toMatchObject({
          code: "InternalError",
        });
        expect(told.map(({ type }) => type)).toEqual(["receive-error"]);
      },
    );

    it.each(failures)(
      "settles a CALL as invalid-response when it %s on the CALLRESULT",
      async (_, broken) => {
        const { session, peer, writes, time } = open("station", (target, payload) =>
          target.kind === "response" ? broken(target, payload) : undefined,
        );
        const outcome = call(session, "BootNotification", boot);
        await time.advance(0);
        peer().message({
          kind: "result",
          messageId: writes[0]!.head!.messageId,
          payload: accepted,
        });
        expect(await outcome).toEqual({
          ok: false,
          error: {
            kind: "invalid-response",
            message: "CALLRESULT payload could not be checked",
          },
        });
      },
    );

    it.each(failures)(
      "answers InternalError when it %s on a handler's answer",
      async (_, broken) => {
        const { session, peer, writes, time } = open("csms", (target, payload) =>
          target.kind === "response" ? broken(target, payload) : undefined,
        );
        onCall(session, "Heartbeat", () => time0);
        peer().message({
          kind: "call",
          messageId: "m1",
          action: "Heartbeat",
          payload: {},
        });
        await time.advance(0);
        expect(errorOf(writes[0]!.raw)).toMatchObject({
          code: "InternalError",
        });
      },
    );

    it.each(failures)("throws to the caller of an outbound CALL when it %s", (_, broken) => {
      const { session } = open("station", broken);
      expect(() => call(session, "BootNotification", boot)).toThrow();
    });
  });

  describe("and the channel's refusal of a payload", () => {
    it("settles an outbound CALL as invalid-payload, never transport", async () => {
      const { session, writes } = open(
        "station",
        () => undefined,
        () =>
          new PayloadRefusedError({
            instancePath: "/chargingSchedule/minChargingRate",
            keyword: "fractionDigits",
            category: "value",
          }),
      );
      expect(await call(session, "BootNotification", boot)).toEqual({
        ok: false,
        error: {
          kind: "invalid-payload",
          failure: {
            version: "1.6",
            action: "BootNotification",
            kind: "request",
            code: "PropertyConstraintViolation",
            diagnostics: [
              {
                instancePath: "/chargingSchedule/minChargingRate",
                keyword: "fractionDigits",
                category: "value",
                code: "PropertyConstraintViolation",
              },
            ],
          },
        },
      });
      expect(writes).toEqual([]);
    });

    it("keeps transport for any other error, and for a category it does not know", async () => {
      const cause = new Error("no callback");
      const bogus = new PayloadRefusedError({
        instancePath: "",
        keyword: "x",
        category: "limit" as never,
      });
      for (const error of [cause, bogus, { reason: "invalid-payload" }]) {
        const { session } = open(
          "station",
          () => undefined,
          () => error,
        );
        expect(await call(session, "BootNotification", boot)).toEqual({
          ok: false,
          error: { kind: "transport", cause: error },
        });
      }
    });

    it("carries the fields of its diagnostic only, frozen", () => {
      const given = {
        instancePath: "/a",
        keyword: "type",
        category: "type",
        value: "secret",
      } as const;
      const error = new PayloadRefusedError(given);
      expect(error.diagnostic).toStrictEqual({
        instancePath: "/a",
        keyword: "type",
        category: "type",
      });
      expect(Object.isFrozen(error.diagnostic)).toBe(true);
      expect(error.message).not.toContain("secret");
      expect(error.name).toBe("PayloadRefusedError");
    });
  });

  it("applies the DataTransfer registry after the check, as on OCPP-J", async () => {
    const data = {
      $schema: "http://json-schema.org/draft-06/schema#",
      type: "string",
      enum: ["ok"],
    };
    const offer = bindingOffer16(() => undefined, {
      extensions: {
        dataTransfer: [defineDataTransfer({ vendorId: "V", request: data })],
      },
    });
    const time = createVirtualTime();
    const endpoint = createSoapEndpoint("csms", {
      offers: [offer],
      clock: time.clock,
      scheduler: time.scheduler,
      ids: countingIds(),
    });
    const fake = fakeChannel();
    const { session } = openLogicalSession(endpoint, "csms", {
      identity: "CP1",
      channel: fake.channel,
      initiator: () => "peer",
      reason: () => "closed",
    });
    onCall(session, "DataTransfer", () => ({ status: "Accepted" }));
    fake.peer().message({
      kind: "call",
      messageId: "m1",
      action: "DataTransfer",
      payload: { vendorId: "V", data: "no" },
    });
    fake.peer().message({
      kind: "call",
      messageId: "m2",
      action: "DataTransfer",
      payload: { vendorId: "V", data: "ok" },
    });
    await time.advance(0);
    const answers = fake.writes.map(
      ({ raw }) => JSON.parse(raw) as { kind: string; code?: string },
    );
    expect(answers).toEqual([
      expect.objectContaining({
        kind: "error",
        code: "PropertyConstraintViolation",
      }),
      expect.objectContaining({
        kind: "result",
        payload: { status: "Accepted" },
      }),
    ]);
  });
});

describe("the structural port of the validator", () => {
  it("needs the role that sent the CALL", () => {
    const validator = createValidator({
      version: "1.6",
      schemas: { version: "1.6", request: {}, response: {}, send: {} },
      [STRUCTURAL_CHECK]: () => undefined,
    } as never);
    const validate = validator.validate as unknown as (...given: unknown[]) => unknown;
    const message = "A binding check needs the role that sent the CALL";
    expect(() => validate("Heartbeat", "request", {}, undefined, "lab")).toThrow(
      new TypeError(message),
    );
    expect(() => validate("Heartbeat", "request", {}, undefined)).toThrow(new TypeError(message));
    expect(validate("Heartbeat", "request", {}, undefined, "station")).toMatchObject({ ok: true });
  });
});
