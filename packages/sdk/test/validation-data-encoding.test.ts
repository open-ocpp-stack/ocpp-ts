import { describe, expect, it } from "vite-plus/test";

import type { Result, Version } from "../src/model/index.js";
import { ValidationError, createValidator, defineDataTransfer } from "../src/validation/index.js";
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
const $schema = "http://json-schema.org/draft-06/schema#";
const sets = { "1.2": v12, "1.5": v15, "1.6": v16, "2.0.1": v201, "2.1": v21 } as const;

/** Builds a validator; the extension input bypasses the per-version typing on purpose. */
const validatorOf = (
  version: Version,
  dataTransfer: unknown,
  limits?: { maxDepth?: number; maxIssues?: number },
) =>
  createValidator({
    version,
    schemas: sets[version] as VersionSchemas<Version>,
    extensions: { dataTransfer } as ValidationExtensions,
    ...(limits === undefined ? {} : { limits }),
  });

const level: JsonSchemaDocument = {
  $schema,
  type: "object",
  properties: { level: { type: "integer", maximum: 5 } },
  required: ["level"],
};
const free: JsonSchemaDocument = { $schema };
const keys = { vendorId: "acme", messageId: "Level" };
const json = (schemas: object = { request: level, response: level }) =>
  defineDataTransfer({ ...keys, dataEncoding: "json", ...schemas });

/** Validates 1.6 `data` against one schema, with the keys of the registration. */
const check = (
  data: unknown,
  schema: JsonSchemaDocument = level,
  limits?: { maxDepth?: number; maxIssues?: number },
) =>
  validatorOf("1.6", [json({ request: schema })], limits).safeParse("DataTransfer", "request", {
    ...keys,
    data,
  });
type AnyResult = Result<unknown, ValidationFailure<Version>>;
const diagnosticsOf = (result: AnyResult) => (result.ok ? [] : result.error.diagnostics);
const pointers = (result: AnyResult) =>
  diagnosticsOf(result).map(({ instancePath, keyword }) => `${keyword} ${instancePath}`);
const parseFailure = {
  instancePath: "/data",
  keyword: "dataEncoding",
  category: "value",
  code: "PropertyConstraintViolation",
};

describe("dataEncoding json on OCPP 1.6", () => {
  it("validates the decoded value of a request and returns it next to the payload", () => {
    const validator = validatorOf("1.6", [json()]);
    const text = ' {"level" : 2, "level" : 3} ';
    const payload = Object.freeze({ ...keys, data: text });
    const result = validator.safeParse("DataTransfer", "request", payload);
    expect(result).toEqual({ ok: true, value: payload, decodedData: { level: 3 } });
    expect(result.ok && result.value).toBe(payload);
    expect(payload.data).toBe(text);
    expect(validator.validate("DataTransfer", "request", payload)).toEqual({
      ok: true,
      value: undefined,
      decodedData: { level: 3 },
    });
    expect(validator.parse("DataTransfer", "request", payload)).toBe(payload);
  });

  it("validates the decoded value of a response with the keys passed by the caller", () => {
    const validator = validatorOf("1.6", [json()]);
    const response = (data: string, context?: object) =>
      validator.safeParse("DataTransfer", "response", { status: "Accepted", data }, context);
    const context = { dataTransfer: keys };
    expect(response('{"level":2}', context)).toEqual({
      ok: true,
      value: { status: "Accepted", data: '{"level":2}' },
      decodedData: { level: 2 },
    });
    expect(pointers(response('{"level":9}', context))).toEqual(["maximum /data/level"]);
    expect(diagnosticsOf(response("{", context))).toEqual([parseFailure]);
    // Without the keys, only the normative schema applies.
    expect(response("{")).toEqual({ ok: true, value: { status: "Accepted", data: "{" } });
  });

  it("reports schema failures under /data with their usual codes", () => {
    const result = check('{"level":9}');
    expect(result.ok ? undefined : result.error).toEqual({
      version: "1.6",
      action: "DataTransfer",
      kind: "request",
      code: "PropertyConstraintViolation",
      diagnostics: [
        {
          instancePath: "/data/level",
          keyword: "maximum",
          limit: 5,
          category: "value",
          code: "PropertyConstraintViolation",
        },
      ],
    });
    expect(diagnosticsOf(check("{}"))).toEqual([
      {
        instancePath: "/data",
        keyword: "required",
        missingProperty: "level",
        category: "occurrence",
        code: "OccurenceConstraintViolation",
      },
    ]);
  });

  it.each([
    ["the empty string", ""],
    ["blanks", "  "],
    ["plain text", "level=2"],
    ["a truncated object", '{"level":2'],
    ["trailing text", '{"level":2} x'],
    ["a byte order mark", '﻿{"level":2}'],
    ["a JavaScript literal", "{level:2}"],
    ["NaN", "NaN"],
    ["a leading zero", "02"],
  ])("refuses %s as undecodable", (_label, data) => {
    for (const schema of [level, free]) {
      expect(diagnosticsOf(check(data, schema))).toEqual([parseFailure]);
    }
  });

  it.each([
    ['"2"', "2"],
    ["2", 2],
    ["true", true],
    ["null", null],
    ["[]", []],
  ])("decodes the JSON text %s, which need not be an object", (data, decodedData) => {
    expect(check(data, free)).toEqual({ ok: true, value: { ...keys, data }, decodedData });
    expect(pointers(check(data))).toEqual(["type /data"]);
  });

  it("leaves absent data unchecked unless it is required", () => {
    const validate = (registration: object) =>
      validatorOf("1.6", [registration]).validate("DataTransfer", "request", keys);
    expect(validate(json())).toEqual({ ok: true, value: undefined });
    const required = validate(json({ request: level, required: true }));
    expect(pointers(required)).toEqual(["required "]);
  });

  it("requires data by direction and response status as without decoding", () => {
    const results = (required: unknown, status: string) => {
      const validator = validatorOf("1.6", [json({ request: level, response: level, required })]);
      return [
        validator.validate("DataTransfer", "request", keys).ok,
        validator.validate("DataTransfer", "response", { status }, { dataTransfer: keys }).ok,
      ];
    };
    // OCPP 1.6 core §4.3: data is a vendor agreement with Accepted or Rejected only.
    expect(results(true, "UnknownVendorId")).toEqual([false, true]);
    expect(results(true, "UnknownMessageId")).toEqual([false, true]);
    expect(results(true, "Accepted")).toEqual([false, false]);
    expect(results(true, "Rejected")).toEqual([false, false]);
    expect(results({ request: true }, "Accepted")).toEqual([false, true]);
    expect(results({ response: true }, "Rejected")).toEqual([true, false]);
    expect(results({ response: true }, "UnknownVendorId")).toEqual([true, true]);
  });

  it("refuses the data of an UnknownVendorId response without decoding it", () => {
    const validator = validatorOf("1.6", [json()]);
    const result = validator.validate(
      "DataTransfer",
      "response",
      { status: "UnknownVendorId", data: "{not json" },
      { dataTransfer: keys },
    );
    expect(pointers(result)).toEqual(["not /data"]);
  });

  it("refuses non-string data before decoding it", () => {
    expect(pointers(check({ level: 2 }))).toEqual(["type /data"]);
  });

  it("decodes only the keys and kinds registered with it", () => {
    const validator = validatorOf("1.6", [
      json({ request: level }),
      defineDataTransfer({ vendorId: "acme", request: { $schema, maxLength: 3 } }),
      defineDataTransfer({ ...keys, vendorId: "plain" }),
    ]);
    const request = (payload: object) => validator.validate("DataTransfer", "request", payload);
    const ok = { ok: true, value: undefined };
    expect(request({ ...keys, data: '{"level":1}' })).toEqual({ ...ok, decodedData: { level: 1 } });
    // The same vendor without messageId, another messageId, other vendors.
    expect(request({ vendorId: "acme", data: "{x" })).toEqual(ok);
    expect(request({ vendorId: "acme", messageId: "Other", data: "{" })).toEqual(ok);
    expect(request({ ...keys, vendorId: "plain", data: "{" })).toEqual(ok);
    expect(request({ ...keys, vendorId: "other", data: "{" })).toEqual(ok);
    // No response schema: the response data stays the text it is.
    expect(
      validator.validate(
        "DataTransfer",
        "response",
        { status: "Accepted", data: "{" },
        { dataTransfer: keys },
      ),
    ).toEqual(ok);
    // Another action has no data to decode.
    expect(validator.validate("Heartbeat", "request", {})).toEqual(ok);
  });

  it("keeps the results of a registration without the option", () => {
    const registration = defineDataTransfer({ ...keys, request: { $schema, maxLength: 12 } });
    const payload = { ...keys, data: '{"level":2}' };
    for (const entry of [registration, { ...registration, dataEncoding: undefined }]) {
      const validator = validatorOf("1.6", [entry]);
      const result = validator.safeParse("DataTransfer", "request", payload);
      expect(result).toEqual({ ok: true, value: payload });
      expect(Object.keys(result)).toEqual(["ok", "value"]);
      expect(Object.keys(validator.validate("DataTransfer", "request", payload))).toEqual([
        "ok",
        "value",
      ]);
      expect(
        pointers(validator.safeParse("DataTransfer", "request", { ...keys, data: "{".repeat(13) })),
      ).toEqual(["maxLength /data"]);
    }
  });

  it("puts no value of data in a failure", () => {
    const failures = [check(SECRET), check(`{"level":"${SECRET}"}`)];
    for (const result of failures) {
      const failure = result.ok ? undefined : result.error;
      expect(failure).toBeDefined();
      expect(JSON.stringify(failure)).not.toContain(SECRET);
      expect(new ValidationError(failure!).message).not.toContain(SECRET);
    }
  });
});

describe("dataEncoding json on hostile data", () => {
  it("decodes __proto__ as an ordinary key", () => {
    const closed = { ...level, additionalProperties: false } as JsonSchemaDocument;
    const data = '{"level":1,"__proto__":{"admin":true}}';
    expect(pointers(check(data, closed))).toEqual(["additionalProperties /data"]);
    // An own key of the decoded value, never its prototype.
    const result = check(data);
    const decoded = (result as { decodedData?: object }).decodedData!;
    expect(Object.keys(decoded)).toEqual(["level", "__proto__"]);
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect((decoded as { admin?: boolean }).admin).toBeUndefined();
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
    // A prototype cannot provide a required property.
    expect(pointers(check('{"__proto__":{"level":1}}'))).toEqual(["required /data"]);
  });

  it("keeps the last of duplicate keys, like the codec", () => {
    expect(pointers(check('{"level":2,"level":9}'))).toEqual(["maximum /data/level"]);
    expect(check('{"level":9,"level":2}')).toMatchObject({ decodedData: { level: 2 } });
  });

  it("checks huge numbers as the doubles JSON.parse returns", () => {
    const number = { $schema, type: "number" };
    expect(pointers(check("1e400", number))).toEqual(["type /data"]);
    const result = check("12345678901234567890", number);
    expect(result).toMatchObject({
      value: { data: "12345678901234567890" },
      decodedData: Number("12345678901234567890"),
    });
  });

  const nested = (depth: number) => "[".repeat(depth) + "]".repeat(depth);
  /** The root is level 0: `depth` arrays reach level `depth - 1`. */
  const pathTo = (depth: number) => `/data${"/0".repeat(depth)}`;

  it("bounds the decoded value by maxDepth, where no schema describes it too", () => {
    expect(check(nested(3), free, { maxDepth: 2 }).ok).toBe(true);
    const deep = check(nested(4), free, { maxDepth: 2 });
    expect(diagnosticsOf(deep)).toEqual([
      {
        instancePath: pathTo(3),
        keyword: "maxDepth",
        category: "limit",
        code: "GenericError",
      },
    ]);
    // Only the first object or array that is too deep, in document order.
    const siblings = '{"a":1,"b/c":[{}],"d":[[]]}';
    expect(pointers(check(siblings, free, { maxDepth: 1 }))).toEqual(["maxDepth /data/b~1c/0"]);
    // The default bound, and a scalar at the last level.
    expect(check(nested(65), free).ok).toBe(true);
    expect(pointers(check(nested(66), free))).toEqual([`maxDepth ${pathTo(65)}`]);
    expect(check("[[1]]", free, { maxDepth: 1 }).ok).toBe(true);
  });

  it("reports a too deep value once, when its schema describes that depth", () => {
    const recursive = {
      $schema,
      definitions: { list: { type: "array", items: { $ref: "#/definitions/list" } } },
      $ref: "#/definitions/list",
    };
    expect(pointers(check(nested(4), recursive, { maxDepth: 2 }))).toEqual([
      `maxDepth ${pathTo(3)}`,
    ]);
  });

  it("never throws on a text nested beyond any call stack", () => {
    // Whether the runtime refuses the text or the bound does, the result is a failure.
    const [diagnostic] = diagnosticsOf(check(nested(200_000), free));
    expect(["dataEncoding", "maxDepth"]).toContain(diagnostic?.keyword);
    expect(check(nested(200_000), free, { maxDepth: 1_000_000 })).toBeDefined();
    expect(diagnosticsOf(check("[".repeat(200_000), free))).toEqual([parseFailure]);
  });

  it("bounds the diagnostics by maxIssues", () => {
    const list = { $schema, type: "array", items: { type: "integer" } };
    expect(pointers(check('["a","b","c"]', list, { maxIssues: 2 }))).toEqual([
      "type /data/0",
      "type /data/1",
      "maxIssues ",
    ]);
    expect(pointers(check("{", list, { maxIssues: 1 }))).toEqual(["dataEncoding /data"]);
    expect(pointers(check(nested(3), free, { maxDepth: 1, maxIssues: 1 }))).toEqual([
      `maxDepth ${pathTo(2)}`,
    ]);
  });
});

describe("dataEncoding elsewhere", () => {
  it.each(["1.5", "2.0.1", "2.1"] as const)("is refused on %s", (version) => {
    expect(() => validatorOf(version, [json()])).toThrow(
      new TypeError(
        `DataTransfer vendorId "acme" messageId "Level" dataEncoding is for OCPP 1.6, not OCPP ${version}`,
      ),
    );
    // Absent or undefined, it changes nothing.
    const plain = { ...keys, request: level, dataEncoding: undefined };
    expect(validatorOf(version, [plain]).version).toBe(version);
  });

  it("is refused on 1.2, which has no DataTransfer", () => {
    expect(() => validatorOf("1.2", [json()])).toThrow(
      new TypeError("OCPP 1.2 has no DataTransfer"),
    );
  });

  it.each(["JSON", "xml", "", true, null, {}])("refuses the encoding %j", (dataEncoding) => {
    const message = 'DataTransfer registration dataEncoding must be "json"';
    expect(() => defineDataTransfer({ ...keys, dataEncoding } as never)).toThrow(
      new TypeError(message),
    );
    expect(() => validatorOf("1.6", [{ ...keys, dataEncoding }])).toThrow(new TypeError(message));
  });

  it("is kept by defineDataTransfer, frozen", () => {
    const registration = json();
    expect(registration.dataEncoding).toBe("json");
    expect(Object.isFrozen(registration)).toBe(true);
  });
});
