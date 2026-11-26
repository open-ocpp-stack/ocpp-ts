// What the compatibility rules of an offer must leave alone: signed data, the
// limits of the schemas and of the engine, and what a station says of itself.
import { describe, expect, it } from "vite-plus/test";

import { applyRules, compileRules } from "../src/compatibility/apply.js";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { CompatibilityMode } from "../src/compatibility/index.js";
import { createCsms, createStation, call, defineOffer, onCall } from "../src/index.js";
import type { Result } from "../src/index.js";
import { connectMemory } from "../src/transports/memory.js";
import { createValidator } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { acceptLong, internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import { open } from "./compatibility-peer.js";
import type { Json } from "./compatibility-peer.js";
import { untyped, unwrap } from "./session-peer.js";

const modes = ["strict", "audit", "apply"] as const;
const modern = ["2.0.1", "2.1"] as const;
const at = "2026-01-01T00:00:00Z";
const { rename, removeNull } = rulesOf("incoming-request", "MeterValues");

describe("a rename above a signed meter value carries it over as received", () => {
  // Spacing, escapes and trailing zeros are in the text, so a copy that
  // normalized one would show.
  const signedMeterValue = {
    signedMeterData: "T0NNRnx7IkZWIjoiMS4wIn0= \u0000é🔌",
    signingMethod: "",
    encodingMethod: " OCMF ",
    publicKey: "MFYwEAYHKoZIzj0CAQ==\r\n",
    customData: { vendorId: "v", SignedMeterValue: null, n: [1e-7, null, {}] },
  };
  const sampled = { signedMeterValue, value: 1.5 };

  it.each(
    modern.flatMap((version) => [
      {
        version,
        action: "MeterValues",
        received: { evseId: 1, MeterValue: [{ timestamp: at, SampledValue: [sampled, sampled] }] },
        normalized: {
          evseId: 1,
          meterValue: [{ timestamp: at, sampledValue: [sampled, sampled] }],
        },
      },
      {
        version,
        action: "TransactionEvent",
        received: {
          eventType: "Ended",
          timestamp: at,
          triggerReason: "StopAuthorized",
          seqNo: 1,
          transactionInfo: { transactionId: "t-1" },
          MeterValue: [{ timestamp: at, SampledValue: [sampled] }],
        },
        normalized: {
          eventType: "Ended",
          timestamp: at,
          triggerReason: "StopAuthorized",
          seqNo: 1,
          transactionInfo: { transactionId: "t-1" },
          meterValue: [{ timestamp: at, sampledValue: [sampled] }],
        },
      },
    ]),
  )("in $action of $version", async ({ version, action, received, normalized }) => {
    const rules = [
      rename("/MeterValue", "meterValue", action, "list"),
      rename("/meterValue/*/SampledValue", "sampledValue", action, "items"),
    ];
    const peer = open(internalsOf(version, { mode: "apply", profiles: [profile(version, rules)] }));
    const handled = peer.handle(action, {});
    await peer.receive(action, received);
    expect(handled).toEqual([normalized]);
    const items = (payload: unknown) =>
      (payload as typeof normalized).meterValue.flatMap(({ sampledValue }) => sampledValue);
    const texts = [handled[0], peer.captured[0]?.normalized].flatMap((payload) =>
      items(payload).map((item) => JSON.stringify(item)),
    );
    expect(new Set(texts)).toEqual(new Set([JSON.stringify(sampled)]));
  });

  it.each([
    ["value", { Format: "SignedData" }, rename("/meterValue/*/sampledValue/*/Format", "format")],
    ["list", { format: "SignedData" }, rename("/meterValue/*/SampledValue", "sampledValue")],
  ])("in MeterValues of 1.6, whose %s is signed", async (where, format, rule) => {
    const value = "00AfaF 0x1E+07\u0000 01.50";
    const list = where === "list" ? "SampledValue" : "sampledValue";
    const peer = open(internalsOf("1.6", { mode: "apply", profiles: [profile("1.6", [rule])] }));
    const handled = peer.handle("MeterValues", {});
    await peer.receive("MeterValues", {
      connectorId: 1,
      meterValue: [{ timestamp: at, [list]: [{ value, ...format }] }],
    });
    expect(handled).toEqual([
      {
        connectorId: 1,
        meterValue: [{ timestamp: at, sampledValue: [{ value, format: "SignedData" }] }],
      },
    ]);
  });

  it.each(modern)("and a null one that a rule of %s removes signs nothing", async (version) => {
    const rule = removeNull("/meterValue/*/sampledValue/*/signedMeterValue");
    const peer = open(
      internalsOf(version, { mode: "apply", profiles: [profile(version, [rule])] }),
    );
    const handled = peer.handle("MeterValues", {});
    const payload = (...sampledValue: object[]) => ({
      evseId: 1,
      meterValue: [{ timestamp: at, sampledValue }],
    });
    await peer.receive("MeterValues", payload({ value: 1, signedMeterValue: null }, sampled));
    expect(handled).toEqual([payload({ value: 1 }, sampled)]);
  });
});

// OCPP 1.6 edition 2 §7.29: `value` is a CiString500Type, a maxLength of 500 in its schema.
describe("a GetConfiguration value of 1.6 that is too long", () => {
  const { rename: renameReply, removeNull: removeNullReply } = rulesOf(
    "incoming-response",
    "GetConfiguration",
  );
  const rules = [
    renameReply("/configurationKey/*/Value", "value"),
    renameReply("/configurationKey/*/Readonly", "readonly", undefined, "readonly"),
    removeNullReply("/unknownKey"),
  ];
  const limit = 500;
  const responseOf = (length: number, names = { value: "value", readonly: "readonly" }) => ({
    configurationKey: [
      {
        key: "SupportedFeatureProfiles",
        [names.readonly]: true,
        [names.value]: "x".repeat(length),
      },
    ],
  });

  /** A CSMS and what it makes of a response, as the station writes it. */
  async function answered(mode: CompatibilityMode, response: object) {
    const peer = open(internalsOf("1.6", { mode, profiles: [profile("1.6", rules)] }));
    const outcome = untyped(call, peer.session, "GetConfiguration", {}) as Promise<
      Result<Json, { kind: string; failure?: { diagnostics: unknown } }>
    >;
    await peer.receiveText(JSON.stringify([3, "1", response]));
    return { outcome: await outcome, events: peer.events, captured: peer.captured };
  }

  const tooLong = {
    ok: false,
    error: {
      kind: "invalid-response",
      failure: {
        code: "PropertyConstraintViolation",
        diagnostics: [
          expect.objectContaining({
            instancePath: "/configurationKey/0/value",
            keyword: "maxLength",
          }),
        ],
      },
    },
  };

  it.each(modes)("is accepted at the limit, in %s", async (mode) => {
    const { outcome, events } = await answered(mode, responseOf(limit));
    expect(outcome).toEqual({ ok: true, value: responseOf(limit) });
    expect(events).toEqual([]);
  });

  it.each(modes.flatMap((mode) => [limit + 1, 720, 2049].map((length) => [mode, length] as const)))(
    "is refused in %s: %i characters",
    async (mode, length) => {
      const { outcome, events } = await answered(mode, responseOf(length));
      expect(outcome).toMatchObject(tooLong);
      // The rules run, and find nothing to change.
      expect(events.map(({ verdict, rules: ran }) => [verdict, ran.map((r) => r.status)])).toEqual(
        mode === "strict" ? [] : [["refused", ["skipped", "skipped", "skipped"]]],
      );
    },
  );

  it.each([
    [limit, "accepted"],
    [limit + 1, "refused"],
    [720, "refused"],
    [2049, "refused"],
  ] as const)("is checked once renamed: %i characters are %s", async (length, verdict) => {
    const names = { value: "Value", readonly: "Readonly" };
    const { outcome, events, captured } = await answered("apply", responseOf(length, names));
    expect(outcome.ok).toBe(verdict === "accepted");
    expect(events.map((event) => event.verdict)).toEqual([verdict]);
    expect(captured[0]?.normalized).toEqual(responseOf(length));
  });

  it.each([720, 2049])("is not sent by a station either: %i characters", async (length) => {
    const offer = defineOffer({
      version: "1.6",
      binding: "json",
      schemas: schemas16,
      compatibility: { mode: "apply", profiles: [profile("1.6", rules)] },
    });
    const { station, csms } = unwrap(
      connectMemory(createStation({ offers: [offer] }), createCsms({ offers: [offer] })),
    );
    untyped(onCall, station, "GetConfiguration", () => responseOf(length));
    await expect(call(csms, "GetConfiguration", {})).resolves.toMatchObject({
      error: { kind: "remote", code: "InternalError" },
    });
  });

  it("has no behaviour for it: a rule names no limit", () => {
    for (const given of [
      { behavior: "accept-long-value" },
      { behavior: "truncate" },
      { maxLength: 2049 },
      { behavior: "accept-long-error-description", path: "/configurationKey/*/value" },
    ]) {
      const path = "/configurationKey/*/value" as const;
      expect(() => profile("1.6", [{ ...removeNullReply(path), ...given }])).toThrow(TypeError);
    }
  });
});

describe("what a station says of itself in BootNotification", () => {
  const id = "example-vendor";
  const nullMeter = {
    connectorId: 1,
    transactionId: null,
    meterValue: [{ timestamp: at, sampledValue: [{ value: "1" }] }],
  };
  const plain = { chargePointVendor: "Example", chargePointModel: "A" };
  const reports = [
    {
      chargePointVendor: id,
      chargePointModel: id,
      firmwareVersion: id,
      chargePointSerialNumber: id,
    },
    { chargePointVendor: "apply", chargePointModel: "*", firmwareVersion: "audit" },
    { chargePointVendor: "__proto__", chargePointModel: '{"mode":"apply"}' },
  ];

  it.each([undefined, ...modes.flatMap((mode) => [[mode, []] as const, [mode, [id]] as const])])(
    "enables no rule and changes no verdict, with %j",
    async (given) => {
      const play = async (report: object) => {
        const peer = open(
          internalsOf(
            "1.6",
            given && {
              mode: given[0],
              profiles: given[1].map((name) =>
                profile("1.6", [removeNull("/transactionId"), unused], name),
              ),
            },
          ),
        );
        peer.handle("BootNotification", { status: "Accepted", currentTime: at, interval: 60 });
        peer.handle("MeterValues", {});
        await peer.receive("BootNotification", report);
        // No rule is for a BootNotification: it is valid, and handled as it is.
        expect(peer.log).toEqual(["handler"]);
        await peer.receive("MeterValues", nullMeter);
        await peer.receive("MeterValues", { ...nullMeter, meterValue: null });
        await peer.receive("BootNotification", { ...report, iccid: null });
        return [peer.written, peer.log, peer.events.map(({ verdict, rules }) => [verdict, rules])];
      };
      const unused = removeNull("/note", "MeterValues", "note");
      const expected = await play(plain);
      const runs = given?.[0] === "apply" && given[1].length > 0;
      expect(expected[0]).toEqual([
        [3, "a-1", expect.objectContaining({ status: "Accepted" })],
        runs ? [3, "a-1", {}] : [4, "a-1", "TypeConstraintViolation", "", {}],
        [4, "a-1", "TypeConstraintViolation", "", {}],
        [4, "a-1", "TypeConstraintViolation", "", {}],
      ]);
      for (const report of reports) expect(await play(report)).toEqual(expected);
    },
  );
});

describe("the limits of the schema engine hold for a normalized payload", () => {
  const meterValues = (key: string, count = 1) => ({
    connectorId: 1,
    [key]: Array.from({ length: count }, () => ({ timestamp: at, sampledValue: [{ value: 1 }] })),
  });
  const given = profile("1.6", [rename("/MeterValue", "meterValue")]);
  const normalize = (payload: object) =>
    applyRules(compileRules(given, "1.6")("MeterValues", "incoming-request"), payload, "apply")
      .normalized;

  it.each([
    [{ maxDepth: 2 }, 1, [["/meterValue/0/sampledValue", "maxDepth"]]],
    [
      { maxIssues: 2 },
      5,
      [
        [expect.any(String), "type"],
        [expect.any(String), "type"],
        ["", "maxIssues"],
      ],
    ],
  ] as const)("%j", (limits, count, expected) => {
    const validator = createValidator({ version: "1.6", schemas: schemas16, limits });
    const normalized = normalize(meterValues("MeterValue", count));
    expect(normalized).toEqual(meterValues("meterValue", count));
    const result = validator.validate("MeterValues", "request", normalized);
    const issues = result.ok ? [] : result.error.diagnostics;
    expect(issues.map(({ instancePath, keyword }) => [instancePath, keyword])).toEqual(expected);
  });

  it("in a session, whose event tells of the issues of strict only", async () => {
    const play = async (mode: CompatibilityMode) => {
      const peer = open(internalsOf("1.6", { mode, profiles: [given] }));
      const handled = peer.handle("MeterValues", {});
      await peer.receive("MeterValues", meterValues("MeterValue", 5_000));
      expect(handled).toEqual([]);
      return peer;
    };
    const strict = await play("strict");
    const apply = await play("apply");
    expect(apply.written).toEqual(strict.written);
    expect(apply.events[0]?.verdict).toBe("refused");
    const issues = apply.events[0]?.failure?.diagnostics ?? [];
    expect(issues.map(({ keyword }) => keyword).sort()).toEqual([
      "additionalProperties",
      "required",
    ]);
  });

  it.each([
    [64, "accepted"],
    [65, undefined],
  ])("a value that a rule puts where any depth is declared: %i", async (depth, verdict) => {
    // The engine does not walk `data` of a 2.0.1 DataTransfer, whatever its depth.
    const { rename: renameData } = rulesOf("incoming-request", "DataTransfer");
    const rule = renameData("/Data", "data");
    const peer = open(
      internalsOf("2.0.1", { mode: "apply", profiles: [profile("2.0.1", [rule])] }),
    );
    const handled = peer.handle("DataTransfer", { status: "Accepted" });
    const value = `${'{"a":'.repeat(depth - 1)}{}${"}".repeat(depth - 1)}`;
    await peer.receiveText(`[2,"a-1","DataTransfer",{"vendorId":"v","Data":${value}}]`);
    expect(peer.events.map((event) => event.verdict)).toEqual(verdict ? [verdict] : []);
    expect(handled).toHaveLength(verdict ? 1 : 0);
  });
});

it("a profile has no option on the transport, its security or the limits", () => {
  const rule = removeNull("/transactionId");
  const valid = { id: "p", appliesTo: { versions: ["1.6"] }, rules: [rule] };
  expect(() => untyped(defineCompatibilityProfile, valid)).not.toThrow();
  for (const option of ["transport", "tls", "certificates", "auth", "limits", "signatures"]) {
    const extra = { [option]: "off" };
    for (const given of [
      { ...valid, ...extra },
      { ...valid, appliesTo: { ...valid.appliesTo, ...extra } },
      { ...valid, rules: [{ ...rule, ...extra }] },
      { ...valid, rules: [{ ...acceptLong("Reset"), ...extra }], appliesTo: { versions: ["2.1"] } },
    ]) {
      expect(() => untyped(defineCompatibilityProfile, given)).toThrow(
        `has an unknown property "${option}"`,
      );
    }
  }
});
