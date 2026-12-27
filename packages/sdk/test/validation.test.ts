import { describe, expect, it } from "vite-plus/test";

import { categoryCodes, keywordCategories } from "../src/validation/codes.js";
import {
  ValidationError,
  createValidator,
  defineAction,
  defineCustomData,
  defineDataTransfer,
} from "../src/validation/index.js";
import type {
  ValidationFailure,
  ValidatorOptions,
  VersionSchemas,
} from "../src/validation/index.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

const SECRET = "sentinel-secret-7f3a";
const DRAFT_06 = "http://json-schema.org/draft-06/schema#";

/** A 2.0.1 set whose Authorize request schema is replaced by `schema`. */
const probeSet = (schema: object): VersionSchemas<"2.0.1"> => ({
  ...v201,
  request: { ...v201.request, Authorize: { $schema: DRAFT_06, ...schema } },
});
const probe = (schema: object, limits?: ValidatorOptions<"2.0.1">["limits"]) =>
  createValidator({
    version: "2.0.1",
    schemas: probeSet(schema),
    ...(limits === undefined ? {} : { limits }),
  });
const failureOf = (result: { ok: boolean; error?: unknown }): ValidationFailure<"2.0.1"> => {
  if (result.ok) {
    throw Error("expected validation to fail");
  }
  return result.error as ValidationFailure<"2.0.1">;
};

describe("createValidator", () => {
  it("validates a payload against its version's schema", () => {
    const validator = createValidator({ version: "1.6", schemas: v16 });
    expect(validator.version).toBe("1.6");
    expect(validator.validate("Authorize", "request", { idTag: "ABC" })).toEqual({
      ok: true,
      value: undefined,
    });
    const payload = { idTagInfo: { status: "Accepted" } };
    const parsed = validator.safeParse("Authorize", "response", payload);
    expect(parsed).toEqual({ ok: true, value: payload });
    expect(parsed.ok && parsed.value).toBe(payload);
    expect(validator.parse("Authorize", "response", payload)).toBe(payload);
  });

  it("reports a failure with its version, action, kind and first code", () => {
    const validator = createValidator({ version: "2.1", schemas: v21 });
    const result = validator.validate("NotifyPeriodicEventStream", "send", {});
    expect(failureOf(result)).toMatchObject({
      version: "2.1",
      action: "NotifyPeriodicEventStream",
      kind: "send",
      code: "OccurrenceConstraintViolation",
    });
  });

  it("throws a TypeError when the schema set belongs to another version", () => {
    const options = { version: "2.1", schemas: v16 } as unknown as ValidatorOptions<"2.1">;
    expect(() => createValidator(options)).toThrow(TypeError);
    expect(() => createValidator(options)).toThrow(/1\.6.*2\.1|2\.1.*1\.6/);
  });

  it("passes the limits to the engine and rejects invalid ones", () => {
    expect(() =>
      createValidator({ version: "1.6", schemas: v16, limits: { maxDepth: 0 } }),
    ).toThrow(TypeError);
    expect(() =>
      createValidator({ version: "1.6", schemas: v16, limits: { maxIssues: 1.5 } }),
    ).toThrow(TypeError);
  });

  it("throws a TypeError for a missing kind or a non-string action", () => {
    const validator = createValidator({ version: "2.0.1", schemas: v201 });
    for (const call of [
      () => validator.validate("Authorize", "send" as "request", {}),
      () => validator.safeParse("Authorize", "result" as "request", {}),
      () => validator.validate(42 as unknown as string, "request", {}),
      () => validator.parse("Authorize", "send" as "request", {}),
    ]) {
      expect(call).toThrow(TypeError);
    }
  });

  it("reports an action without a schema for that kind as unknown-action", () => {
    const validator = createValidator({ version: "2.1", schemas: v21 });
    for (const [action, kind] of [
      ["NoSuchAction", "request"],
      ["NotifyPeriodicEventStream", "request"],
      ["Authorize", "send"],
      ["toString", "request"],
      ["constructor", "response"],
      ["__proto__", "send"],
    ] as const) {
      expect(failureOf(validator.validate(action, kind, {}))).toEqual({
        version: "2.1",
        action,
        kind,
        code: "NotImplemented",
        diagnostics: [
          {
            instancePath: "",
            keyword: "action",
            category: "unknown-action",
            code: "NotImplemented",
          },
        ],
      });
    }
  });
});

// ADR 0004: the tolerance accepts a value that is only inexact because it was computed.
describe("formats (#476)", () => {
  const strict = createValidator({ version: "1.6", schemas: v16 });
  const checked = createValidator({ version: "1.6", schemas: v16, formats: "check" });
  const lenient = createValidator({ version: "1.6", schemas: v16, formats: "ignore" });
  const update = (location: string, retrieveDate: string, retries: unknown = 1) => ({
    location,
    retrieveDate,
    retries,
  });
  const valid = update("https://example.com/fw.bin", "2026-12-27T10:00:00Z");
  const badFormats = update("not a uri", "tomorrow");
  const validate = (validator: typeof strict, payload: object) =>
    validator.validate("UpdateFirmware", "request", payload);

  it("are checked by default and with check", () => {
    for (const validator of [strict, checked]) {
      expect(failureOf(validate(validator, badFormats)).diagnostics.map((d) => d.keyword)).toEqual([
        "format",
        "format",
      ]);
      expect(validate(validator, valid).ok).toBe(true);
    }
  });

  it("are not evaluated with ignore: a payload that breaks only them is valid", () => {
    expect(validate(lenient, badFormats)).toStrictEqual({ ok: true, value: undefined });
    expect(lenient.parse("UpdateFirmware", "request", badFormats)).toBe(badFormats);
    const reserve = { connectorId: 1, expiryDate: "soon", idTag: "A", reservationId: 1 };
    expect(lenient.validate("ReserveNow", "request", reserve).ok).toBe(true);
    expect(strict.validate("ReserveNow", "request", reserve).ok).toBe(false);
  });

  it("with ignore, leave every other rule with its diagnostics and codes", () => {
    for (const payload of [
      update("https://example.com/fw.bin", "2026-12-27T10:00:00Z", "1"),
      { location: "not a uri" },
      { ...badFormats, extra: true },
      update("not a uri", "tomorrow", -1.5),
    ]) {
      const expected = failureOf(validate(strict, payload));
      const diagnostics = expected.diagnostics.filter((d) => d.keyword !== "format");
      expect(validate(lenient, payload), JSON.stringify(payload)).toStrictEqual({
        ok: false,
        error: { ...expected, code: diagnostics[0]?.code, diagnostics },
      });
    }
  });

  it("with ignore, apply to the schemas of the extension registries too", () => {
    const probe = defineAction({
      action: "VendorProbe",
      request: {
        $schema: "http://json-schema.org/draft-06/schema#",
        type: "object",
        properties: { at: { type: "string", format: "date-time" } },
      },
      response: { $schema: "http://json-schema.org/draft-06/schema#", type: "object" },
      routes: [{ sender: "station", receiver: "csms" }],
    });
    const of = (formats: "check" | "ignore") =>
      createValidator({
        version: "2.0.1",
        schemas: v201,
        formats,
        extensions: { actions: [probe] },
      }).validate("VendorProbe", "request", { at: "later" }).ok;
    expect([of("check"), of("ignore")]).toEqual([false, true]);
  });

  const DRAFT_06 = "http://json-schema.org/draft-06/schema#";
  const dated = {
    $schema: DRAFT_06,
    type: "object",
    properties: { vendorId: { type: "string" }, at: { type: "string", format: "date-time" } },
  } as const;

  it("with ignore, apply to a DataTransfer data decoded as JSON", () => {
    const registration = defineDataTransfer({
      vendorId: "acme",
      messageId: "Dated",
      dataEncoding: "json",
      request: dated,
    });
    const of = (formats: "check" | "ignore") =>
      createValidator({
        version: "1.6",
        schemas: v16,
        formats,
        extensions: { dataTransfer: [registration] },
      }).validate("DataTransfer", "request", {
        vendorId: "acme",
        messageId: "Dated",
        data: '{"at":"later"}',
      });
    expect(failureOf(of("check")).diagnostics).toEqual([
      expect.objectContaining({ instancePath: "/data/at", keyword: "format" }),
    ]);
    expect(of("ignore").ok).toBe(true);
  });

  it("with ignore, apply to a CustomData registration", () => {
    const registration = defineCustomData({ vendorId: "acme", schema: dated });
    const of = (formats: "check" | "ignore") =>
      createValidator({
        version: "2.0.1",
        schemas: v201,
        formats,
        extensions: { customData: [registration] },
      }).validate("Authorize", "request", {
        idToken: { idToken: "X", type: "Central", customData: { vendorId: "acme", at: "later" } },
      });
    expect(failureOf(of("check")).diagnostics).toEqual([
      expect.objectContaining({ instancePath: "/idToken/customData/at", keyword: "format" }),
    ]);
    expect(of("ignore")).toStrictEqual({ ok: true, value: undefined });
  });

  it("still refuse an unknown format at compile time with ignore", () => {
    const unknown = defineAction({
      action: "VendorProbe",
      request: {
        $schema: "http://json-schema.org/draft-06/schema#",
        type: "string",
        format: "email",
      },
      response: { $schema: "http://json-schema.org/draft-06/schema#", type: "object" },
      routes: [{ sender: "station", receiver: "csms" }],
    });
    expect(() =>
      createValidator({
        version: "2.0.1",
        schemas: v201,
        formats: "ignore",
        extensions: { actions: [unknown] },
      }),
    ).toThrow(TypeError);
  });

  it.each(["", "lenient", null, true])("refuse %j as the option", (formats) => {
    expect(() => createValidator({ version: "1.6", schemas: v16, formats } as never)).toThrow(
      TypeError,
    );
  });
});

describe("multipleOf through createValidator", () => {
  const schedule = (limit: number, minChargingRate: number) => ({
    chargingRateUnit: "W",
    chargingSchedulePeriod: [{ startPeriod: 0, limit }],
    minChargingRate,
  });
  const profile = (limit: number, minChargingRate: number) => ({
    chargingProfileId: 1,
    stackLevel: 0,
    chargingProfilePurpose: "TxProfile",
    chargingProfileKind: "Absolute",
    chargingSchedule: schedule(limit, minChargingRate),
  });
  const validator = createValidator({ version: "1.6", schemas: v16 });
  // Every place of the vendored schemas with a multipleOf, always 0.1.
  const messages: readonly (readonly [
    string,
    "request" | "response",
    string,
    (limit: number, rate: number) => object,
  ])[] = [
    [
      "SetChargingProfile",
      "request",
      "/csChargingProfiles/chargingSchedule",
      (limit, rate) => ({
        connectorId: 1,
        csChargingProfiles: profile(limit, rate),
      }),
    ],
    [
      "RemoteStartTransaction",
      "request",
      "/chargingProfile/chargingSchedule",
      (limit, rate) => ({ idTag: "TAG", chargingProfile: profile(limit, rate) }),
    ],
    [
      "GetCompositeSchedule",
      "response",
      "/chargingSchedule",
      (limit, rate) => ({
        status: "Accepted",
        chargingSchedule: schedule(limit, rate),
      }),
    ],
  ];

  describe.each(messages)("a 1.6 %s %s", (action, kind, schedulePath, payloadOf) => {
    it("accepts tenths", () => {
      expect(validator.validate(action, kind, payloadOf(44229.1, 6.5)).ok).toBe(true);
    });

    it("accepts a power computed in binary floating point", () => {
      const power = 64.1 * 230 * 3;
      expect(power).toBe(44228.99999999999);
      const payload = payloadOf(power, power);
      const result = validator.safeParse(action, kind, payload);
      expect(result).toEqual({ ok: true, value: payload });
    });

    it.each([
      ["limit", "/chargingSchedulePeriod/0/limit", payloadOf(44228.95, 6.5)],
      ["minChargingRate", "/minChargingRate", payloadOf(44229, 6.55)],
    ])("refuses a %s that is not a multiple of 0.1", (_property, path, payload) => {
      const result = validator.validate(action, kind, payload);
      expect(result.ok ? undefined : result.error).toMatchObject({
        code: "PropertyConstraintViolation",
        diagnostics: [
          { keyword: "multipleOf", category: "value", instancePath: schedulePath + path },
        ],
      });
    });
  });

  it("meets the saturation limit at about 5.6e7 in an extension schema with a divisor of 1e-7", () => {
    const probeAction = defineAction({
      action: "VendorProbe",
      request: {
        $schema: DRAFT_06,
        type: "object",
        properties: { value: { type: "number", multipleOf: 1e-7 } },
      },
      response: { $schema: DRAFT_06, type: "object" },
      routes: [{ sender: "station", receiver: "csms" }],
    });
    const extended = createValidator({
      version: "1.6",
      schemas: v16,
      extensions: { actions: [probeAction] },
    });
    const accepts = (value: number) => extended.validate("VendorProbe", "request", { value }).ok;
    // Neither is a multiple; only the second one has a quotient above 2^49.
    expect(accepts(10000000.00000005)).toBe(false);
    expect(accepts(56294995.35000001)).toBe(true);
  });
});

describe("diagnostics", () => {
  const triggers: readonly (readonly [
    string,
    object,
    unknown,
    ValidatorOptions<"2.0.1">["limits"]?,
  ])[] = [
    ["type", { properties: { a: { type: "string" } } }, { a: 1 }],
    ["enum", { enum: ["a"] }, "b"],
    ["required", { type: "object", required: ["a"] }, {}],
    ["additionalProperties", { properties: {}, additionalProperties: false }, { x: 1 }],
    ["minItems", { minItems: 1 }, []],
    ["maxItems", { maxItems: 0 }, [1]],
    ["maxLength", { maxLength: 1 }, "ab"],
    ["minimum", { minimum: 1 }, 0],
    ["maximum", { maximum: 1 }, 2],
    ["multipleOf", { multipleOf: 2 }, 3],
    ["format", { format: "date-time" }, "yesterday"],
    [
      "maxDepth",
      { properties: { a: { properties: { b: {} } } } },
      { a: { b: {} } },
      { maxDepth: 1 },
    ],
    ["maxIssues", { required: ["a", "b"] }, {}, { maxIssues: 1 }],
  ];

  // The schema's value each trigger breaks (#475); the other keywords give none.
  const constraints: Readonly<Record<string, object>> = {
    type: { expected: "string" },
    format: { expected: "date-time" },
    minItems: { limit: 1 },
    maxItems: { limit: 0 },
    maxLength: { limit: 1 },
    minimum: { limit: 1 },
    maximum: { limit: 1 },
    multipleOf: { limit: 2 },
  };

  it("maps every keyword the engine emits to a category and a code", () => {
    const emitted = new Set<string>();
    for (const [keyword, schema, payload, limits] of triggers) {
      const failure = failureOf(probe(schema, limits).validate("Authorize", "request", payload));
      const diagnostic = failure.diagnostics.find((entry) => entry.keyword === keyword);
      expect(diagnostic, keyword).toBeDefined();
      const category = keywordCategories[keyword as keyof typeof keywordCategories];
      expect(diagnostic).toEqual({
        instancePath: diagnostic?.instancePath,
        keyword,
        ...(keyword === "required" && { missingProperty: "a" }),
        ...constraints[keyword],
        category,
        code: categoryCodes["2.0.1"][category],
      });
      emitted.add(keyword);
    }
    expect([...emitted].sort()).toEqual(Object.keys(keywordCategories).sort());
  });

  // The code a session, or the codec, answers these payloads with (#429).
  it.each([
    ["1.6", v16, "FormationViolation"],
    ["2.0.1", v201, "ProtocolError"],
    ["2.1", v21, "ProtocolError"],
  ] as const)("reports a %s payload that is no object as a structure", (version, set, code) => {
    const validator = createValidator({ version, schemas: set as never });
    for (const payload of [null, [], "text", 42, true]) {
      for (const kind of ["request", "response"] as const) {
        const failure = failureOf(validator.validate("Heartbeat", kind, payload));
        expect(failure.code).toBe(code);
        expect(failure.diagnostics[0]).toEqual({
          instancePath: "",
          keyword: "type",
          expected: "object",
          category: "structure",
          code,
        });
      }
    }
  });

  it("tells two missing properties of one object apart", () => {
    const validator = createValidator({ version: "1.6", schemas: v16 });
    const { diagnostics } = failureOf(validator.validate("BootNotification", "request", {}));
    expect(
      diagnostics.map(({ instancePath, missingProperty }) => [instancePath, missingProperty]),
    ).toEqual([
      ["", "chargePointVendor"],
      ["", "chargePointModel"],
    ]);
  });

  it("names a missing property as the schema spells it, below the path of its object", () => {
    const { diagnostics } = failureOf(
      probe({ properties: { list: { items: { required: ["a/b~c", "toString"] } } } }).validate(
        "Authorize",
        "request",
        { list: [{}] },
      ),
    );
    expect(
      diagnostics.map(({ instancePath, missingProperty }) => [instancePath, missingProperty]),
    ).toEqual([
      ["/list/0", "a/b~c"],
      ["/list/0", "toString"],
    ]);
  });

  it("does not name a property too many, which the peer chose", () => {
    const validator = createValidator({ version: "1.6", schemas: v16 });
    const payload = { idTag: "ABC", [SECRET]: 1, other: 2 };
    const { diagnostics } = failureOf(validator.validate("Authorize", "request", payload));
    const extra = {
      instancePath: "",
      keyword: "additionalProperties",
      category: "structure",
      code: "FormationViolation",
    };
    expect(diagnostics).toStrictEqual([extra, extra]);
  });

  it("takes the failure code from the first diagnostic", () => {
    const failure = failureOf(
      probe({ required: ["a", "b"] }, { maxIssues: 1 }).validate("Authorize", "request", {}),
    );
    expect(failure.diagnostics.map(({ category }) => category)).toEqual(["occurrence", "limit"]);
    expect(failure.code).toBe("OccurrenceConstraintViolation");
  });

  // J16 §4.2.3 Table 7 keeps the 1.6 spellings (errata J16E §5.1, §5.2);
  // P4-201 §4.3 Table 8 and P4-21 §4.3 Table 9 use ProtocolError for a
  // payload that does not conform to the PDU structure.
  it("uses each version's spelling of the structure and occurrence codes", () => {
    const extra = { idTag: "ABC", extra: 1 };
    const v16Validator = createValidator({ version: "1.6", schemas: v16 });
    expect(failureOf(v16Validator.validate("Authorize", "request", extra)).code).toBe(
      "FormationViolation",
    );
    expect(failureOf(v16Validator.validate("Authorize", "request", {})).code).toBe(
      "OccurenceConstraintViolation",
    );
    for (const validator of [
      createValidator({ version: "2.0.1", schemas: v201 }),
      createValidator({ version: "2.1", schemas: v21 }),
    ]) {
      const token = { idToken: { idToken: "ABC", type: "Central" } };
      expect(failureOf(validator.validate("Authorize", "request", { ...token, x: 1 })).code).toBe(
        "ProtocolError",
      );
      expect(failureOf(validator.validate("Authorize", "request", {})).code).toBe(
        "OccurrenceConstraintViolation",
      );
    }
  });

  it("never carries the values of the payload", () => {
    const validator = createValidator({ version: "1.6", schemas: v16 });
    const status = createValidator({ version: "2.0.1", schemas: v201 });
    const cases = [
      () => validator.parse("Authorize", "request", { idTag: { nested: SECRET } }),
      () => validator.parse("Authorize", "request", { idTag: SECRET.repeat(3) }),
      () => validator.parse("Authorize", "request", { idTag: "ABC", extra: SECRET }),
      // The engine names an extra property in its params; they are dropped.
      () => validator.parse("Authorize", "request", { idTag: "ABC", [SECRET]: 1 }),
      () => status.parse("Authorize", "response", { idTokenInfo: { status: SECRET } }),
    ];
    for (const run of cases) {
      let thrown: unknown;
      try {
        run();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(ValidationError);
      const error = thrown as ValidationError;
      expect(error.name).toBe("ValidationError");
      expect(error.message).not.toContain(SECRET);
      expect(JSON.stringify(error.failure)).not.toContain(SECRET);
      expect(JSON.stringify(error.failure)).not.toContain("sentinel");
    }
  });

  it("names the version, action, kind, count and first code in the error message", () => {
    const validator = createValidator({ version: "1.6", schemas: v16 });
    expect(() => validator.parse("Authorize", "request", { extra: 1 })).toThrow(
      'OCPP 1.6 "Authorize" request payload is invalid: 2 diagnostics, first OccurenceConstraintViolation at ""',
    );
  });

  it("quotes and bounds the action name in the error message", () => {
    const action = `A\n${"x".repeat(10_000)}`;
    const { message } = new ValidationError({
      version: "2.0.1",
      action,
      kind: "request",
      code: "ProtocolError",
      diagnostics: [],
    });
    expect(message).toBe(
      `OCPP 2.0.1 ${JSON.stringify(action.slice(0, 64))}… request payload is invalid: 0 diagnostics`,
    );
    expect(message).not.toContain("\n");
    expect(message.length).toBeLessThan(200);
  });

  it("never splits a surrogate pair when it bounds the action name", () => {
    // Code units 63 and 64 are the two halves of one emoji.
    const action = `${"x".repeat(63)}\u{1F600}tail`;
    const { message } = new ValidationError({
      version: "2.0.1",
      action,
      kind: "request",
      code: "ProtocolError",
      diagnostics: [],
    });
    expect(message).toBe(
      `OCPP 2.0.1 "${"x".repeat(63)}"… request payload is invalid: 0 diagnostics`,
    );
    // JSON.stringify writes a lone surrogate as an escape, not as a code unit.
    expect(message).not.toMatch(/\\ud[89a-f]/i);
    expect(message).not.toMatch(/[\uD800-\uDFFF]/);
  });
});

describe("throw contract", () => {
  let deep: unknown = "leaf";
  for (let level = 0; level < 10_000; level += 1) {
    deep = { idTagInfo: deep };
  }
  const hostile: readonly unknown[] = [
    undefined,
    null,
    "a string",
    42,
    [],
    [{ idTag: "ABC" }],
    deep,
    Object.create(null),
  ];

  it("never throws from validate or safeParse, whatever the payload", () => {
    const validator = createValidator({ version: "1.6", schemas: v16 });
    for (const payload of hostile) {
      expect(validator.validate("Authorize", "request", payload).ok).toBe(false);
      expect(validator.safeParse("Authorize", "response", payload).ok).toBe(false);
      expect(() => validator.parse("Authorize", "request", payload)).toThrow(ValidationError);
    }
  });

  it("stops at the default depth bound on a recursive schema", () => {
    const validator = probe({
      properties: { next: { $ref: "#/definitions/node" } },
      definitions: { node: { properties: { next: { $ref: "#/definitions/node" } } } },
    });
    let payload: unknown = {};
    for (let level = 0; level < 10_000; level += 1) {
      payload = { next: payload };
    }
    const failure = failureOf(validator.validate("Authorize", "request", payload));
    expect(failure.diagnostics).toEqual([
      {
        instancePath: "/next".repeat(65),
        keyword: "maxDepth",
        category: "limit",
        code: "GenericError",
      },
    ]);
    expect(validator.safeParse("Authorize", "request", payload).ok).toBe(false);
    expect(() => validator.parse("Authorize", "request", payload)).toThrow(ValidationError);
  });

  it("bounds the depth of a deeply nested payload", () => {
    const validator = createValidator({ version: "1.6", schemas: v16, limits: { maxDepth: 1 } });
    const failure = failureOf(
      validator.validate("MeterValues", "request", { connectorId: 1, meterValue: [{}] }),
    );
    expect(failure.diagnostics).toEqual([
      {
        instancePath: "/meterValue/0",
        keyword: "maxDepth",
        category: "limit",
        code: "GenericError",
      },
    ]);
  });
});
