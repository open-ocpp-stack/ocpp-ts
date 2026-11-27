// What the compatibility rules of an offer must leave alone: signed data, the
// limits of the schemas and of the engine, and what a station says of itself.
import { describe, expect, it } from "vite-plus/test";

import { applyRules, compileRules } from "../src/compatibility/apply.js";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { CompatibilityMode } from "../src/compatibility/index.js";
import { createCsms, createStation, call, defineOffer, onCall } from "../src/index.js";
import type { Result } from "../src/index.js";
import { connectMemory } from "../src/transports/memory.js";
import { withNamedProperties, withPropertyLookup } from "../src/validation/extensions.js";
import { createValidator } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { acceptLong, internalsOf, profile, rulesOf } from "./compatibility-offer.js";
import { open } from "./compatibility-peer.js";
import type { Json } from "./compatibility-peer.js";
import { untyped, unwrap } from "./session-peer.js";

const modes = ["strict", "audit", "apply"] as const;
const modern = ["2.0.1", "2.1"] as const;
const at = "2026-01-01T00:00:00Z";
const { rename, removeNull } = rulesOf("incoming-request", "MeterValues");

describe("signed meter values", () => {
  // Before the inventory of signed data, these rules were taken, and the
  // signed values carried over as received.
  it.each(
    modern.flatMap((version) =>
      ["MeterValues", "TransactionEvent"].flatMap((action) => [
        { version, action, rule: rename("/MeterValue", "meterValue", action, "list") },
        {
          version,
          action,
          rule: rename("/meterValue/*/SampledValue", "sampledValue", action, "items"),
        },
        {
          version,
          action,
          rule: removeNull("/meterValue/*/sampledValue/*/signedMeterValue", action),
        },
      ]),
    ),
  )("of $action in $version keep the rule $rule.path off them", ({ version, rule }) => {
    expect(() => profile(version, [rule])).toThrow(
      `Compatibility rule "${rule.id}" must not change signed data or what holds it`,
    );
  });

  it("of MeterValues in 1.6 keep a rule off their format", () => {
    const rule = rename("/meterValue/*/sampledValue/*/Format", "format");
    expect(() => profile("1.6", [rule])).toThrow("must not change signed data");
  });

  // A rename of their list was taken, and carried them over as received.
  it.each([
    ["/MeterValue", "meterValue"],
    ["/meterValue/*/SampledValue", "sampledValue"],
  ] as const)("of MeterValues in 1.6 keep a rename from %s off them", (path, to) => {
    expect(() => profile("1.6", [rename(path, to)])).toThrow("must not change signed data");
  });
});

describe("a rule runs only where strict validation finds the payload wrong", () => {
  const { removeNull: removeNullData } = rulesOf("incoming-request", "DataTransfer");
  const rules = [removeNullData("/data", undefined, "data"), removeNullData("/messageId")];

  it.each(modes.slice(1))("keeps a valid null beside a wrong one, in %s", async (mode) => {
    const peer = open(internalsOf("2.0.1", { mode, profiles: [profile("2.0.1", rules)] }));
    const handled = peer.handle("DataTransfer", { status: "Accepted" });
    await peer.receive("DataTransfer", { vendorId: "Acme", data: null, messageId: null });
    expect(handled).toEqual(mode === "apply" ? [{ vendorId: "Acme", data: null }] : []);
    expect(peer.events[0]?.rules).toEqual([
      { profile: "test-profile", rule: "data", status: "skipped", reason: "no-match" },
      {
        profile: "test-profile",
        rule: "null",
        status: mode === "apply" ? "applied" : "would-apply",
        matches: 1,
      },
    ]);
    expect(peer.captured[0]?.normalized).toEqual({ vendorId: "Acme", data: null });
  });

  it("renames only the property too many, and its event names none", async () => {
    const { rename: renameData } = rulesOf("incoming-request", "DataTransfer");
    const renames = [
      renameData("/Data", "data", "DataTransfer", "data"),
      renameData("/messageId", "messageID"),
    ];
    const peer = open(
      internalsOf("2.0.1", { mode: "apply", profiles: [profile("2.0.1", renames)] }),
    );
    const handled = peer.handle("DataTransfer", { status: "Accepted" });
    await peer.receive("DataTransfer", { vendorId: "Acme", Data: "x", messageId: "m" });
    expect(handled).toEqual([{ vendorId: "Acme", messageId: "m", data: "x" }]);
    const [event] = peer.events;
    expect(event?.rules.map(({ rule, status }) => [rule, status])).toEqual([
      ["data", "applied"],
      ["rename", "skipped"],
    ]);
    const diagnostics = event?.failure?.diagnostics ?? [];
    // Neither the property that #179 names nor the path: both come from the peer's keys.
    expect(diagnostics.map((found) => Reflect.ownKeys(found))).toEqual([
      ["keyword", "category", "code"],
    ]);
    expect(JSON.stringify(event?.failure)).not.toContain('"Data"');
  });

  it("keeps a valid null when another property is wrong", async () => {
    const peer = open(internalsOf("2.0.1", { mode: "apply", profiles: [profile("2.0.1", rules)] }));
    const handled = peer.handle("DataTransfer", { status: "Accepted" });
    await peer.receive("DataTransfer", { vendorId: "Acme", data: null, messageId: 7 });
    expect(handled).toEqual([]);
    expect(peer.events[0]?.verdict).toBe("refused");
    expect(peer.events[0]?.rules.map(({ status }) => status)).toEqual(["skipped", "skipped"]);
    expect(peer.captured[0]?.normalized).toBeUndefined();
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
  // A list that holds no signed data: one rename moves all of it.
  const report = (key: string, count = 1) => ({
    requestId: 1,
    generatedAt: at,
    seqNo: 0,
    [key]: Array.from({ length: count }, () => ({
      component: { name: "c" },
      variable: { name: "v" },
      variableAttribute: [{ value: 1 }],
    })),
  });
  const given = profile("2.0.1", [rename("/ReportData", "reportData", "NotifyReport")]);
  const [options, lookup] = withPropertyLookup({ version: "2.0.1", schemas: schemas201 } as const);
  const strict = createValidator(options);
  const normalize = (payload: object) => {
    const result = strict.validate("NotifyReport", "request", payload);
    const rules = compileRules(given, "2.0.1")("NotifyReport", "incoming-request");
    const diagnostics = result.ok ? [] : withNamedProperties(lookup, result.error.diagnostics);
    return applyRules(rules, payload, "apply", diagnostics).normalized;
  };

  it.each([
    [
      { maxDepth: 2 },
      1,
      ["component", "variable", "variableAttribute"].map((name) => [
        `/reportData/0/${name}`,
        "maxDepth",
      ]),
    ],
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
    const validator = createValidator({ version: "2.0.1", schemas: schemas201, limits });
    const normalized = normalize(report("ReportData", count));
    expect(normalized).toEqual(report("reportData", count));
    const result = validator.validate("NotifyReport", "request", normalized);
    const issues = result.ok ? [] : result.error.diagnostics;
    expect(issues.map(({ instancePath, keyword }) => [instancePath, keyword])).toEqual(expected);
  });

  it("in a session, whose event tells of the issues of strict only", async () => {
    const play = async (mode: CompatibilityMode) => {
      const peer = open(internalsOf("2.0.1", { mode, profiles: [given] }));
      const handled = peer.handle("NotifyReport", {});
      await peer.receive("NotifyReport", report("ReportData", 5_000));
      expect(handled).toEqual([]);
      return peer;
    };
    const strict = await play("strict");
    const apply = await play("apply");
    expect(apply.written).toEqual(strict.written);
    expect(apply.events[0]?.verdict).toBe("refused");
    const issues = apply.events[0]?.failure?.diagnostics ?? [];
    expect(issues.map(({ keyword }) => keyword)).toEqual(["additionalProperties"]);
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

describe("the rules of a message change 256 objects at most", () => {
  const { rename: renameReport } = rulesOf("incoming-request", "NotifyReport");
  const attribute = "/reportData/*/variableAttribute";
  // Strict validation reports 100 issues at most, and a rule changes only an object
  // that one of them reaches: three rules reach the three levels above one issue.
  const vendor = renameReport(
    `${attribute}/*/customData/vendorId`,
    "VendorId",
    undefined,
    "vendor",
  );
  const custom = renameReport(`${attribute}/*/customData`, "CustomData", undefined, "custom");
  const list = renameReport(attribute, "VariableAttribute", undefined, "list");
  /** 85 items wrong in their custom data, which the three rules reach, and `more` that only `list` reaches. */
  const report = (more: number) => ({
    requestId: 1,
    generatedAt: at,
    seqNo: 0,
    reportData: Array.from({ length: 85 + more }, (_, index) => ({
      component: { name: "c" },
      variable: { name: "v" },
      variableAttribute: [index < 85 ? { value: "x", customData: { vendorId: 7 } } : { value: 7 }],
    })),
  });
  const play = async (mode: CompatibilityMode, profiles: readonly object[], payload: object) => {
    const peer = open(internalsOf("2.0.1", { mode, profiles: profiles as never }));
    const handled = peer.handle("NotifyReport", {});
    await peer.receive("NotifyReport", payload);
    return { peer, handled };
  };
  const given = {
    "one profile": [profile("2.0.1", [vendor, custom, list])],
    "two profiles": [profile("2.0.1", [vendor, custom], "first"), profile("2.0.1", [list], "last")],
  };

  it.each(Object.entries(given))("applies 256 changes, with %s", async (_label, profiles) => {
    const { peer } = await play("apply", profiles, report(1));
    expect(peer.events).toHaveLength(1);
    expect(peer.events[0]?.rules.map(({ rule, status, ...rest }) => [rule, status, rest])).toEqual([
      ["vendor", "applied", { profile: expect.any(String), matches: 85 }],
      ["custom", "applied", { profile: expect.any(String), matches: 85 }],
      ["list", "applied", { profile: expect.any(String), matches: 86 }],
    ]);
    expect(peer.captured[0]).toHaveProperty("normalized");
  });

  it.each(Object.entries(given))(
    "handles 257 as strict does, with %s",
    async (_label, profiles) => {
      const payload = report(2);
      const strict = await play("strict", profiles, payload);
      for (const mode of ["apply", "audit"] as const) {
        const { peer, handled } = await play(mode, profiles, payload);
        expect(handled).toEqual([]);
        expect(peer.written).toEqual(strict.peer.written);
        expect(peer.events).toEqual([
          expect.objectContaining({ mode, verdict: "too-many-matches", rules: [] }),
        ]);
        expect(peer.events[0]?.failure?.action).toBe("NotifyReport");
        expect(peer.captured).toEqual([
          {
            type: "compatibility",
            event: peer.events[0],
            original: payload,
            failure: expect.anything(),
          },
        ]);
      }
    },
  );
});
