// Specification divergence rules of OCPP 1.2 and 1.5 (ADR 0008): the
// `specificationDivergences` option, its three levels and their bounds.
import { describe, expect, it } from "vite-plus/test";

import type { Version } from "../src/model/index.js";
import { createValidator, defineAction, defineDataTransfer } from "../src/validation/index.js";
import type {
  SpecificationDivergence,
  ValidationContext,
  ValidationExtensions,
} from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";
import { divergenceCases, lengthCases, minimumCases } from "./divergence-cases.js";
import type { DivergenceCase } from "./divergence-cases.js";
import { payloadsOf } from "./legacy-payloads.js";

const sets = { "1.2": v12, "1.5": v15, "1.6": v16, "2.0.1": v201, "2.1": v21 } as const;
const levels = ["ignore", "warn", "block"] as const;
const draft04 = "http://json-schema.org/draft-04/schema#";
const spec12 = "OCPP 1.2/OCPP 1.2 specification.pdf.pdf";
const spec15 = "OCPP 1.5/OCPP 1.5 Specification.pdf";

/** The part of every validator these tests use; results are compared at runtime. */
interface AnyValidator {
  validate(action: string, kind: string, payload: unknown, context?: ValidationContext): unknown;
  safeParse(action: string, kind: string, payload: unknown, context?: ValidationContext): unknown;
  parse(action: string, kind: string, payload: unknown, context?: ValidationContext): unknown;
}
interface AnyOptions {
  readonly specificationDivergences?: unknown;
  readonly limits?: { readonly maxIssues?: number };
  readonly extensions?: ValidationExtensions;
  readonly schemas?: object;
  readonly formats?: "check" | "ignore";
}
/** Untyped on purpose: the runtime checks must hold without the compiler. */
const validatorOf = (version: Version, options: AnyOptions = {}): AnyValidator =>
  createValidator({ version, schemas: sets[version], ...options } as never) as never;

const route = { sender: "station", receiver: "csms" } as const;
const long = (length: number, marker = "MARK") => marker.padEnd(length, "x");
const warning = (rule: string, instancePath: string, section: string) => ({
  rule,
  instancePath,
  keyword: "maxLength",
  category: "value",
  source: { document: spec15, section },
});
const broken = (instancePath: string, limit: number, rule?: string) => ({
  instancePath,
  keyword: "maxLength",
  limit,
  category: "value",
  code: "PropertyConstraintViolation",
  ...(rule !== undefined && { rule }),
});
const cut = { instancePath: "", keyword: "maxIssues", category: "limit", code: "GenericError" };

describe("the specificationDivergences option", () => {
  describe.each(["1.2", "1.5"] as const)("on OCPP %s", (version) => {
    it.each(levels)("accepts %s", (level) => {
      expect(validatorOf(version, { specificationDivergences: level })).toBeDefined();
    });

    it.each([null, "strict", "WARN", "", "__proto__", true, false, 0, {}, ["warn"]])(
      "refuses %j",
      (level) => {
        expect(() => validatorOf(version, { specificationDivergences: level })).toThrow(
          new TypeError('specificationDivergences must be "ignore", "warn" or "block"'),
        );
      },
    );
  });

  describe.each(["1.6", "2.0.1", "2.1"] as const)("on OCPP %s", (version) => {
    // The other version's set has rules: the version decides, not the set.
    const withRules = { ...sets[version], divergences: v15.divergences };

    it.each([...levels, null, "strict", false])("refuses %j", (level) => {
      for (const schemas of [sets[version], withRules]) {
        expect(() => validatorOf(version, { schemas, specificationDivergences: level })).toThrow(
          new TypeError(`OCPP ${version} has no specification divergences`),
        );
      }
    });

    it("accepts undefined, and changes no result", () => {
      const before = validatorOf(version);
      const after = validatorOf(version, { specificationDivergences: undefined });
      const ignored = validatorOf(version, { schemas: withRules });
      for (const payload of [{ vendorId: "acme" }, { vendorId: long(256) }, {}, null]) {
        const result = before.validate("DataTransfer", "request", payload);
        expect(after.validate("DataTransfer", "request", payload)).toStrictEqual(result);
        expect(ignored.validate("DataTransfer", "request", payload)).toStrictEqual(result);
      }
      const accepted = { vendorId: "acme" };
      expect(after.validate("DataTransfer", "request", accepted)).toStrictEqual({
        ok: true,
        value: undefined,
      });
      expect(after.safeParse("DataTransfer", "request", accepted)).toStrictEqual({
        ok: true,
        value: accepted,
      });
      const code =
        version === "1.6" ? "OccurenceConstraintViolation" : "OccurrenceConstraintViolation";
      expect(after.validate("DataTransfer", "request", {})).toStrictEqual({
        ok: false,
        error: {
          version,
          action: "DataTransfer",
          kind: "request",
          code,
          diagnostics: [
            {
              instancePath: "",
              keyword: "required",
              missingProperty: "vendorId",
              category: "occurrence",
              code,
            },
          ],
        },
      });
    });
  });
});

describe("rule compilation", () => {
  /** A custom 1.5 set whose rules count the reads of their schema. */
  const counted = (action = "Heartbeat") => {
    let reads = 0;
    const schema = new Proxy(
      { properties: { key: { maxLength: 1 } } },
      {
        get: (target, key, receiver) => {
          reads += 1;
          return Reflect.get(target, key, receiver) as unknown;
        },
        ownKeys: (target) => {
          reads += 1;
          return Reflect.ownKeys(target);
        },
      },
    );
    const divergence: SpecificationDivergence = {
      id: "counted",
      action,
      kind: "request",
      source: { document: spec15, section: "0" },
      schema,
    };
    return { divergence, reads: () => reads };
  };

  it("is lazy, and happens once per validator", () => {
    const { divergence, reads } = counted();
    const validator = validatorOf("1.5", { schemas: { ...v15, divergences: [divergence] } });
    expect(reads()).toBe(0);
    validator.validate("Authorize", "request", { idTag: "A" });
    validator.validate("Heartbeat", "response", { currentTime: "2026-11-22T10:00:00Z" });
    expect(reads()).toBe(0);
    validator.validate("Heartbeat", "request", {});
    const once = reads();
    expect(once).toBeGreaterThan(0);
    validator.validate("Heartbeat", "request", {});
    expect(reads()).toBe(once);
  });

  it("never happens at ignore", () => {
    const { divergence, reads } = counted();
    const validator = validatorOf("1.5", {
      schemas: { ...v15, divergences: [divergence] },
      specificationDivergences: "ignore",
    });
    expect(validator.validate("Heartbeat", "request", {})).toEqual({ ok: true, value: undefined });
    expect(reads()).toBe(0);
  });

  it.each(["warn", "block"] as const)("stops at %s once an issue was dropped", (level) => {
    const { divergence, reads } = counted("GetConfiguration");
    const flooded = { ...divergence, schema: { properties: { key: { items: { maxLength: 1 } } } } };
    const validator = validatorOf("1.5", {
      schemas: { ...v15, divergences: [{ ...flooded, id: "flooded" }, divergence] },
      specificationDivergences: level,
      limits: { maxIssues: 1 },
    });
    const result = validator.validate("GetConfiguration", "request", { key: ["aa", "bb"] });
    expect(JSON.stringify(result)).toContain('"flooded"');
    expect(reads()).toBe(0);
  });

  it("gives extension schemas no default draft", () => {
    const schema = { type: "object" };
    const action = {
      action: "Vendor",
      request: schema,
      response: schema,
      routes: [route] as const,
    };
    for (const level of levels) {
      expect(() =>
        validatorOf("1.5", {
          specificationDivergences: level,
          extensions: { actions: [action] },
        }),
      ).toThrow(/Schema has no \$schema/);
      expect(() =>
        validatorOf("1.5", {
          specificationDivergences: level,
          extensions: { dataTransfer: [{ vendorId: "acme", request: schema }] },
        }),
      ).toThrow(/Schema has no \$schema/);
    }
  });

  it.each(levels)("finds no rule at %s in a set without divergences", (level) => {
    const { divergences, ...schemas } = v15;
    expect(divergences).toBeDefined();
    const validator = validatorOf("1.5", { schemas, specificationDivergences: level });
    const payload = { vendorId: long(256) };
    expect(validator.safeParse("DataTransfer", "request", payload)).toStrictEqual({
      ok: true,
      value: payload,
    });
  });
});

describe("the divergences of a hand-written schema set", () => {
  const rule = {
    id: "custom",
    action: "DataTransfer",
    kind: "request",
    source: { document: spec15, section: "6.17" },
    schema: { properties: { vendorId: { maxLength: 1 } } },
  };
  const { source } = rule;
  const payload = { vendorId: "ab" };
  const accepted = { ok: true, value: undefined };
  const validatorWith = (divergences: unknown, specificationDivergences?: string) =>
    validatorOf("1.5", { schemas: { ...v15, divergences }, specificationDivergences });
  // The format policy is the validator's, for the rules too (#476).
  it.each(["warn", "block"] as const)("follow the validator's formats at %s", (level) => {
    const dated = {
      ...rule,
      id: "dated",
      schema: { properties: { messageId: { format: "date-time" } } },
    };
    const request = { vendorId: "acme", messageId: "later" };
    const of = (formats: "check" | "ignore") =>
      validatorOf("1.5", {
        schemas: { ...v15, divergences: [dated] },
        specificationDivergences: level,
        formats,
      }).validate("DataTransfer", "request", request);
    const broken = { instancePath: "/messageId", keyword: "format", category: "type" };
    expect(of("check")).toStrictEqual(
      level === "warn"
        ? { ...accepted, warnings: [{ rule: "dated", ...broken, source }] }
        : {
            ok: false,
            error: {
              version: "1.5",
              action: "DataTransfer",
              kind: "request",
              code: "TypeConstraintViolation",
              diagnostics: [
                {
                  ...broken,
                  expected: "date-time",
                  code: "TypeConstraintViolation",
                  rule: "dated",
                },
              ],
            },
          },
    );
    expect(of("ignore")).toStrictEqual(accepted);
  });

  const refused: [label: string, divergences: unknown, message: string][] = [
    ["null", null, "divergences must be an array"],
    ["a string", "MARK", "divergences must be an array"],
    ["an object", { 0: rule, length: 1 }, "divergences must be an array"],
    ["a null entry", [rule, null], "divergence 1 must be an object"],
    ["a string entry", ["MARK"], "divergence 0 must be an object"],
    ["an array entry", [[rule]], "divergence 0 must be an object"],
    ["a hole", Object.assign([], { 1: rule }), "divergence 0 must be an object"],
    ["no id", [{ ...rule, id: undefined }], "divergence 0 id must be a string"],
    ["an id that is not a string", [{ ...rule, id: 1 }], "divergence 0 id must be a string"],
    ["no action", [rule, { ...rule, action: undefined }], "divergence 1 action must be a string"],
    ["an action list", [{ ...rule, action: ["MARK"] }], "divergence 0 action must be a string"],
    [
      "no kind",
      [{ ...rule, kind: undefined }],
      'divergence 0 kind must be "request" or "response"',
    ],
    [
      "an unknown kind",
      [{ ...rule, kind: "MARK" }],
      'divergence 0 kind must be "request" or "response"',
    ],
    [
      "the send kind",
      [{ ...rule, kind: "send" }],
      'divergence 0 kind must be "request" or "response"',
    ],
    ["no source", [{ ...rule, source: undefined }], "divergence 0 source must be an object"],
    ["a null source", [{ ...rule, source: null }], "divergence 0 source must be an object"],
    ["a string source", [{ ...rule, source: "MARK" }], "divergence 0 source must be an object"],
    [
      "no source document",
      [{ ...rule, source: { section: "6.17" } }],
      "divergence 0 source document must be a string",
    ],
    [
      "a source section that is not a string",
      [{ ...rule, source: { ...source, section: 6.17 } }],
      "divergence 0 source section must be a string",
    ],
    ["no schema", [{ ...rule, schema: undefined }], "divergence 0 schema must be a schema"],
    ["a null schema", [{ ...rule, schema: null }], "divergence 0 schema must be a schema"],
    ["a string schema", [{ ...rule, schema: "MARK" }], "divergence 0 schema must be a schema"],
    ["an array schema", [{ ...rule, schema: [] }], "divergence 0 schema must be a schema"],
  ];

  describe.each(refused)("with %s", (_label, divergences, message) => {
    it.each(["warn", "block", undefined])("is refused at creation at %s", (level) => {
      expect(() => validatorWith(divergences, level)).toThrow(
        new TypeError(`Specification ${message}`),
      );
    });

    it("is not read at ignore", () => {
      const validator = validatorWith(divergences, "ignore");
      expect(validator.validate("DataTransfer", "request", payload)).toStrictEqual(accepted);
    });

    it("is not read on OCPP 1.6", () => {
      expect(validatorOf("1.6", { schemas: { ...v16, divergences } })).toBeDefined();
    });
  });

  it("is not touched at ignore", () => {
    const schemas = Object.defineProperty({ ...v15 }, "divergences", {
      get: () => {
        throw new Error("read");
      },
    });
    const options = { schemas, specificationDivergences: "ignore" };
    expect(() => validatorOf("1.5", options)).not.toThrow();
  });

  it.each([undefined, []])("can be %j", (divergences) => {
    for (const level of levels) {
      const validator = validatorWith(divergences, level);
      expect(validator.validate("DataTransfer", "request", payload)).toStrictEqual(accepted);
    }
  });

  it("is copied at creation: later changes have no effect", () => {
    const mutable = structuredClone(rule);
    const list: object[] = [mutable];
    const warn = validatorWith(list, "warn");
    const block = validatorWith(list, "block");
    Object.assign(mutable.source, { document: "changed", section: "changed" });
    const changes = { id: "changed", action: "Authorize", kind: "response", source: undefined };
    Object.assign(mutable, { ...changes, schema: {} });
    list.unshift({ ...rule, id: "added" });
    const expected = warning("custom", "/vendorId", "6.17");
    expect(warn.validate("DataTransfer", "request", payload)).toStrictEqual({
      ...accepted,
      warnings: [expected],
    });
    expect(block.validate("DataTransfer", "request", payload)).toMatchObject({
      ok: false,
      error: { diagnostics: [broken("/vendorId", 1, "custom")] },
    });
  });
});

describe("valid payloads at block", () => {
  const entries = (["1.2", "1.5"] as const).flatMap((version) =>
    payloadsOf(version).map((entry) =>
      version === "1.2" && entry.action === "RemoteStartTransaction" && entry.kind === "request"
        ? { ...entry, payload: { idTag: "04A2B3C4" } }
        : entry,
    ),
  );
  const validators = {
    "1.2": validatorOf("1.2", { specificationDivergences: "block" }),
    "1.5": validatorOf("1.5", { specificationDivergences: "block" }),
  };

  it.each(entries)("$version $action $kind $index passes without warnings", (entry) => {
    const { version, action, kind, payload } = entry;
    for (const validator of [validators[version], validatorOf(version)]) {
      const validated = validator.validate(action, kind, payload);
      const parsed = validator.safeParse(action, kind, payload);
      expect(validated).toEqual({ ok: true, value: undefined });
      expect(parsed).toEqual({ ok: true, value: payload });
      expect(Object.hasOwn(validated as object, "warnings")).toBe(false);
      expect(Object.hasOwn(parsed as object, "warnings")).toBe(false);
    }
  });
});

describe("warnings", () => {
  const payload = { key: long(51), value: "ok" };
  const expected = [warning("1.5-change-configuration-request-key", "/key", "6.9")];

  it("come with validate and safeParse, and parse returns the payload alone", () => {
    const validator = validatorOf("1.5");
    expect(validator.validate("ChangeConfiguration", "request", payload)).toStrictEqual({
      ok: true,
      value: undefined,
      warnings: expected,
    });
    const parsed = validator.safeParse("ChangeConfiguration", "request", payload);
    expect(parsed).toStrictEqual({ ok: true, value: payload, warnings: expected });
    expect((parsed as { value: unknown }).value).toBe(payload);
    expect(validator.parse("ChangeConfiguration", "request", payload)).toBe(payload);
  });

  it("follow the order of the rules", () => {
    const both = { vendorId: long(256), messageId: long(51) };
    expect(validatorOf("1.5").validate("DataTransfer", "request", both)).toStrictEqual({
      ok: true,
      value: undefined,
      warnings: [
        warning("1.5-data-transfer-request-message-id", "/messageId", "6.13"),
        warning("1.5-data-transfer-request-vendor-id", "/vendorId", "6.13"),
      ],
    });
  });

  it.each([1, 2, 3, 4, 5])("are cut at maxIssues %i, without a sentinel", (maxIssues) => {
    const configurationKey = [1, 2].map((n) => ({
      key: long(51, `KEY${n}`),
      readonly: true,
      value: long(501, `VALUE${n}`),
    }));
    const result = validatorOf("1.5", { limits: { maxIssues } }).validate(
      "GetConfiguration",
      "response",
      { configurationKey },
    );
    const [keys, values] = ["key", "value"].map(
      (field) => (index: number) =>
        warning(
          `1.5-get-configuration-response-configuration-key-${field}`,
          `/configurationKey/${index}/${field}`,
          "7.22",
        ),
    );
    expect(result).toStrictEqual({
      ok: true,
      value: undefined,
      warnings: [keys!(0), keys!(1), values!(0), values!(1)].slice(0, maxIssues),
    });
    expect(JSON.stringify(result)).not.toMatch(/KEY\d|VALUE\d/);
  });

  it("are bounded by the default maxIssues", () => {
    const unknownKey = Array.from({ length: 1000 }, () => long(51));
    const result = validatorOf("1.5").validate("GetConfiguration", "response", { unknownKey });
    const { warnings } = result as { warnings: readonly { rule: string }[] };
    expect(warnings).toHaveLength(100);
    expect(new Set(warnings.map(({ rule }) => rule))).toEqual(
      new Set(["1.5-get-configuration-response-unknown-key"]),
    );
  });
});

describe("failures of the other layers", () => {
  it("are the same at the three levels when the schema refuses the payload", () => {
    for (const level of [...levels, undefined]) {
      const validator = validatorOf("1.5", { specificationDivergences: level });
      expect(
        validator.validate("ChangeConfiguration", "request", { key: long(51) }),
        level,
      ).toStrictEqual({
        ok: false,
        error: {
          version: "1.5",
          action: "ChangeConfiguration",
          kind: "request",
          code: "OccurenceConstraintViolation",
          diagnostics: [
            {
              instancePath: "",
              keyword: "required",
              missingProperty: "value",
              category: "occurrence",
              code: "OccurenceConstraintViolation",
            },
          ],
        },
      });
    }
  });

  const vendorId = long(256, "VENDOR");
  const messageId = long(51, "MESSAGE");
  const data = "SECRET-DATA";
  const extensions: ValidationExtensions = {
    dataTransfer: [
      defineDataTransfer({
        vendorId,
        messageId,
        request: { $schema: draft04, type: "string", maxLength: 3 },
        required: true,
      }),
    ],
  };
  const failure = (diagnostics: readonly { readonly code: string }[]) => ({
    ok: false,
    error: {
      version: "1.5",
      action: "DataTransfer",
      kind: "request",
      code: diagnostics[0]?.code,
      diagnostics,
    },
  });
  const ruleIssues = [
    broken("/messageId", 50, "1.5-data-transfer-request-message-id"),
    broken("/vendorId", 255, "1.5-data-transfer-request-vendor-id"),
  ];
  const missing = {
    instancePath: "",
    keyword: "required",
    missingProperty: "data",
    category: "occurrence",
    code: "OccurenceConstraintViolation",
  };

  it.each(["ignore", "warn"] as const)("from a registry carry no warning at %s", (level) => {
    const validator = validatorOf("1.5", { specificationDivergences: level, extensions });
    const refused = { vendorId, messageId, data };
    expect(validator.validate("DataTransfer", "request", refused)).toStrictEqual(
      failure([broken("/data", 3)]),
    );
    expect(validator.safeParse("DataTransfer", "request", { vendorId, messageId })).toStrictEqual(
      failure([missing]),
    );
  });

  it("from a registry keep their own budget at warn", () => {
    const validator = validatorOf("1.5", { extensions, limits: { maxIssues: 1 } });
    expect(
      validator.validate("DataTransfer", "request", { vendorId, messageId, data }),
    ).toStrictEqual(failure([broken("/data", 3)]));
  });

  it.each([
    [1, { data }, [ruleIssues[0], cut]],
    [2, { data }, [...ruleIssues, cut]],
    [3, { data }, [...ruleIssues, broken("/data", 3)]],
    [1, {}, [ruleIssues[0], cut]],
    [2, {}, [...ruleIssues, cut]],
    [3, {}, [...ruleIssues, missing]],
    [2, { data: "ok" }, ruleIssues],
    [1, { data: "ok" }, [ruleIssues[0], cut]],
  ])("share maxIssues %i with the rules at block: %j", (maxIssues, extra, diagnostics) => {
    const validator = validatorOf("1.5", {
      specificationDivergences: "block",
      extensions,
      limits: { maxIssues },
    });
    const result = validator.validate("DataTransfer", "request", { vendorId, messageId, ...extra });
    expect(result).toStrictEqual(failure(diagnostics as typeof ruleIssues));
    expect(JSON.stringify(result)).not.toMatch(/VENDOR|MESSAGE|SECRET/);
  });

  it("from one rule over the budget at block end with a single maxIssues diagnostic", () => {
    const configurationKey = [1, 2].map(() => ({
      key: long(51),
      readonly: true,
      value: long(501),
    }));
    const validator = validatorOf("1.5", {
      specificationDivergences: "block",
      limits: { maxIssues: 1 },
    });
    const result = validator.validate("GetConfiguration", "response", { configurationKey });
    expect((result as { error: { diagnostics: unknown } }).error.diagnostics).toStrictEqual([
      broken("/configurationKey/0/key", 50, "1.5-get-configuration-response-configuration-key-key"),
      cut,
    ]);
  });

  it("make parse throw the same failure at block", () => {
    const validator = validatorOf("1.5", { specificationDivergences: "block", extensions });
    expect(() => validator.parse("DataTransfer", "request", { vendorId, messageId, data })).toThrow(
      expect.objectContaining({
        failure: failure([...ruleIssues, broken("/data", 3)]).error,
      }) as Error,
    );
  });
});

describe("actions without rules", () => {
  it.each(levels)("stay unknown at %s", (level) => {
    for (const version of ["1.2", "1.5"] as const) {
      const set = sets[version];
      // Rules on names that are no action of the set are never looked at.
      const divergences = ["__proto__", "toString", "NoSuchAction"].map((action) => ({
        ...set.divergences![0]!,
        action,
      }));
      for (const schemas of [set, { ...set, divergences }]) {
        const validator = validatorOf(version, { schemas, specificationDivergences: level });
        for (const action of ["__proto__", "toString", "constructor", "NoSuchAction"]) {
          const diagnostic = {
            instancePath: "",
            keyword: "action",
            category: "unknown-action",
            code: "NotImplemented",
          };
          expect(validator.validate(action, "request", { idTag: long(99) })).toStrictEqual({
            ok: false,
            error: {
              version,
              action,
              kind: "request",
              code: "NotImplemented",
              diagnostics: [diagnostic],
            },
          });
        }
      }
    }
  });

  it.each(levels)("include the extension ones at %s", (level) => {
    const schema = { $schema: draft04 };
    const define = (action: string) =>
      defineAction({ action, request: schema, response: schema, routes: [route] });
    const payload = { vendorId: long(256), messageId: long(51), key: long(51), value: long(501) };
    // DataTransfer is an action of 1.5, with rules, and a free name on 1.2; a
    // custom set may even hold a rule on the extension action.
    const rule = { ...v15.divergences![0]!, action: "VendorAction", schema: { maxProperties: 0 } };
    const cases = [
      ["1.2", "DataTransfer", v12],
      ["1.5", "TriggerMessage", v15],
      ["1.5", "VendorAction", { ...v15, divergences: [rule] }],
      ["1.5", "toString", v15],
    ] as const;
    for (const [version, action, schemas] of cases) {
      const extensions = { actions: [define(action)] };
      const validator = validatorOf(version, {
        schemas,
        specificationDivergences: level,
        extensions,
      });
      expect(validator.safeParse(action, "request", payload), action).toStrictEqual({
        ok: true,
        value: payload,
      });
    }
  });
});

/** The schema a rule must have, from its case alone. An array index of the path stands for `items`. */
function ruleSchemaOf({ instancePath, keyword, limit }: DivergenceCase): object {
  if (limit === undefined) {
    // The rule on the presence of connectorId, the only one that is not a bound.
    return { properties: { idTag: {} }, additionalProperties: false };
  }
  return instancePath
    .split("/")
    .slice(1)
    .reduceRight<object>(
      (schema, name) =>
        /^\d+$/.test(name) ? { items: schema } : { properties: { [name]: schema } },
      { [keyword]: limit },
    );
}

/** The rule without a case: what breaks it also breaks the one on the presence. */
const connectorIdValueRule = "1.2-remote-start-transaction-request-connector-id";

describe("the rules of the published sets", () => {
  it("are the ones written out here", () => {
    const published = [...v12.divergences!, ...v15.divergences!].map(({ id }) => id);
    const written = [...divergenceCases.map(({ id }) => id), connectorIdValueRule];
    expect(written).toHaveLength(46);
    expect([...published].sort()).toEqual(written.sort());
  });
});

describe.each(divergenceCases)("$id", (entry) => {
  const { id, version, action, kind, section, instancePath, marker, broken: payload } = entry;
  const { keyword, category, code } = entry;
  const document = version === "1.2" ? spec12 : spec15;
  const at = (specificationDivergences?: string) =>
    validatorOf(version, { specificationDivergences });

  it(`${id} is published as written out here`, () => {
    expect(sets[version].divergences!.find((rule) => rule.id === id)).toStrictEqual({
      id,
      action,
      kind,
      source: { document, section },
      schema: ruleSchemaOf(entry),
    });
  });

  it(`${id} at ignore: accepted without a warning`, () => {
    const validator = at("ignore");
    expect(validator.validate(action, kind, payload)).toStrictEqual({ ok: true, value: undefined });
    expect(validator.safeParse(action, kind, payload)).toStrictEqual({ ok: true, value: payload });
  });

  it(`${id} at warn, the default: accepted with one warning`, () => {
    const warnings = [{ rule: id, instancePath, keyword, category, source: { document, section } }];
    for (const validator of [at("warn"), at()]) {
      const result = validator.validate(action, kind, payload);
      expect(result).toStrictEqual({ ok: true, value: undefined, warnings });
      expect(JSON.stringify(result)).not.toContain(marker);
      expect(validator.safeParse(action, kind, payload)).toStrictEqual({
        ok: true,
        value: payload,
        warnings,
      });
    }
  });

  it(`${id} at block: refused with one diagnostic`, () => {
    const bound = entry.limit === undefined ? {} : { limit: entry.limit };
    const diagnostics = [{ instancePath, keyword, ...bound, category, code, rule: id }];
    const result = at("block").validate(action, kind, payload);
    expect(result).toStrictEqual({
      ok: false,
      error: { version, action, kind, code, diagnostics },
    });
    expect(JSON.stringify(result)).not.toContain(marker);
    expect(at("block").safeParse(action, kind, payload)).toStrictEqual(result);
  });
});

describe.each(lengthCases)("the boundary of $id", (entry) => {
  const { version, action, kind, limit, payload } = entry;
  const validator = validatorOf(version, { specificationDivergences: "block" });

  it(`accepts ${limit} characters and refuses ${limit + 1}`, () => {
    const accepted = { ok: true, value: undefined };
    const [inside, outside] = [limit, limit + 1].map((size) => "x".repeat(size));
    expect(validator.validate(action, kind, payload(inside!))).toStrictEqual(accepted);
    expect(validator.validate(action, kind, payload(outside!))).toMatchObject({ ok: false });
  });

  it(`counts ${limit} code points, not code units`, () => {
    const astral = "\u{1F50C}".repeat(limit);
    expect(astral).toHaveLength(2 * limit);
    expect(validator.validate(action, kind, payload(astral))).toStrictEqual({
      ok: true,
      value: undefined,
    });
    expect(validator.validate(action, kind, payload(astral + "x"))).toMatchObject({ ok: false });
  });
});

describe.each(minimumCases)("the boundary of $id", (entry) => {
  const { version, action, kind, limit, payload } = entry;

  it(`accepts ${limit} and refuses ${limit - 1}`, () => {
    const validator = validatorOf(version, { specificationDivergences: "block" });
    expect(validator.validate(action, kind, payload(limit))).toStrictEqual({
      ok: true,
      value: undefined,
    });
    expect(validator.validate(action, kind, payload(limit - 1))).toMatchObject({ ok: false });
  });
});

describe("the RemoteStartTransaction connectorId of OCPP 1.2", () => {
  const payload = { idTag: "04A2B3C4", connectorId: 2 };
  const validate = (version: "1.2" | "1.5", value: object) =>
    validatorOf(version, { specificationDivergences: "block" }).validate(
      "RemoteStartTransaction",
      "request",
      value,
    );
  const accepted = { ok: true, value: undefined };

  it("is refused neither on OCPP 1.5 nor when absent", () => {
    expect(validate("1.5", payload)).toStrictEqual(accepted);
    expect(validate("1.2", { idTag: "04A2B3C4" })).toStrictEqual(accepted);
  });

  // Section 6.22 bounds the value (connectorId > 0). A payload that breaks this
  // rule also breaks the one on the presence.
  const source = { document: spec12, section: "6.22" };
  const presence = {
    rule: "1.2-remote-start-transaction-connector-id",
    instancePath: "",
    keyword: "additionalProperties",
    category: "structure",
  };
  const bound = {
    rule: connectorIdValueRule,
    instancePath: "/connectorId",
    keyword: "minimum",
    category: "value",
  };
  const presenceDiagnostic = { ...presence, code: "FormationViolation" };
  const boundDiagnostic = { ...bound, limit: 1, code: "PropertyConstraintViolation" };
  const valueLevels = [...levels, undefined];
  /** Both results of the request, at `level`, the second one with its value. */
  const resultsOf = (level: (typeof valueLevels)[number], value: object) => {
    const validator = validatorOf("1.2", { specificationDivergences: level });
    return [
      validator.validate("RemoteStartTransaction", "request", value),
      validator.safeParse("RemoteStartTransaction", "request", value),
    ];
  };
  const succeeds = (value: object, warnings?: readonly object[]) => [
    { ok: true, value: undefined, ...(warnings && { warnings }) },
    { ok: true, value, ...(warnings && { warnings }) },
  ];
  const fails = (diagnostics: readonly { readonly code: string }[]) => {
    const { code } = diagnostics[0]!;
    const error = {
      version: "1.2",
      action: "RemoteStartTransaction",
      kind: "request",
      code,
      diagnostics,
    };
    return [
      { ok: false, error },
      { ok: false, error },
    ];
  };

  it(`${connectorIdValueRule} is published as written out here`, () => {
    expect(v12.divergences!.find(({ id }) => id === connectorIdValueRule)).toStrictEqual({
      id: connectorIdValueRule,
      action: "RemoteStartTransaction",
      kind: "request",
      source,
      schema: { properties: { connectorId: { minimum: 1 } } },
    });
  });

  describe.each([0, -1])(`${connectorIdValueRule} on %i`, (connectorId) => {
    const value = { idTag: "04A2B3C4", connectorId };

    it("at ignore: accepted without a warning", () => {
      expect(resultsOf("ignore", value)).toStrictEqual(succeeds(value));
    });

    it.each(["warn", undefined] as const)("at %s: accepted with both warnings", (level) => {
      expect(resultsOf(level, value)).toStrictEqual(
        succeeds(value, [
          { ...presence, source },
          { ...bound, source },
        ]),
      );
    });

    it("at block: refused with both diagnostics", () => {
      expect(resultsOf("block", value)).toStrictEqual(fails([presenceDiagnostic, boundDiagnostic]));
    });
  });

  it.each(valueLevels)("only has its presence reported at %s when it is 1", (level) => {
    const value = { idTag: "04A2B3C4", connectorId: 1 };
    expect(resultsOf(level, value)).toStrictEqual(
      level === "ignore"
        ? succeeds(value)
        : level === "block"
          ? fails([presenceDiagnostic])
          : succeeds(value, [{ ...presence, source }]),
    );
  });

  it.each(valueLevels)("has nothing reported at %s when it is absent", (level) => {
    const value = { idTag: "04A2B3C4" };
    expect(resultsOf(level, value)).toStrictEqual(succeeds(value));
  });

  it.each(valueLevels)("is refused by the schema alone at %s when no integer", (level) => {
    for (const connectorId of ["1", null, 1.5]) {
      expect(resultsOf(level, { idTag: "04A2B3C4", connectorId })).toStrictEqual(
        fails([
          {
            instancePath: "/connectorId",
            keyword: "type",
            expected: "integer",
            category: "type",
            code: "TypeConstraintViolation",
          } as { readonly code: string },
        ]),
      );
    }
  });
});
