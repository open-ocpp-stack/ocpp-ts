// Compatibility rules before the validation of the real schemas: what a rule
// makes acceptable, and what stays refused.
import { describe, expect, it } from "vite-plus/test";

import { applyRules, compileRules } from "../src/compatibility/apply.js";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import { createValidator } from "../src/validation/index.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { untyped } from "./session-peer.js";

// The key in a 1.5 `MeterValue` is `value`, the name of the XSD element. The GIR
// 1.5 page spells it `values` (issue #24). No session has OCPP 1.5, so no profile
// does either: rules for 1.2 and 1.5 wait for M4, and a design that keeps signed
// content through a rename of its list, since this one moves SampledValues.
describe("the GIR 1.5 rename of values to value", () => {
  const rename = { behavior: "rename-property", to: "value", reason: "GIR 1.5 page" } as const;

  it.each([
    ["MeterValues", "/values/*/values"],
    ["StopTransaction", "/transactionData/*/values/*/values"],
  ] as const)("is refused in %s, for its version", (action, path) => {
    const define = () =>
      untyped(defineCompatibilityProfile, {
        id: "gir-meter-values",
        appliesTo: { versions: ["1.5"] },
        rules: [{ ...rename, id: "r", action, direction: "incoming-request", path }],
      });
    expect(define).toThrow(
      new TypeError(
        'Compatibility profile "gir-meter-values" appliesTo versions has "1.5": compatibility rules are for OCPP 1.6, 2.0.1 and 2.1',
      ),
    );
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
