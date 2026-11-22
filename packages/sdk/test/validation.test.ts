import { describe, expect, it } from "vite-plus/test";

import { categoryCodes, keywordCategories } from "../src/validation/codes.js";
import { ValidationError, createValidator } from "../src/validation/index.js";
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

describe("diagnostics", () => {
  const triggers: readonly (readonly [
    string,
    object,
    unknown,
    ValidatorOptions<"2.0.1">["limits"]?,
  ])[] = [
    ["type", { type: "string" }, 1],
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
        category,
        code: categoryCodes["2.0.1"][category],
      });
      emitted.add(keyword);
    }
    expect([...emitted].sort()).toEqual(Object.keys(keywordCategories).sort());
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
