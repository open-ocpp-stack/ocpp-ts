// Compatibility rules before the validation of the real schemas: what a rule
// makes acceptable, and what stays refused.
import { describe, expect, it } from "vite-plus/test";

import { applyRules, compileRules } from "../src/compatibility/apply.js";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import { createValidator } from "../src/validation/index.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { validators } from "./legacy-validators.js";

// The key in a 1.5 `MeterValue` is `value`, the name of the XSD element. The GIR
// 1.5 page spells it `values` (issue #24).
const rename = { behavior: "rename-property", to: "value", reason: "GIR 1.5 page" } as const;
const select = compileRules(
  defineCompatibilityProfile({
    id: "gir-meter-values",
    appliesTo: { versions: ["1.5"] },
    rules: [
      {
        ...rename,
        id: "meter-values",
        action: "MeterValues",
        direction: "incoming-request",
        path: "/values/*/values",
      },
      {
        ...rename,
        id: "transaction-data",
        action: "StopTransaction",
        direction: "incoming-request",
        path: "/transactionData/*/values/*/values",
      },
    ],
  }),
  "1.5",
);

const meterValue = (key: string, value = "7") => ({
  timestamp: "2013-03-06T19:20:30Z",
  [key]: [{ value, unit: "Wh" }],
});

describe.each([
  {
    action: "MeterValues",
    rule: "meter-values",
    of: (values: unknown) => ({ connectorId: 1, values }),
  },
  {
    action: "StopTransaction",
    rule: "transaction-data",
    of: (values: unknown) => ({
      transactionId: 4711,
      timestamp: "2013-03-06T19:30:30Z",
      meterStop: 20,
      transactionData: [{}, { values }],
    }),
  },
])("the 1.5 $action request and a rename of values to value", ({ action, rule, of }) => {
  const accepted = (payload: unknown) => validators["1.5"].validate(action, "request", payload).ok;
  const diagnosticsOf = (payload: unknown) => {
    const result = validators["1.5"].validate(action, "request", payload);
    return result.ok ? [] : result.error.diagnostics;
  };
  const rules = select(action, "incoming-request");
  const misspelled = of([meterValue("values")]);

  it("is refused before the rule and accepted after it", () => {
    expect(accepted(misspelled)).toBe(false);
    const { original, normalized, outcomes } = applyRules(
      rules,
      misspelled,
      "apply",
      diagnosticsOf(misspelled),
    );
    expect(outcomes).toEqual([{ rule, status: "applied", matches: 1 }]);
    expect(normalized).toEqual(of([meterValue("value")]));
    expect(accepted(normalized)).toBe(true);
    expect(original).toBe(misspelled);
    expect(accepted(original)).toBe(false);
  });

  it("stays as it is in audit, which gives what apply would make of it", () => {
    const payload = of([meterValue("values"), meterValue("value"), meterValue("values")]);
    const { normalized, outcomes } = applyRules(rules, payload, "audit", diagnosticsOf(payload));
    expect(outcomes).toEqual([{ rule, status: "would-apply", matches: 2 }]);
    expect(normalized).toEqual(of([meterValue("value"), meterValue("value"), meterValue("value")]));
    expect(accepted(normalized)).toBe(true);
    expect(accepted(payload)).toBe(false);
  });

  it("takes several items, one of them spelled value already", () => {
    const payload = of([
      meterValue("values", "1"),
      meterValue("value", "2"),
      meterValue("values", "3"),
    ]);
    expect(accepted(payload)).toBe(false);
    const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
    expect(outcomes).toEqual([{ rule, status: "applied", matches: 2 }]);
    expect(normalized).toEqual(
      of([meterValue("value", "1"), meterValue("value", "2"), meterValue("value", "3")]),
    );
    expect(accepted(normalized)).toBe(true);
  });

  it("is left alone when it has the spelling of the schema", () => {
    const payload = of([meterValue("value")]);
    const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
    expect(outcomes).toEqual([{ rule, status: "skipped", reason: "no-match" }]);
    expect(normalized).toBe(payload);
    expect(accepted(normalized)).toBe(true);
  });

  it("stays refused with one object in place of the list", () => {
    const payload = of(meterValue("values"));
    const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
    expect(outcomes).toEqual([{ rule, status: "skipped", reason: "no-match" }]);
    expect(normalized).toBe(payload);
    expect(accepted(normalized)).toBe(false);
  });

  it("stays refused when an item has both spellings", () => {
    const payload = of([{ ...meterValue("values"), ...meterValue("value") }, meterValue("values")]);
    const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
    expect(outcomes).toEqual([{ rule, status: "rejected", reason: "target-exists" }]);
    expect(normalized).toBe(payload);
    expect(accepted(normalized)).toBe(false);
  });

  it("stays refused when what the rule renames is not valid", () => {
    const payload = of([{ ...meterValue("values"), values: [{ value: 7 }] }]);
    const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
    expect(outcomes).toEqual([{ rule, status: "applied", matches: 1 }]);
    expect(accepted(normalized)).toBe(false);
  });
});

describe("the removal of a null", () => {
  const removeNull = {
    direction: "incoming-request",
    behavior: "remove-null-optional-property",
    reason: "test",
  } as const;
  const boot = createValidator({ version: "1.6", schemas: v16 });
  const bootRules = (path: `/${string}`) =>
    compileRules(
      defineCompatibilityProfile({
        id: "p",
        appliesTo: { versions: ["1.6"] },
        rules: [{ ...removeNull, id: "r", action: "BootNotification", path }],
      }),
      "1.6",
    )("BootNotification", "incoming-request");
  const applied = [{ rule: "r", status: "applied", matches: 1 }];
  const bootDiagnostics = (payload: unknown) => {
    const result = boot.validate("BootNotification", "request", payload);
    return result.ok ? [] : result.error.diagnostics;
  };

  it("makes a payload acceptable when the property is optional", () => {
    const payload = { chargePointVendor: "v", chargePointModel: "m", iccid: null };
    expect(boot.validate("BootNotification", "request", payload).ok).toBe(false);
    const { normalized, outcomes } = applyRules(
      bootRules("/iccid"),
      payload,
      "apply",
      bootDiagnostics(payload),
    );
    expect(outcomes).toEqual(applied);
    expect(boot.validate("BootNotification", "request", normalized).ok).toBe(true);
  });

  it("leaves the payload refused when the property is required", () => {
    const payload = { chargePointVendor: null, chargePointModel: "m" };
    expect(boot.validate("BootNotification", "request", payload).ok).toBe(false);
    const { normalized, outcomes } = applyRules(
      bootRules("/chargePointVendor"),
      payload,
      "apply",
      bootDiagnostics(payload),
    );
    expect(outcomes).toEqual(applied);
    expect(normalized).toEqual({ chargePointModel: "m" });
    expect(boot.validate("BootNotification", "request", normalized).ok).toBe(false);
  });

  describe("on a 2.0.1 DataTransfer, only where strict validation finds the payload wrong", () => {
    const validator = createValidator({ version: "2.0.1", schemas: v201 });
    const rules = compileRules(
      defineCompatibilityProfile({
        id: "p",
        appliesTo: { versions: ["2.0.1"] },
        rules: [
          { ...removeNull, id: "data", action: "DataTransfer", path: "/data" },
          { ...removeNull, id: "message", action: "DataTransfer", path: "/messageId" },
        ],
      }),
      "2.0.1",
    )("DataTransfer", "incoming-request");
    const diagnosticsOf = (payload: unknown) => {
      const result = validator.validate("DataTransfer", "request", payload);
      return result.ok ? [] : result.error.diagnostics;
    };

    it("keeps a null that the schema accepts beside one that it refuses", () => {
      const payload = { vendorId: "Acme", data: null, messageId: null };
      const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
      expect(outcomes).toEqual([
        { rule: "data", status: "skipped", reason: "no-match" },
        { rule: "message", status: "applied", matches: 1 },
      ]);
      expect(normalized).toEqual({ vendorId: "Acme", data: null });
      expect(validator.validate("DataTransfer", "request", normalized).ok).toBe(true);
    });

    it("keeps a null that the schema accepts when another property is wrong", () => {
      const payload = { vendorId: "Acme", data: null, messageId: 7 };
      const { normalized, outcomes } = applyRules(rules, payload, "apply", diagnosticsOf(payload));
      expect(outcomes.map(({ status }) => status)).toEqual(["skipped", "skipped"]);
      expect(normalized).toBe(payload);
    });

    it("renames no property that is right when another one is wrong", () => {
      const renames = compileRules(
        defineCompatibilityProfile({
          id: "p",
          appliesTo: { versions: ["2.0.1"] },
          rules: [
            {
              id: "r",
              action: "DataTransfer",
              direction: "incoming-request",
              behavior: "rename-property",
              path: "/messageId",
              to: "MessageId",
              reason: "test",
            },
          ],
        }),
        "2.0.1",
      )("DataTransfer", "incoming-request");
      const payload = { vendorId: "Acme", messageId: "m", customData: { vendorId: 7 } };
      const diagnostics = diagnosticsOf(payload);
      expect(diagnostics.map(({ instancePath }) => instancePath)).toEqual(["/customData/vendorId"]);
      const { normalized, outcomes } = applyRules(renames, payload, "apply", diagnostics);
      expect(outcomes).toEqual([{ rule: "r", status: "skipped", reason: "no-match" }]);
      expect(normalized).toBe(payload);
    });
  });
});
