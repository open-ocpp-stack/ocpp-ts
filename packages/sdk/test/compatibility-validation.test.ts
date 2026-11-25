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
  const rules = select(action, "incoming-request");
  const misspelled = of([meterValue("values")]);

  it("is refused before the rule and accepted after it", () => {
    expect(accepted(misspelled)).toBe(false);
    const { original, normalized, outcomes } = applyRules(rules, misspelled, "apply");
    expect(outcomes).toEqual([{ rule, status: "applied", matches: 1 }]);
    expect(normalized).toEqual(of([meterValue("value")]));
    expect(accepted(normalized)).toBe(true);
    expect(original).toBe(misspelled);
    expect(accepted(original)).toBe(false);
  });

  it("stays as it is in audit, which gives what apply would make of it", () => {
    const payload = of([meterValue("values"), meterValue("value"), meterValue("values")]);
    const { normalized, outcomes } = applyRules(rules, payload, "audit");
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
    const { normalized, outcomes } = applyRules(rules, payload, "apply");
    expect(outcomes).toEqual([{ rule, status: "applied", matches: 2 }]);
    expect(normalized).toEqual(
      of([meterValue("value", "1"), meterValue("value", "2"), meterValue("value", "3")]),
    );
    expect(accepted(normalized)).toBe(true);
  });

  it("is left alone when it has the spelling of the schema", () => {
    const payload = of([meterValue("value")]);
    const { normalized, outcomes } = applyRules(rules, payload, "apply");
    expect(outcomes).toEqual([{ rule, status: "skipped", reason: "no-match" }]);
    expect(normalized).toBe(payload);
    expect(accepted(normalized)).toBe(true);
  });

  it("stays refused with one object in place of the list", () => {
    const payload = of(meterValue("values"));
    const { normalized, outcomes } = applyRules(rules, payload, "apply");
    expect(outcomes).toEqual([{ rule, status: "skipped", reason: "no-match" }]);
    expect(normalized).toBe(payload);
    expect(accepted(normalized)).toBe(false);
  });

  it("stays refused when an item has both spellings", () => {
    const payload = of([{ ...meterValue("values"), ...meterValue("value") }, meterValue("values")]);
    const { normalized, outcomes } = applyRules(rules, payload, "apply");
    expect(outcomes).toEqual([{ rule, status: "rejected", reason: "target-exists" }]);
    expect(normalized).toBe(payload);
    expect(accepted(normalized)).toBe(false);
  });

  it("stays refused when what the rule renames is not valid", () => {
    const payload = of([{ ...meterValue("values"), values: [{ value: 7 }] }]);
    const { normalized, outcomes } = applyRules(rules, payload, "apply");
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

  it("makes a payload acceptable when the property is optional", () => {
    const payload = { chargePointVendor: "v", chargePointModel: "m", iccid: null };
    expect(boot.validate("BootNotification", "request", payload).ok).toBe(false);
    const { normalized, outcomes } = applyRules(bootRules("/iccid"), payload, "apply");
    expect(outcomes).toEqual(applied);
    expect(boot.validate("BootNotification", "request", normalized).ok).toBe(true);
  });

  it("leaves the payload refused when the property is required", () => {
    const payload = { chargePointVendor: null, chargePointModel: "m" };
    expect(boot.validate("BootNotification", "request", payload).ok).toBe(false);
    const { normalized, outcomes } = applyRules(bootRules("/chargePointVendor"), payload, "apply");
    expect(outcomes).toEqual(applied);
    expect(normalized).toEqual({ chargePointModel: "m" });
    expect(boot.validate("BootNotification", "request", normalized).ok).toBe(false);
  });

  it("reads no schema: it removes a null that the schema accepts", () => {
    const validator = createValidator({ version: "2.0.1", schemas: v201 });
    const rules = compileRules(
      defineCompatibilityProfile({
        id: "p",
        appliesTo: { versions: ["2.0.1"] },
        rules: [{ ...removeNull, id: "r", action: "DataTransfer", path: "/data" }],
      }),
      "2.0.1",
    )("DataTransfer", "incoming-request");
    const payload = { vendorId: "v", data: null };
    expect(validator.validate("DataTransfer", "request", payload).ok).toBe(true);
    const { normalized, outcomes } = applyRules(rules, payload, "apply");
    expect(outcomes).toEqual(applied);
    expect(normalized).toEqual({ vendorId: "v" });
    expect(validator.validate("DataTransfer", "request", normalized).ok).toBe(true);
  });
});
