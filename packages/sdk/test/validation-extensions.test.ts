import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vite-plus/test";

import { createSchemaCompiler } from "../src/json-schema/index.js";
import type { SchemaValidator } from "../src/json-schema/index.js";
import type { Version } from "../src/model/index.js";
import { categoryCodes } from "../src/validation/codes.js";
import {
  compileExtensions,
  customDataIssues,
  withNamedProperties,
  withPropertyLookup,
} from "../src/validation/extensions.js";
import {
  ValidationError,
  authorizeAction,
  createValidator,
  defineAction,
  defineCustomData,
  defineDataTransfer,
} from "../src/validation/index.js";
import type {
  ValidationExtensions,
  ValidationFailure,
  VersionSchemas,
} from "../src/validation/index.js";
import type { JsonSchemaDocument } from "../src/validation/schemas.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

const SECRET = "sentinel-secret-7f3a";
const DRAFT_06 = "http://json-schema.org/draft-06/schema#";
const sets = { "1.2": v12, "1.5": v15, "1.6": v16, "2.0.1": v201, "2.1": v21 } as const;
const versions = Object.keys(sets) as Version[];

const objectSchema = (
  properties: Record<string, object>,
  required: readonly string[] = [],
): JsonSchemaDocument => ({ $schema: DRAFT_06, type: "object", properties, required });

/** Builds a validator; the extension input bypasses the per-version typing on purpose. */
const validatorOf = (
  version: Version,
  extensions: object,
  limits?: { maxDepth?: number; maxIssues?: number },
) =>
  createValidator({
    version,
    schemas: sets[version] as VersionSchemas<Version>,
    extensions: extensions as ValidationExtensions,
    ...(limits === undefined ? {} : { limits }),
  });

/** A validator as `validatorOf` builds it, and the lookup its internal sink receives. */
const lookingUp = (version: Version, extensions: object) => {
  const [options, lookup] = withPropertyLookup({
    version,
    schemas: sets[version] as VersionSchemas<Version>,
    extensions: extensions as ValidationExtensions,
  });
  return [createValidator(options), lookup] as const;
};

const failureOf = (result: { ok: boolean; error?: unknown }): ValidationFailure<Version> => {
  if (result.ok) {
    throw Error("expected validation to fail");
  }
  return result.error as ValidationFailure<Version>;
};
const pointers = (result: { ok: boolean; error?: unknown }) =>
  failureOf(result).diagnostics.map(({ instancePath, keyword }) => `${keyword} ${instancePath}`);

const heartbeatPlus = defineAction({
  action: "HeartbeatPlus",
  request: objectSchema({ seq: { type: "integer" } }, ["seq"]),
  response: objectSchema({ ack: { type: "boolean" } }, ["ack"]),
  routes: [{ sender: "station", receiver: "csms" }],
});

describe("registered actions", () => {
  it("are typed by their declaration, which nothing compares with the schema (#403)", () => {
    const mistyped = defineAction<"Mistyped", { level: number }, object>({
      action: "Mistyped",
      request: objectSchema({ level: { type: "string" } }),
      response: objectSchema({}),
      routes: [{ sender: "csms", receiver: "station" }],
    });
    const validator = createValidator({
      version: "1.6",
      schemas: v16,
      extensions: { actions: [mistyped] },
    });
    const level: number = validator.parse("Mistyped", "request", { level: "high" }).level;
    expect(level).toBe("high");
    expect(validator.validate("Mistyped", "request", { level: 1 }).ok).toBe(false);
  });

  for (const version of versions) {
    describe(version, () => {
      const codes = categoryCodes[version];
      const validator = validatorOf(version, { actions: [heartbeatPlus] });

      it("validates the request and response of a registered action", () => {
        expect(validator.validate("HeartbeatPlus", "request", { seq: 1 })).toEqual({
          ok: true,
          value: undefined,
        });
        expect(validator.validate("HeartbeatPlus", "response", { ack: true }).ok).toBe(true);
        const failure = failureOf(validator.validate("HeartbeatPlus", "request", {}));
        expect(failure.code).toBe(codes.occurrence);
        expect(pointers(validator.validate("HeartbeatPlus", "response", { ack: 1 }))).toEqual([
          "type /ack",
        ]);
      });

      it("keeps an unregistered unknown action a NotImplemented failure", () => {
        expect(failureOf(validator.validate("HeartbeatMinus", "request", {})).code).toBe(
          "NotImplemented",
        );
        const plain = validatorOf(version, {});
        expect(failureOf(plain.validate("HeartbeatPlus", "request", { seq: 1 })).code).toBe(
          "NotImplemented",
        );
      });

      it("refuses an action name of the version's catalog", () => {
        const authorize = { ...heartbeatPlus, action: "Authorize" };
        expect(() => validatorOf(version, { actions: [authorize] })).toThrow(
          new TypeError(`Extension action "Authorize" is an OCPP ${version} action`),
        );
      });

      it("refuses the same action registered twice", () => {
        expect(() => validatorOf(version, { actions: [heartbeatPlus, heartbeatPlus] })).toThrow(
          /action "HeartbeatPlus" is registered twice/,
        );
      });
    });
  }

  it("checks the catalog of the validator's version only", () => {
    const diagnostics = { ...heartbeatPlus, action: "DiagnosticsStatusNotification" };
    expect(() => validatorOf("1.6", { actions: [diagnostics] })).toThrow(TypeError);
    expect(validatorOf("2.0.1", { actions: [diagnostics] }).version).toBe("2.0.1");
  });

  it("counts the OCPP 1.6 Security Whitepaper actions as 1.6 catalog actions", () => {
    const signed = { ...heartbeatPlus, action: "SignedUpdateFirmware" };
    expect(() => validatorOf("1.6", { actions: [signed] })).toThrow(
      new TypeError('Extension action "SignedUpdateFirmware" is an OCPP 1.6 action'),
    );
    expect(validatorOf("2.0.1", { actions: [signed] }).version).toBe("2.0.1");
  });

  it("compiles every registry schema eagerly with the validator's engine", () => {
    const oneOf = { ...heartbeatPlus, response: { $schema: DRAFT_06, oneOf: [] } };
    expect(() => validatorOf("2.0.1", { actions: [oneOf] })).toThrow(
      /action "HeartbeatPlus" response schema: Unsupported keyword "oneOf" at #/,
    );
    const nestedId = objectSchema({ seq: { id: "urn:nested", type: "integer" } });
    expect(() =>
      validatorOf("2.0.1", { dataTransfer: [{ vendorId: "acme", request: nestedId }] }),
    ).toThrow(/"id" is only allowed at the root/);
    expect(() =>
      validatorOf("2.1", { customData: [{ vendorId: "acme", schema: { type: "object" } }] }),
    ).toThrow(/CustomData vendorId "acme" schema: Schema has no \$schema/);
  });

  it("has no SEND schema for a registered action", () => {
    const validator = validatorOf("2.1", { actions: [heartbeatPlus] });
    expect(pointers(validator.validate("HeartbeatPlus", "send", { seq: 1 }))).toEqual(["action "]);
  });

  it("refuses a malformed descriptor", () => {
    expect(() => defineAction({ ...heartbeatPlus, routes: [{ sender: "x" }] } as never)).toThrow(
      TypeError,
    );
    // No route would make every CALL of the action a `wrong-frame` failure.
    expect(() => defineAction({ ...heartbeatPlus, routes: [] } as never)).toThrow(
      /routes must be a non-empty list of sender\/receiver role pairs/,
    );
    expect(() => defineDataTransfer({ vendorId: 1 } as never)).toThrow(TypeError);
    expect(() => defineCustomData({ vendorId: "acme", schema: "x" } as never)).toThrow(TypeError);
    expect(() => validatorOf("2.0.1", { actions: {} })).toThrow(TypeError);
  });
});

describe("DataTransfer registry", () => {
  const data = objectSchema({ level: { type: "integer", maximum: 5 } }, ["level"]);
  const acme = defineDataTransfer({ vendorId: "acme", messageId: "Level", request: data });
  const acmeAny = defineDataTransfer({ vendorId: "acme", request: data, response: data });

  for (const version of ["2.0.1", "2.1"] as const) {
    it(`validates data after the normative schema in ${version}`, () => {
      const validator = validatorOf(version, { dataTransfer: [acme, acmeAny] });
      const request = (payload: object) => validator.validate("DataTransfer", "request", payload);
      expect(request({ vendorId: "acme", messageId: "Level", data: { level: 2 } }).ok).toBe(true);
      const failure = failureOf(
        request({ vendorId: "acme", messageId: "Level", data: { level: 9 } }),
      );
      expect(failure.code).toBe("PropertyConstraintViolation");
      expect(pointers(request({ vendorId: "acme", data: {} }))).toEqual(["required /data"]);
      // Another messageId matches no registration: the normative schema only.
      expect(request({ vendorId: "acme", messageId: "Other", data: SECRET }).ok).toBe(true);
      // An unregistered vendor: the normative schema only.
      expect(request({ vendorId: "other", data: { level: SECRET } }).ok).toBe(true);
      // Absent data is not validated: `data` is optional in the normative schema.
      expect(request({ vendorId: "acme" }).ok).toBe(true);
      // A normative failure stops before the registry.
      expect(pointers(request({ vendorId: "acme", data: {}, extra: 1 }))).toEqual([
        "additionalProperties ",
      ]);
    });
  }

  it("validates a response only with the keys passed by the caller", () => {
    const validator = validatorOf("2.0.1", { dataTransfer: [acmeAny] });
    const payload = { status: "Accepted", data: { level: 9 } };
    expect(validator.validate("DataTransfer", "response", payload).ok).toBe(true);
    const keyed = validator.safeParse("DataTransfer", "response", payload, {
      dataTransfer: { vendorId: "acme" },
    });
    expect(pointers(keyed)).toEqual(["maximum /data/level"]);
    expect(() =>
      validator.parse("DataTransfer", "response", payload, { dataTransfer: { vendorId: "acme" } }),
    ).toThrow(ValidationError);
    expect(() =>
      validator.validate("DataTransfer", "response", payload, { dataTransfer: {} } as never),
    ).toThrow(TypeError);
  });

  it("validates 1.6 data as the string received, without parsing it", () => {
    const typed = defineDataTransfer({
      vendorId: "acme",
      request: { $schema: DRAFT_06, type: "object" },
    });
    const validator = validatorOf("1.6", { dataTransfer: [typed] });
    const result = validator.validate("DataTransfer", "request", {
      vendorId: "acme",
      data: '{"level":2}',
    });
    expect(failureOf(result).diagnostics).toEqual([
      {
        instancePath: "/data",
        keyword: "type",
        expected: "object",
        category: "type",
        code: "TypeConstraintViolation",
      },
    ]);
    const bounded = { vendorId: "acme", request: { $schema: DRAFT_06, maxLength: 3 } };
    const strings = validatorOf("1.6", { dataTransfer: [bounded] });
    expect(strings.validate("DataTransfer", "request", { vendorId: "acme", data: "abc" }).ok).toBe(
      true,
    );
  });

  describe("required data", () => {
    const level = objectSchema({ level: { type: "integer" } });
    const strict = defineDataTransfer({
      vendorId: "acme",
      request: level,
      response: level,
      required: true,
    });
    const occurrence = {
      "1.6": "OccurenceConstraintViolation",
      "2.0.1": "OccurrenceConstraintViolation",
      "2.1": "OccurrenceConstraintViolation",
    } as const;

    for (const version of ["1.6", "2.0.1"] as const) {
      it(`refuses a request and a response without data in ${version}`, () => {
        const [validator, lookup] = lookingUp(version, { dataTransfer: [strict] });
        const request = validator.validate("DataTransfer", "request", { vendorId: "acme" });
        // The engine's `required` diagnostic at the root, as for a normative field.
        expect(failureOf(request).diagnostics).toEqual([
          {
            instancePath: "",
            keyword: "required",
            missingProperty: "data",
            category: "occurrence",
            code: occurrence[version],
          },
        ]);
        // The compatibility rules read it by the lookup.
        expect(withNamedProperties(lookup, failureOf(request).diagnostics)).toEqual([
          expect.objectContaining({ keyword: "required", property: "data" }),
        ]);
        const keys = { dataTransfer: { vendorId: "acme" } };
        const response = validator.validate(
          "DataTransfer",
          "response",
          { status: "Accepted" },
          keys,
        );
        expect(failureOf(response).code).toBe(occurrence[version]);
        expect(pointers(response)).toEqual(["required "]);
        // Present data goes to its schema, as before.
        const data = version === "1.6" ? "x" : { level: "x" };
        expect(
          pointers(validator.validate("DataTransfer", "request", { vendorId: "acme", data })),
        ).toEqual([version === "1.6" ? "type /data" : "type /data/level"]);
      });
    }

    it("keeps absent data unchecked by default and for required false", () => {
      const lax = defineDataTransfer({ vendorId: "acme", request: level, required: false });
      for (const registration of [lax, { vendorId: "acme", request: level }]) {
        const validator = validatorOf("2.1", { dataTransfer: [registration] });
        expect(validator.validate("DataTransfer", "request", { vendorId: "acme" }).ok).toBe(true);
      }
    });

    it("does not require data for a kind without a registered schema", () => {
      const requestOnly = defineDataTransfer({ vendorId: "acme", request: level, required: true });
      const validator = validatorOf("2.1", { dataTransfer: [requestOnly] });
      const keys = { dataTransfer: { vendorId: "acme" } };
      expect(validator.validate("DataTransfer", "response", { status: "Accepted" }, keys).ok).toBe(
        true,
      );
      expect(
        failureOf(validator.validate("DataTransfer", "request", { vendorId: "acme" })).code,
      ).toBe("OccurrenceConstraintViolation");
    });

    // OCPP 1.6 core §4.3: an UnknownVendorId response SHALL not carry data, and
    // data is part of the vendor agreement only with Accepted or Rejected.
    for (const version of ["1.5", "1.6", "2.0.1", "2.1"] as const) {
      it(`requires response data only with Accepted or Rejected, and checks any carried, in ${version}`, () => {
        const validator = validatorOf(version, { dataTransfer: [strict] });
        const keys = { dataTransfer: { vendorId: "acme" } };
        const response = (status: string, data?: unknown) =>
          validator.validate(
            "DataTransfer",
            "response",
            { status, ...(data !== undefined && { data }) },
            keys,
          );
        expect(response("UnknownVendorId")).toEqual({ ok: true, value: undefined });
        expect(response("UnknownMessageId")).toEqual({ ok: true, value: undefined });
        expect(pointers(response("Accepted"))).toEqual(["required "]);
        expect(pointers(response("Rejected"))).toEqual(["required "]);
        // A data such a response does carry still goes to the response schema,
        // except in a 1.6 UnknownVendorId response, which refuses any data.
        const legacy = version === "1.5" || version === "1.6";
        const invalid = legacy ? "x" : { level: "x" };
        const diagnostic = legacy ? "type /data" : "type /data/level";
        expect(pointers(response("UnknownVendorId", invalid))).toEqual([
          version === "1.6" ? "not /data" : diagnostic,
        ]);
        expect(pointers(response("UnknownMessageId", invalid))).toEqual([diagnostic]);
      });
    }

    describe("UnknownVendorId responses", () => {
      const keys = { dataTransfer: { vendorId: "acme" } };
      const response = (version: Version, status: string, extensions: object = {}) =>
        validatorOf(version, extensions).validate(
          "DataTransfer",
          "response",
          { status, data: "" },
          keys,
        );

      // OCPP 1.6 core §4.3: with UnknownVendor the data element SHALL not be present.
      it("refuses any data in 1.6, with or without a registration", () => {
        for (const extensions of [{}, { dataTransfer: [strict] }]) {
          expect(failureOf(response("1.6", "UnknownVendorId", extensions)).diagnostics).toEqual([
            {
              instancePath: "/data",
              keyword: "not",
              category: "occurrence",
              code: "OccurenceConstraintViolation",
            },
          ]);
          expect(
            validatorOf("1.6", extensions).validate(
              "DataTransfer",
              "response",
              { status: "UnknownVendorId" },
              keys,
            ),
          ).toEqual({ ok: true, value: undefined });
        }
        // The request has no status: its data is unaffected.
        expect(
          validatorOf("1.6", {}).validate("DataTransfer", "request", {
            vendorId: "acme",
            data: "",
          }).ok,
        ).toBe(true);
      });

      it("accepts data with UnknownMessageId in 1.6, and with UnknownVendorId elsewhere", () => {
        expect(response("1.6", "UnknownMessageId").ok).toBe(true);
        // 2.0.1 and 2.1 P01.FR.05 and P02.FR.06 say nothing of data; 1.5 is left as released.
        for (const version of ["1.5", "2.0.1", "2.1"] as const) {
          expect(response(version, "UnknownVendorId").ok).toBe(true);
        }
      });
    });

    it("requires data in the directions an object form selects", () => {
      const keys = { dataTransfer: { vendorId: "acme" } };
      const results = (required: object) => {
        const registration = { vendorId: "acme", request: level, response: level, required };
        const validator = validatorOf("2.0.1", {
          dataTransfer: [defineDataTransfer(registration)],
        });
        return [
          validator.validate("DataTransfer", "request", { vendorId: "acme" }).ok,
          validator.validate("DataTransfer", "response", { status: "Accepted" }, keys).ok,
        ];
      };
      expect(results({ request: true })).toEqual([false, true]);
      expect(results({ response: true })).toEqual([true, false]);
      expect(results({ request: true, response: true })).toEqual([false, false]);
      expect(results({ request: false, response: false })).toEqual([true, true]);
      expect(results({})).toEqual([true, true]);
    });

    it("refuses a required that is neither a boolean nor a request/response object", () => {
      const message =
        "DataTransfer registration required must be a boolean or an object of request and response booleans";
      for (const required of [
        "yes",
        null,
        [],
        { request: "yes" },
        { request: 1 },
        { both: true },
        // Objects with no own request or response key, which would require nothing.
        new Boolean(true),
        new Map([["request", true]]),
        new Date(),
      ]) {
        expect(() => defineDataTransfer({ vendorId: "acme", required } as never)).toThrow(
          new TypeError(message),
        );
      }
      expect(() =>
        validatorOf("2.0.1", { dataTransfer: [{ vendorId: "acme", required: 1 }] }),
      ).toThrow(new TypeError(message));
    });

    it("checks the required value it keeps, read once", () => {
      let reads = 0;
      const required = {
        get request() {
          reads += 1;
          return reads === 1 ? true : "yes";
        },
      };
      const registration = defineDataTransfer({
        vendorId: "acme",
        request: level,
        required,
      } as never);
      expect(registration.required).toEqual({ request: true });
      expect(reads).toBe(1);
    });
  });

  describe("OCPP 1.5", () => {
    const bounded = { $schema: DRAFT_06, maxLength: 3 };
    const strict = defineDataTransfer({
      vendorId: "acme",
      messageId: "Level",
      request: bounded,
      response: bounded,
      required: true,
    });
    const validator = () => validatorOf("1.5", { dataTransfer: [strict] });
    const keys = { vendorId: "acme", messageId: "Level" };
    const request = (payload: object) =>
      validator().validate("DataTransfer", "request", { ...keys, ...payload });
    const response = (payload: object) =>
      validator().validate(
        "DataTransfer",
        "response",
        { status: "Accepted", ...payload },
        { dataTransfer: keys },
      );

    it("validates request data, then response data with the keys passed by the caller", () => {
      expect(request({ data: "abc" }).ok).toBe(true);
      expect(pointers(request({ data: "abcd" }))).toEqual(["maxLength /data"]);
      expect(response({ data: "abc" }).ok).toBe(true);
      expect(failureOf(response({ data: "abcd" })).code).toBe("PropertyConstraintViolation");
      expect(
        validator().validate("DataTransfer", "response", { status: "Accepted", data: "abcd" }).ok,
      ).toBe(true);
      // The normative data is a string: anything else never reaches the registry.
      expect(pointers(request({ data: { level: 1 } }))).toEqual(["type /data"]);
    });

    it("refuses a request and a response without required data", () => {
      for (const result of [request({}), response({})]) {
        expect(failureOf(result).diagnostics).toEqual([
          {
            instancePath: "",
            keyword: "required",
            missingProperty: "data",
            category: "occurrence",
            code: "OccurenceConstraintViolation",
          },
        ]);
      }
    });
  });

  describe("OCPP 1.2, whose catalog has no DataTransfer", () => {
    it.each([
      ["a registration", [acme]],
      ["an empty registry", []],
      ["a null registry", null],
    ])("refuses %s", (_, dataTransfer) => {
      expect(() => validatorOf("1.2", { dataTransfer })).toThrow(
        new TypeError("OCPP 1.2 has no DataTransfer"),
      );
    });

    it("accepts an undefined registry, like an absent one", () => {
      expect(validatorOf("1.2", { dataTransfer: undefined }).version).toBe("1.2");
    });

    it("checks an extension action named DataTransfer by its own schema only", () => {
      const vendorTransfer = defineAction({
        action: "DataTransfer",
        request: { $schema: DRAFT_06 },
        response: objectSchema({ ack: { type: "boolean" } }, ["ack"]),
        routes: [{ sender: "station", receiver: "csms" }],
      });
      const validator = validatorOf("1.2", { actions: [vendorTransfer] });
      for (const payload of [{ vendorId: 7, data: 1 }, {}, null]) {
        expect(validator.validate("DataTransfer", "request", payload).ok).toBe(true);
      }
      const keys = { dataTransfer: { vendorId: "acme" } };
      expect(validator.validate("DataTransfer", "response", { ack: true }, keys).ok).toBe(true);
      expect(pointers(validator.validate("DataTransfer", "response", {}, keys))).toEqual([
        "required ",
      ]);
    });

    it("keeps DataTransfer an unknown action without one", () => {
      const failure = failureOf(
        validatorOf("1.2", {}).validate("DataTransfer", "request", { vendorId: "acme" }),
      );
      expect(failure.code).toBe("NotImplemented");
    });
  });

  it.each(["1.5", "1.6", "2.0.1", "2.1"] as const)(
    "is accepted for OCPP %s, whose catalog has DataTransfer",
    (version) => {
      expect(validatorOf(version, { dataTransfer: [acme] }).version).toBe(version);
    },
  );

  it("refuses the same vendorId and messageId registered twice", () => {
    expect(() => validatorOf("2.0.1", { dataTransfer: [acme, acmeAny] }).version).not.toThrow();
    expect(() => validatorOf("2.0.1", { dataTransfer: [acmeAny, { vendorId: "acme" }] })).toThrow(
      /DataTransfer vendorId "acme" without messageId is registered twice/,
    );
  });
});

describe("CustomData registry", () => {
  const level = objectSchema({ vendorId: { type: "string" }, level: { maximum: 5 } }, ["level"]);
  const acme = defineCustomData({ vendorId: "acme", schema: level });
  const authorize = (customData: object) => ({
    idToken: { idToken: "X", type: "Central", customData },
  });

  for (const version of ["2.0.1", "2.1"] as const) {
    it(`validates every registered customData object in ${version}`, () => {
      const validator = validatorOf(version, { customData: [acme] });
      const request = (payload: object) => validator.validate("Authorize", "request", payload);
      expect(request(authorize({ vendorId: "acme", level: 2 })).ok).toBe(true);
      expect(pointers(request(authorize({ vendorId: "acme", level: 9 })))).toEqual([
        "maximum /idToken/customData/level",
      ]);
      expect(pointers(request({ ...authorize({ vendorId: "acme" }), customData: {} }))).toEqual([
        "required /customData",
      ]);
      // An unregistered vendorId: the normative schema only.
      expect(request(authorize({ vendorId: "other", level: SECRET })).ok).toBe(true);
    });
  }

  it("reaches customData in free-form data with escaped pointers", () => {
    const validator = validatorOf("2.0.1", { customData: [acme] });
    const payload = { vendorId: "v", data: { "a/b~": [{ customData: { vendorId: "acme" } }] } };
    expect(pointers(validator.validate("DataTransfer", "request", payload))).toEqual([
      "required /data/a~1b~0/0/customData",
    ]);
  });

  it("bounds the walk by maxDepth", () => {
    const nested = (depth: number): object => (depth === 0 ? {} : { next: nested(depth - 1) });
    const deep = (limits?: { maxDepth: number }, depth = 1) =>
      validatorOf("2.0.1", { customData: [acme] }, limits).validate(
        "Authorize",
        "request",
        authorize({ vendorId: "acme", level: 1, deep: nested(depth) }),
      );
    // idToken (1) / customData (2) / deep (3) / next (4)
    expect(deep({ maxDepth: 4 }).ok).toBe(true);
    expect(failureOf(deep({ maxDepth: 3 })).diagnostics).toEqual([
      {
        instancePath: "/idToken/customData/deep/next",
        keyword: "maxDepth",
        category: "limit",
        code: "GenericError",
      },
    ]);
    // The default bound is the engine's: 64.
    expect(deep(undefined, 61).ok).toBe(true);
    expect(pointers(deep(undefined, 62))).toEqual([
      `maxDepth /idToken/customData/deep${"/next".repeat(62)}`,
    ]);
  });

  it("is refused for OCPP 1.6, which has no customData", () => {
    expect(() => validatorOf("1.6", { customData: [acme] })).toThrow(
      new TypeError("OCPP 1.6 has no CustomData"),
    );
  });

  describe.each(["1.2", "1.5", "1.6"] as const)("OCPP %s, which has no CustomData", (version) => {
    it.each([
      ["a registration", [acme]],
      ["an empty registry", []],
      ["a null registry", null],
    ])("refuses %s", (_, customData) => {
      expect(() => validatorOf(version, { customData })).toThrow(
        new TypeError(`OCPP ${version} has no CustomData`),
      );
    });

    it("accepts an undefined registry, like an absent one", () => {
      expect(validatorOf(version, { customData: undefined }).version).toBe(version);
    });
  });

  it.each(["2.0.1", "2.1"] as const)("is accepted for OCPP %s", (version) => {
    expect(validatorOf(version, { customData: [acme] }).version).toBe(version);
  });

  it("is refused for a version that is not known to have CustomData", () => {
    expect(() =>
      compileExtensions("9.9" as Version, createSchemaCompiler(), { customData: [acme] }),
    ).toThrow(new TypeError("OCPP 9.9 has no CustomData"));
  });

  it("refuses the same vendorId registered twice", () => {
    expect(() => validatorOf("2.1", { customData: [acme, acme] })).toThrow(
      /CustomData vendorId "acme" is registered twice/,
    );
  });
});

describe("shared maxIssues budget of the registries", () => {
  const level = objectSchema({ vendorId: { type: "string" }, level: { maximum: 5 } }, ["level"]);
  const acme = defineCustomData({ vendorId: "acme", schema: level });
  const invalidCustomData = (count: number) =>
    Array.from({ length: count }, () => ({ customData: { vendorId: "acme" } }));
  // The engine's marker for dropped issues, as a normative overflow reports it.
  const marker = {
    instancePath: "",
    keyword: "maxIssues",
    category: "limit",
    code: "GenericError",
  };

  for (const maxIssues of [undefined, 7, 1]) {
    it(`caps 5,000 invalid customData objects at maxIssues ${maxIssues ?? "100 (default)"}`, () => {
      const limit = maxIssues ?? 100;
      const validator = validatorOf(
        "2.0.1",
        { customData: [acme] },
        maxIssues === undefined ? undefined : { maxIssues },
      );
      const failure = failureOf(
        validator.validate("DataTransfer", "request", {
          vendorId: "v",
          data: invalidCustomData(5000),
        }),
      );
      expect(failure.diagnostics).toHaveLength(limit + 1);
      expect(failure.diagnostics.slice(0, limit).map(({ keyword }) => keyword)).toEqual(
        Array.from({ length: limit }, () => "required"),
      );
      expect(failure.diagnostics.at(-1)).toEqual(marker);
    });
  }

  it("stops running CustomData validators once the budget is spent", () => {
    const spy = vi.fn<SchemaValidator>(() => ({
      ok: false,
      error: [
        { instancePath: "/level", schemaPath: "#/required", keyword: "required", params: {} },
      ],
    }));
    const issues = customDataIssues(invalidCustomData(5000), new Map([["acme", spy]]), 64, 3);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(4);
    expect(issues).toEqual([
      { instancePath: "/0/customData/level", keyword: "required" },
      { instancePath: "/1/customData/level", keyword: "required" },
      { instancePath: "/2/customData/level", keyword: "required" },
      { instancePath: "", keyword: "maxIssues" },
    ]);
  });

  describe("with DataTransfer data", () => {
    const pair = defineDataTransfer({
      vendorId: "v",
      request: objectSchema({ a: { type: "integer" }, b: { type: "integer" } }),
    });
    const request = (limits: { maxIssues: number }, count = 2) =>
      validatorOf("2.0.1", { dataTransfer: [pair], customData: [acme] }, limits).validate(
        "DataTransfer",
        "request",
        { vendorId: "v", data: { a: "x", b: "x", items: invalidCustomData(count) } },
      );

    it("spends the budget on data first, then on customData", () => {
      expect(pointers(request({ maxIssues: 3 }))).toEqual([
        "type /data/a",
        "type /data/b",
        "required /data/items/0/customData",
        "maxIssues ",
      ]);
      expect(pointers(request({ maxIssues: 2 }))).toEqual([
        "type /data/a",
        "type /data/b",
        "maxIssues ",
      ]);
    });

    it("absorbs the data validator's own marker into one root marker", () => {
      expect(pointers(request({ maxIssues: 1 }))).toEqual(["type /data/a", "maxIssues "]);
    });

    it("adds no marker when nothing is dropped", () => {
      const all = [
        "type /data/a",
        "type /data/b",
        "required /data/items/0/customData",
        "required /data/items/1/customData",
      ];
      expect(pointers(request({ maxIssues: 4 }))).toEqual(all);
      expect(pointers(request({ maxIssues: 100 }))).toEqual(all);
    });
  });
});

describe("registry diagnostics", () => {
  it("carry no instance value", () => {
    const validator = validatorOf("2.0.1", {
      actions: [heartbeatPlus],
      dataTransfer: [{ vendorId: "acme", request: objectSchema({ s: { enum: ["a"] } }) }],
      customData: [{ vendorId: "acme", schema: objectSchema({ s: { maxLength: 1 } }) }],
    });
    const failures = [
      validator.validate("HeartbeatPlus", "request", { seq: SECRET }),
      validator.validate("DataTransfer", "request", { vendorId: "acme", data: { s: SECRET } }),
      validator.validate("Authorize", "request", {
        idToken: { idToken: "X", type: "Central", customData: { vendorId: "acme", s: SECRET } },
      }),
    ].map(failureOf);
    expect(failures.map((failure) => failure.code)).toEqual([
      "TypeConstraintViolation",
      "PropertyConstraintViolation",
      "PropertyConstraintViolation",
    ]);
    expect(JSON.stringify(failures)).not.toContain(SECRET);
    for (const failure of failures) {
      expect(new ValidationError(failure).message).not.toContain(SECRET);
    }
  });
});

describe("CustomDataType in the vendored 2.x schemas", () => {
  /** Pointers of every `$ref` to CustomDataType in `node`. */
  const references = (node: unknown, path: readonly string[]): string[] => {
    if (typeof node !== "object" || node === null) {
      return [];
    }
    return Object.entries(node).flatMap(([key, child]) =>
      key === "$ref" && child === "#/definitions/CustomDataType"
        ? [path.join("/")]
        : references(child, [...path, key]),
    );
  };

  it("is referenced only under a property named customData", () => {
    const found = [v201, v21].flatMap((set) =>
      (["request", "response", "send"] as const).flatMap((kind) =>
        Object.values<JsonSchemaDocument>(set[kind]).flatMap((schema) => references(schema, [])),
      ),
    );
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((path) => !/(^|\/)properties\/customData$/.test(path))).toEqual([]);
  });
});

describe("authorizeAction with extensions", () => {
  const extensions = { actions: [heartbeatPlus] };

  it("honours the routes of a registered action", () => {
    const input = { action: "HeartbeatPlus", sender: "station", receiver: "csms" } as const;
    for (const version of versions) {
      expect(authorizeAction({ version, frame: "call", ...input }, { extensions })).toEqual({
        ok: true,
        value: undefined,
      });
      expect(authorizeAction({ version, frame: "call", ...input })).toMatchObject({
        error: { reason: "unknown-action" },
      });
    }
    expect(
      authorizeAction(
        { version: "2.0.1", frame: "call", ...input, sender: "csms", receiver: "station" },
        { extensions },
      ),
    ).toMatchObject({ error: { reason: "direction-not-allowed", code: "NotSupported" } });
    expect(
      authorizeAction({ version: "2.1", frame: "send", ...input }, { extensions }),
    ).toMatchObject({ error: { reason: "wrong-frame" } });
  });

  it("refuses a registered action on SOAP, whatever its direction", () => {
    const input = { action: "HeartbeatPlus", frame: "call", binding: "soap" } as const;
    for (const version of ["1.2", "1.5", "1.6"] as const) {
      for (const [sender, receiver] of [
        ["station", "csms"],
        ["csms", "station"],
      ] as const) {
        expect(
          authorizeAction({ version, ...input, sender, receiver }, { extensions }),
        ).toMatchObject({ error: { reason: "binding-not-supported", code: "NotSupported" } });
        expect(authorizeAction({ version, ...input, sender, receiver })).toMatchObject({
          error: { reason: "unknown-action" },
        });
      }
    }
  });

  it("checks the descriptors without copying or freezing them", () => {
    const clone = vi.spyOn(globalThis, "structuredClone");
    try {
      const descriptor = {
        action: "HeartbeatPlus",
        request: objectSchema({}),
        response: objectSchema({}),
        routes: [{ sender: "station", receiver: "csms" }],
      };
      const input = {
        version: "2.0.1",
        action: "HeartbeatPlus",
        frame: "call",
        sender: "station",
        receiver: "csms",
      } as const;
      const actions = [descriptor] as never;
      expect(authorizeAction(input, { extensions: { actions } }).ok).toBe(true);
      expect(clone).not.toHaveBeenCalled();
      expect(Object.isFrozen(descriptor)).toBe(false);
      expect(Object.isFrozen(descriptor.routes)).toBe(false);
      // The shape is still checked.
      for (const broken of [{ routes: [] }, { request: "x" }]) {
        expect(() =>
          authorizeAction(input, {
            extensions: { actions: [{ ...descriptor, ...broken }] as never },
          }),
        ).toThrow(TypeError);
      }
      expect(() =>
        authorizeAction(input, { extensions: { actions: [descriptor, descriptor] as never } }),
      ).toThrow(/registered twice/);
    } finally {
      clone.mockRestore();
    }
  });

  it("keeps DataTransfer an unknown action of OCPP 1.2, unless registered", () => {
    const input = {
      version: "1.2",
      action: "DataTransfer",
      frame: "call",
      sender: "station",
      receiver: "csms",
    } as const;
    expect(authorizeAction(input)).toMatchObject({
      ok: false,
      error: { reason: "unknown-action", code: "NotImplemented" },
    });
    const actions = [{ ...heartbeatPlus, action: "DataTransfer" }];
    expect(authorizeAction(input, { extensions: { actions } }).ok).toBe(true);
    expect(authorizeAction({ ...input, version: "1.5" }).ok).toBe(true);
  });

  it("refuses a registered catalog action", () => {
    expect(() =>
      authorizeAction(
        { version: "1.6", action: "Reset", frame: "call", sender: "csms", receiver: "station" },
        { extensions: { actions: [{ ...heartbeatPlus, action: "Reset" }] } },
      ),
    ).toThrow(TypeError);
  });
});

describe("registry independence", () => {
  const limited = (maximum: number) =>
    objectSchema({ vendorId: { type: "string" }, level: { maximum } });
  const payload = {
    idToken: { idToken: "X", type: "Central", customData: { vendorId: "acme", level: 4 } },
  };

  it("gives two validators of one version their own registries", () => {
    const strict = validatorOf("2.1", { customData: [{ vendorId: "acme", schema: limited(3) }] });
    const loose = validatorOf("2.1", { customData: [{ vendorId: "acme", schema: limited(5) }] });
    const plain = validatorOf("2.1", {});
    expect(strict.validate("Authorize", "request", payload).ok).toBe(false);
    expect(loose.validate("Authorize", "request", payload).ok).toBe(true);
    expect(plain.validate("Authorize", "request", payload).ok).toBe(true);
  });

  it("ignores changes to the caller's objects after creation", () => {
    const schema = limited(5) as {
      properties: { level: { maximum: number } };
      required: string[];
    };
    const customData = [{ vendorId: "acme", schema }];
    const actions: object[] = [];
    const validator = validatorOf("2.1", { customData, actions });
    schema.properties.level.maximum = 3;
    // The engine keeps `required` by reference: only a copy isolates it.
    schema.required.push("absent");
    customData.push({ vendorId: "other", schema });
    customData[0]!.vendorId = "renamed";
    actions.push(heartbeatPlus);
    expect(validator.validate("Authorize", "request", payload).ok).toBe(true);
    expect(validator.validate("HeartbeatPlus", "request", { seq: 1 }).ok).toBe(false);
  });

  it("freezes descriptors and validators", () => {
    const transfer = defineDataTransfer({ vendorId: "acme", request: limited(1) });
    for (const value of [heartbeatPlus, heartbeatPlus.routes[0], heartbeatPlus.request, transfer]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(Object.isFrozen(validatorOf("2.0.1", { dataTransfer: [transfer] }))).toBe(true);
  });

  it("names the missing property in its diagnostic, and the extra one internally only", () => {
    const [validator, lookup] = lookingUp("2.0.1", {});
    const { diagnostics } = failureOf(validator.validate("Reset", "request", { kind: "Hard" }));
    // Own keys, symbols and non-enumerables included.
    expect(diagnostics.map((found) => Reflect.ownKeys(found))).toEqual([
      ["instancePath", "keyword", "missingProperty", "category", "code"],
      ["instancePath", "keyword", "category", "code"],
    ]);
    expect(diagnostics.map(({ missingProperty }) => missingProperty)).toEqual(["type", undefined]);
    expect(
      withNamedProperties(lookup, diagnostics).map(({ keyword, property }) => [keyword, property]),
    ).toEqual([
      ["required", "type"],
      ["additionalProperties", "kind"],
    ]);
    // A copy, such as the one an event carries, names none; nor does another validator.
    expect(withNamedProperties(lookup, structuredClone(diagnostics))).toEqual(diagnostics);
    const [, other] = lookingUp("2.0.1", {});
    expect(withNamedProperties(other, diagnostics)).toEqual(diagnostics);
    // The validator carries no lookup: its holder cannot name a property either.
    expect(Reflect.ownKeys(validator)).toEqual(["version", "validate", "safeParse", "parse"]);
    expect(Reflect.ownKeys(validatorOf("2.0.1", {}))).toEqual(Reflect.ownKeys(validator));
  });

  it("finds no property until a validator is created from the options", () => {
    const [options, lookup] = withPropertyLookup({
      version: "2.0.1" as Version,
      schemas: sets["2.0.1"] as VersionSchemas<Version>,
      extensions: {} as ValidationExtensions,
    });
    const [first] = failureOf(
      validatorOf("2.0.1", {}).validate("Reset", "request", { kind: "Hard" }),
    ).diagnostics;
    expect(lookup(first!)).toBeUndefined();
    const validator = createValidator(options);
    const [own] = failureOf(validator.validate("Reset", "request", { kind: "Hard" })).diagnostics;
    expect(lookup(own!)).toBe("type");
  });

  it("keeps no module-level state in src/validation", () => {
    const folder = new URL("../src/validation/", import.meta.url);
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".ts"),
    );
    expect(files).toContain("extensions.ts");
    const state = files.flatMap((file) =>
      readFileSync(new URL(file, folder), "utf8")
        .split("\n")
        .filter((line) =>
          /^(export )?(let|var) |^(export )?const \w+.*= new (Weak)?(Map|Set)\b/.test(line),
        )
        .map((line) => `${file}: ${line}`),
    );
    expect(state).toEqual([]);
  });
});
