// OCPP 1.2 and 1.5 sessions, on the JSON binding this project derives from the
// WSDLs (ADR 0008), not an OCA one: offered, negotiated and exchanged over the
// memory link with the 1.6 frame rules. No claim of interoperability (#90).
import { describe, expect, it } from "vite-plus/test";

import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  onCall,
  onEvent,
  send,
} from "../src/index.js";
import type * as v12 from "../src/model/v12.js";
import type * as v15 from "../src/model/v15.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import { schemas as schemas12 } from "../src/validation/v12.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import { lengthCases } from "./divergence-cases.js";
import { offer12, offer15, offer16, openPeer, untyped, unwrap } from "./session-peer.js";

const at = "2026-01-01T00:00:00Z";
const boot: v12.BootNotificationRequest = { chargePointVendor: "Example", chargePointModel: "A" };
const accepted: v12.BootNotificationResponse = {
  status: "Accepted",
  currentTime: at,
  heartbeatInterval: 60,
};

/** A profile of 1.6, which applies to no 1.2 or 1.5 session. */
const nullInterval = {
  id: "p",
  appliesTo: { versions: ["1.6"] },
  rules: [
    {
      id: "null",
      action: "BootNotification",
      direction: "incoming-response",
      behavior: "remove-null-optional-property",
      path: "/interval",
      reason: "test",
    },
  ],
};

const connect12 = () =>
  unwrap(connectMemory(createStation({ offers: [offer12] }), createCsms({ offers: [offer12] })));
const connect15 = () =>
  unwrap(connectMemory(createStation({ offers: [offer15] }), createCsms({ offers: [offer15] })));

describe("an OCPP 1.2 or 1.5 offer", () => {
  it.each([
    ["1.2", schemas12],
    ["1.5", schemas15],
  ] as const)("is defined for OCPP %s over JSON", (version, schemas) => {
    expect(untyped(defineOffer, { version, binding: "json", schemas })).toStrictEqual({
      version,
      binding: "json",
    });
  });

  it.each([
    ["a version no session knows", { version: "1.4", binding: "json", schemas: schemas12 }],
    ["OCPP 1.2 over SOAP", { version: "1.2", binding: "soap", schemas: schemas12 }],
    ["OCPP 1.5 over SOAP", { version: "1.5", binding: "soap", schemas: schemas15 }],
    ["OCPP 1.2 with the schemas of 1.5", { version: "1.2", binding: "json", schemas: schemas15 }],
  ])("refuses %s", (_, options) => {
    expect(() => untyped(defineOffer, options)).toThrow(TypeError);
  });

  it("names the versions of an offer when it refuses one", () => {
    expect(() =>
      untyped(defineOffer, { version: "1.4", binding: "json", schemas: schemas12 }),
    ).toThrow(new TypeError("An offer is for OCPP 1.2, 1.5, 1.6, 2.0.1 or 2.1"));
  });

  it("refuses a compatibility profile, which no profile of 1.2 or 1.5 can be", () => {
    const profile = nullInterval;
    expect(() =>
      untyped(defineOffer, {
        version: "1.5",
        binding: "json",
        schemas: schemas15,
        compatibility: { profiles: [profile] },
      }),
    ).toThrow(new TypeError('Compatibility profile "p" does not apply to OCPP 1.5'));
  });

  it("refuses a compatibility profile given to the connection, as to the offer", () => {
    const station = createStation({ offers: [offer12] });
    const csms = createCsms({ offers: [offer12] });
    const compatibility = { csms: { profiles: [nullInterval] } };
    expect(() => untyped(connectMemory, station, csms, { compatibility })).toThrow(
      new TypeError('Compatibility profile "p" does not apply to OCPP 1.2'),
    );
  });
});

describe("OCPP 1.2 and 1.5 sessions over the memory link", () => {
  it("exchange a 1.2 BootNotification, typed by the 1.2 model", async () => {
    const sessions = connect12();
    expect(sessions.station).toMatchObject({ version: "1.2", binding: "json", role: "station" });
    expect(sessions.csms).toMatchObject({ version: "1.2", binding: "json", role: "csms" });
    const received: v12.BootNotificationRequest[] = [];
    onCall(sessions.csms, "BootNotification", (request) => {
      received.push(request);
      return accepted;
    });
    await expect(call(sessions.station, "BootNotification", boot)).resolves.toStrictEqual({
      ok: true,
      value: accepted,
    });
    expect(received).toStrictEqual([boot]);
  });

  it("exchange a 1.5 DataTransfer from the CSMS, typed by the 1.5 model", async () => {
    const sessions = connect15();
    expect(sessions.station).toMatchObject({ version: "1.5", binding: "json" });
    const request: v15.DataTransferRequest = { vendorId: "Example", data: "ping" };
    const response: v15.DataTransferResponse = { status: "Accepted", data: "pong" };
    onCall(sessions.station, "DataTransfer", () => response);
    await expect(call(sessions.csms, "DataTransfer", request)).resolves.toStrictEqual({
      ok: true,
      value: response,
    });
  });

  it("negotiate the first common version, 1.6 before 1.5 in the order of the station", () => {
    const sessions = unwrap(
      connectMemory(
        createStation({ offers: [offer16, offer15] }),
        createCsms({ offers: [offer15, offer16] }),
      ),
    );
    expect(sessions.station.version).toBe("1.6");
  });

  it("fail without a common offer, a 1.2 station with a 1.5 CSMS", () => {
    const station = createStation({ offers: [offer12] });
    expect(connectMemory(station, createCsms({ offers: [offer15] }))).toStrictEqual({
      ok: false,
      error: { kind: "no-common-offer", station: ["1.2"], csms: ["1.5"] },
    });
  });

  it.each([
    ["a missing property", { chargePointVendor: "Example" }, "OccurenceConstraintViolation"],
    ["an unknown property", { ...boot, extra: 1 }, "FormationViolation"],
  ])("refuse a 1.2 request with %s, with the 1.6 spelling", async (_, request, code) => {
    const sessions = connect12();
    await expect(
      untyped(call, sessions.station, "BootNotification", request),
    ).resolves.toMatchObject({
      ok: false,
      error: { kind: "invalid-payload", failure: { version: "1.2", kind: "request", code } },
    });
  });

  it.each([
    ["1.2", connect12],
    ["1.5", connect15],
  ] as const)("refuse a SEND on OCPP %s", async (_, connect) => {
    const sessions = connect();
    const stream = { id: 0, pending: 0, basetime: at, data: [{ t: 0, v: "1" }] };
    await expect(
      untyped(send, sessions.station, "NotifyPeriodicEventStream", stream),
    ).resolves.toStrictEqual({ ok: false, error: { kind: "unsupported-action" } });
  });

  it("never send the station a 1.6-shaped response of a 1.2 handler", async () => {
    const sessions = connect12();
    const reasons: string[] = [];
    onEvent(sessions.csms, "handler-error", ({ reason }) => reasons.push(reason));
    const { heartbeatInterval, ...rest } = accepted;
    onCall(
      sessions.csms,
      "BootNotification",
      () => ({ ...rest, interval: heartbeatInterval }) as never,
    );
    await expect(call(sessions.station, "BootNotification", boot)).resolves.toStrictEqual({
      ok: false,
      error: { kind: "remote", code: "InternalError", description: "", details: {} },
    });
    expect(reasons).toStrictEqual(["response"]);
  });

  it.each([
    ["1.2", "BootNotification", { chargePointVendor: "Example" }, "OccurenceConstraintViolation"],
    ["1.5", "DataTransfer", { vendorId: "Example", extra: 1 }, "FormationViolation"],
  ] as const)(
    "refuse an invalid incoming OCPP %s %s with the 1.6 spelling, before any handler",
    async (version, action, request, code) => {
      const written: unknown[] = [];
      const { session, listener } = openPeer(version, "csms", async (raw) => {
        written.push(JSON.parse(raw));
      });
      let handled = 0;
      untyped(onCall, session, action, () => {
        handled += 1;
        return {};
      });
      listener.message(JSON.stringify([2, "call-1", action, request]));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(written).toStrictEqual([[4, "call-1", code, "", {}]]);
      expect(handled).toBe(0);
    },
  );
});

describe("the specificationDivergences of an OCPP 1.2 or 1.5 offer", () => {
  const rule = (id: string) => {
    const found = lengthCases.find((entry) => entry.id === id);
    if (found === undefined) throw new Error(`No divergence case ${id}`);
    return found;
  };
  const cases = [
    ["1.2", schemas12, rule("1.2-boot-notification-request-charge-point-vendor")],
    ["1.5", schemas15, rule("1.5-data-transfer-request-vendor-id")],
  ] as const;
  const offerAt = (version: "1.2" | "1.5", level?: string) =>
    untyped(defineOffer, {
      version,
      binding: "json",
      schemas: version === "1.2" ? schemas12 : schemas15,
      ...(level !== undefined && { specificationDivergences: level }),
    }) as typeof offer12;

  it.each(cases)(
    "refuse at block on %s, with a diagnostic naming the rule",
    (version, _, entry) => {
      const { validator } = offerInternals(offerAt(version, "block"));
      expect(validator.validate(entry.action, entry.kind, entry.broken)).toMatchObject({
        ok: false,
        error: { diagnostics: [{ rule: entry.id, instancePath: entry.instancePath }] },
      });
    },
  );

  it.each(cases)("do not run the rules at ignore on %s", (version, _, entry) => {
    const { validator } = offerInternals(offerAt(version, "ignore"));
    expect(validator.validate(entry.action, entry.kind, entry.broken)).toStrictEqual({
      ok: true,
      value: undefined,
    });
  });

  it.each(cases)("warn by default on %s", (version, _, entry) => {
    for (const level of ["warn", undefined]) {
      const { validator } = offerInternals(offerAt(version, level));
      expect(validator.validate(entry.action, entry.kind, entry.broken)).toMatchObject({
        ok: true,
        warnings: [{ rule: entry.id }],
      });
    }
  });

  it("refuse a call that breaks a rule at block, before the peer gets it", async () => {
    const offer = offerAt("1.5", "block") as unknown as typeof offer15;
    const sessions = unwrap(
      connectMemory(createStation({ offers: [offer] }), createCsms({ offers: [offer] })),
    );
    const entry = rule("1.5-data-transfer-request-vendor-id");
    let handled = 0;
    onCall(sessions.csms, "DataTransfer", () => {
      handled += 1;
      return { status: "Accepted" };
    });
    const result = await untyped(call, sessions.station, "DataTransfer", entry.broken);
    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: "invalid-payload",
        failure: { code: entry.code, diagnostics: [{ rule: entry.id }] },
      },
    });
    expect(handled).toBe(0);
  });

  it("answer an incoming call that breaks a rule at block with a CALLERROR", async () => {
    const entry = rule("1.5-data-transfer-request-vendor-id");
    const written: unknown[] = [];
    const { session, listener } = openPeer(
      "1.5",
      "csms",
      async (raw) => {
        written.push(JSON.parse(raw));
      },
      { offer: offerInternals(offerAt("1.5", "block")) as never },
    );
    let handled = 0;
    untyped(onCall, session, "DataTransfer", () => {
      handled += 1;
      return { status: "Accepted" };
    });
    listener.message(JSON.stringify([2, "call-1", "DataTransfer", entry.broken]));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(written).toStrictEqual([[4, "call-1", entry.code, "", {}]]);
    expect(handled).toBe(0);
  });

  it("settle a call whose CALLRESULT breaks a rule at block as invalid-response", async () => {
    const entry = rule("1.5-get-diagnostics-response-file-name");
    const written: unknown[] = [];
    const { session, listener } = openPeer(
      "1.5",
      "csms",
      async (raw) => {
        written.push(JSON.parse(raw));
      },
      { offer: offerInternals(offerAt("1.5", "block")) as never },
    );
    const pending = untyped(call, session, "GetDiagnostics", { location: "ftp://example.com/" });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const [[, messageId]] = written as [[number, string]];
    listener.message(JSON.stringify([3, messageId, entry.broken]));
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { kind: "invalid-response" },
    });
  });

  it("replace a handler response that breaks a rule at block with InternalError", async () => {
    const offer = offerAt("1.5", "block") as unknown as typeof offer15;
    const sessions = unwrap(
      connectMemory(createStation({ offers: [offer] }), createCsms({ offers: [offer] })),
    );
    const entry = rule("1.5-get-diagnostics-response-file-name");
    onCall(sessions.station, "GetDiagnostics", () => entry.broken as never);
    await expect(
      untyped(call, sessions.csms, "GetDiagnostics", { location: "ftp://example.com/" }),
    ).resolves.toStrictEqual({
      ok: false,
      error: { kind: "remote", code: "InternalError", description: "", details: {} },
    });
  });

  it("deliver a call that breaks a rule by default, the warning dropped", async () => {
    const sessions = connect15();
    const entry = rule("1.5-data-transfer-request-vendor-id");
    const received: unknown[] = [];
    onCall(sessions.csms, "DataTransfer", (request) => {
      received.push(request);
      return { status: "Accepted" };
    });
    await expect(
      untyped(call, sessions.station, "DataTransfer", entry.broken),
    ).resolves.toStrictEqual({ ok: true, value: { status: "Accepted" } });
    expect(received).toStrictEqual([entry.broken]);
  });

  it("hand a 1.2 station the connectorId of a RemoteStartTransaction by default, as sent (#90, D2)", async () => {
    // SteVe sends it, as the 1.2 WSDL has it; 1.2 §6.22 does not.
    const sessions = connect12();
    const received: unknown[] = [];
    untyped(onCall, sessions.station, "RemoteStartTransaction", (request: unknown) => {
      received.push(request);
      return { status: "Accepted" };
    });
    const request = { connectorId: 2, idTag: "TAG-2" };
    await expect(
      untyped(call, sessions.csms, "RemoteStartTransaction", request),
    ).resolves.toStrictEqual({ ok: true, value: { status: "Accepted" } });
    expect(received).toStrictEqual([request]);
  });

  it.each([
    ["1.6", schemas16],
    ["2.0.1", schemas201],
    ["2.1", schemas21],
  ] as const)("is refused on OCPP %s, which has no divergences", (version, schemas) => {
    for (const level of ["ignore", "warn", "block"]) {
      expect(() =>
        untyped(defineOffer, {
          version,
          binding: "json",
          schemas,
          specificationDivergences: level,
        }),
      ).toThrow(new TypeError(`OCPP ${version} has no specification divergences`));
    }
  });

  it("refuses a level that is not one", () => {
    expect(() => offerAt("1.5", "strict")).toThrow(
      new TypeError('specificationDivergences must be "ignore", "warn" or "block"'),
    );
  });
});
