import { describe, expect, it } from "vite-plus/test";
import { defineCompatibilityProfile } from "../src/compatibility/index.js";

const nullRule = {
  id: "null-status-info",
  action: "Reset",
  direction: "incoming-response",
  behavior: "remove-null-optional-property",
  path: "/statusInfo",
  reason: "Documented vendor deviation",
} as const;
const renameRule = {
  id: "configuration-spelling",
  action: "GetConfiguration",
  direction: "incoming-response",
  behavior: "rename-property",
  path: "/configurationKey/*/Value",
  to: "value",
  reason: "A firmware writes Value",
} as const;
const longRule = {
  id: "long-description",
  action: "Reset",
  direction: "incoming-response",
  behavior: "accept-long-error-description",
  reason: "Stack traces in the description",
} as const;
const define = (rules: unknown, versions: unknown = ["2.0.1"]) =>
  // Plain JavaScript reaches the runtime checks past the types.
  defineCompatibilityProfile({ id: "p", appliesTo: { versions }, rules } as never);

describe("defineCompatibilityProfile", () => {
  it("returns a deeply frozen copy that later changes to its source do not reach", () => {
    const source = {
      id: "p",
      appliesTo: { versions: ["1.6"] as ["1.6"] },
      rules: [{ ...renameRule }] as [typeof renameRule, ...(typeof renameRule)[]],
    };
    const profile = defineCompatibilityProfile(source);
    expect(profile).toEqual(source);
    expect(profile).not.toBe(source);
    for (const node of [
      profile,
      profile.appliesTo,
      profile.appliesTo.versions,
      profile.rules,
      profile.rules[0],
    ]) {
      expect(Object.isFrozen(node)).toBe(true);
    }
    source.id = "other";
    source.rules.pop();
    expect(profile.id).toBe("p");
    expect(profile.rules).toHaveLength(1);
  });

  it("takes every behaviour, and a profile it returned", () => {
    const profile = defineCompatibilityProfile({
      id: "p",
      appliesTo: { versions: ["2.0.1", "2.1"] },
      rules: [
        nullRule,
        { ...renameRule, action: "MeterValues", path: "/evse", to: "evseId" },
        longRule,
      ],
    });
    expect(profile.rules.map(({ behavior }) => behavior)).toEqual([
      "remove-null-optional-property",
      "rename-property",
      "accept-long-error-description",
    ]);
    expect(defineCompatibilityProfile(profile)).toEqual(profile);
  });

  it("takes the rules of a profile it returned, with one more", () => {
    const base = defineCompatibilityProfile({
      id: "base",
      appliesTo: { versions: ["2.0.1"] },
      rules: [nullRule],
    });
    const { rules } = defineCompatibilityProfile({
      id: "more",
      appliesTo: base.appliesTo,
      rules: [...base.rules, longRule],
    });
    expect(rules).toEqual([nullRule, longRule]);
  });

  it("reads each property once, so a getter cannot pass one value and keep another", () => {
    let reads = 0;
    const rule = {
      ...nullRule,
      get path() {
        reads += 1;
        return reads === 1 ? "/statusInfo" : "not a path";
      },
    };
    expect(define([rule]).rules[0]).toMatchObject({ path: "/statusInfo" });
    expect(reads).toBe(1);
  });

  it.each([
    ["no profile", undefined, "profile must be an object"],
    ["null", null, "profile must be an object"],
    ["a list", [], "profile must be an object"],
    ["a function", () => ({}), "must be plain data"],
    ["no id", { appliesTo: { versions: ["2.0.1"] }, rules: [nullRule] }, "id must be a non-empty"],
    [
      "an empty id",
      { id: "", appliesTo: { versions: ["2.0.1"] }, rules: [nullRule] },
      "id must be a non-empty",
    ],
    ["no appliesTo", { id: "p", rules: [nullRule] }, "appliesTo must be an object"],
    ["no rules", { id: "p", appliesTo: { versions: ["2.0.1"] } }, "non-empty list of rules"],
    [
      "an unknown property",
      { id: "p", mode: "apply", appliesTo: { versions: ["2.0.1"] }, rules: [nullRule] },
      'Compatibility profile "p" has an unknown property "mode"',
    ],
  ])("refuses a profile with %s", (_label, profile, message) => {
    expect(() => defineCompatibilityProfile(profile as never)).toThrow(message);
    expect(() => defineCompatibilityProfile(profile as never)).toThrow(TypeError);
  });

  it("refuses to be selected by what a station says of itself", () => {
    expect(() =>
      defineCompatibilityProfile({
        id: "p",
        appliesTo: { versions: ["2.0.1"], vendor: "ExampleVendor" },
        rules: [nullRule],
      } as never),
    ).toThrow('Compatibility profile "p" appliesTo has an unknown property "vendor"');
  });

  it.each([
    ["none", [], "versions must be a non-empty list of OCPP versions"],
    ["an unknown one", ["2.0"], 'versions has "2.0", which is not an OCPP version'],
    ["an inherited name", ["toString"], 'versions has "toString", which is not an OCPP version'],
    ["one twice", ["2.0.1", "2.0.1"], 'lists "2.0.1" twice'],
    ["a list that reads like one", [["2.0.1"]], 'has ["2.0.1"], which is not an OCPP version'],
    ["a hole", Array(1), "versions has undefined, which is not an OCPP version"],
    ["no list, but what reads like one", { length: 1, 0: "2.0.1" }, "must be a non-empty list"],
  ])("refuses versions with %s", (_label, versions, message) => {
    expect(() => define([nullRule], versions)).toThrow(message);
    expect(() => define([nullRule], versions)).toThrow(TypeError);
  });

  // Rules for OCPP 1.2 and 1.5 wait for M4, although these versions have sessions.
  it.each([[["1.2"]], [["1.5"]], [["1.6", "1.5"]], [["1.2", "2.0.1"]]])(
    "refuses a version without rules, in %j",
    (versions) => {
      const legacy = versions.find((version) => version === "1.2" || version === "1.5");
      expect(() => define([nullRule], versions)).toThrow(
        new TypeError(
          `Compatibility profile "p" appliesTo versions has "${legacy}": compatibility rules are for OCPP 1.6, 2.0.1 and 2.1`,
        ),
      );
    },
  );

  it.each([
    ["no list, but what reads like one", { length: 1, 0: nullRule }, "non-empty list of rules"],
    ["an empty list", [], "non-empty list of rules"],
    ["a hole", Array(1), "must be an object"],
    ["two rules of one id", [nullRule, { ...longRule, id: nullRule.id }], "is defined twice"],
    ["an empty id", [{ ...nullRule, id: "" }], "id must be a non-empty string"],
    ["an empty reason", [{ ...nullRule, reason: "" }], "reason must be a non-empty string"],
    ["an unknown behaviour", [{ ...nullRule, behavior: "drop" }], "behavior must be one of"],
    ["an inherited behaviour", [{ ...nullRule, behavior: "toString" }], "behavior must be one of"],
    ["an unknown direction", [{ ...nullRule, direction: "outgoing-request" }], "direction must be"],
    ["an unknown action", [{ ...nullRule, action: "Rest" }], "is not an OCPP 2.0.1 CALL action"],
    ["an inherited action", [{ ...nullRule, action: "toString" }], "is not an OCPP 2.0.1 CALL"],
    ["an unknown property", [{ ...nullRule, vendor: "x" }], 'unknown property "vendor"'],
    ["a to it does not use", [{ ...nullRule, to: "x" }], 'unknown property "to"'],
    ["a path at frame level", [{ ...longRule, path: "/x" }], 'unknown property "path"'],
    ["an inherited field", [Object.create(nullRule)], "id must be a non-empty string"],
  ])("refuses rules with %s", (_label, rules, message) => {
    expect(() => define(rules)).toThrow(message);
    expect(() => define(rules)).toThrow(TypeError);
  });

  it("takes 64 rules, and refuses 65", () => {
    const rules = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...nullRule, id: `r${index}` }));
    expect(define(rules(64)).rules).toHaveLength(64);
    expect(() => define(rules(65))).toThrow(TypeError);
    expect(() => define(rules(65))).toThrow(
      'Compatibility profile "p" rules must be a list of at most 64 rules',
    );
  });

  it("refuses an action that one of the versions does not have", () => {
    const rule = { ...nullRule, action: "StartTransaction", path: "/idTag" };
    expect(() => define([rule], ["1.6"])).not.toThrow();
    expect(() => define([rule], ["1.6", "2.0.1"])).toThrow("is not an OCPP 2.0.1 CALL action");
  });

  it("refuses a SEND action, whose payload is neither a request nor a response", () => {
    const rule = { ...nullRule, action: "NotifyPeriodicEventStream", path: "/data" };
    for (const direction of ["incoming-request", "incoming-response"]) {
      expect(() => define([{ ...rule, direction }], ["2.1"])).toThrow(
        "is not an OCPP 2.1 CALL action",
      );
    }
  });

  it("takes a long error description only as a 2.x response", () => {
    expect(() => define([{ ...longRule, direction: "incoming-request" }])).toThrow(
      'direction must be "incoming-response"',
    );
    expect(() => define([longRule], ["1.6"])).toThrow("is for OCPP 2.0.1 and 2.1 only");
    expect(() => define([longRule], ["2.0.1", "1.6"])).toThrow("is for OCPP 2.0.1 and 2.1 only");
  });

  it.each(["/a", "/a/b", "/a/*/b", "/a/*/*/b", "/a~1b/c~0d", "/meter start", "/*a", "/a1"])(
    "takes the path %j",
    (path) => {
      expect(define([{ ...nullRule, path }]).rules[0]).toMatchObject({ path });
    },
  );

  it.each([
    undefined,
    7,
    "",
    "/",
    "a",
    "$.a",
    "#/a",
    "//a",
    "/a/",
    "/*",
    "/a/*",
    "/*/a",
    "/*/*/a",
    "/a/0",
    "/a/12",
    "/0/a",
    "/-",
    "/a/-/b",
    "/a~",
    "/a~2",
    "/__proto__",
    "/__proto__/a",
    "/a/__proto__",
  ])("refuses the path %j", (path) => {
    expect(() => define([{ ...nullRule, path }])).toThrow(/path must be/);
  });

  it.each(["a/b", "a~b", "~2", "/a", "*a", "-1", "a1", "meter start"])("renames to %j", (to) => {
    expect(define([{ ...renameRule, to }], ["1.6"]).rules[0]).toMatchObject({ to });
  });

  it.each([undefined, 7, "", "__proto__", "Value", "0", "12", "-", "*"])(
    "refuses to rename to %j",
    (to) => {
      expect(() => define([{ ...renameRule, to }], ["1.6"])).toThrow(/ to must be/);
    },
  );

  describe("keeps rules off signed meter values", () => {
    const at = "/meterValue/*/sampledValue/*";
    const nullAt = (path: string) => ({ ...nullRule, action: "MeterValues", path });
    const renameAt = (path: string, to: string) => ({ ...nullAt(path), ...rename, to });
    const rename = { behavior: "rename-property" };

    // The removal of a null one, a rename above one and a name that holds one were
    // taken before the inventory of signed data (compatibility-protected.test.ts).
    it.each([
      ["a removal in one", nullAt(`${at}/signedMeterValue/publicKey`)],
      ["a removal deeper in one", nullAt(`${at}/signedMeterValue/customData/*/note`)],
      ["a removal in a list of them", nullAt(`${at}/signedMeterValue/*/publicKey`)],
      ["a removal in one at the root", nullAt("/signedMeterValue/publicKey")],
      ["a rename in one", renameAt(`${at}/signedMeterValue/method`, "signingMethod")],
      ["a rename of one", renameAt(`${at}/signedMeterValue`, "signed")],
      ["a rename to one", renameAt(`${at}/signed`, "signedMeterValue")],
      ["the removal of a null one", nullAt(`${at}/signedMeterValue`)],
      ["a name that only holds its own", nullAt(`${at}/signedMeterValues/x`)],
    ])("by refusing %s", (_label, rule) => {
      for (const version of ["1.6", "2.0.1", "2.1"]) {
        for (const direction of ["incoming-request", "incoming-response"]) {
          const attempt = () => define([{ ...rule, direction }], [version]);
          expect(attempt).toThrow(TypeError);
          expect(attempt).toThrow(
            'Compatibility rule "null-status-info" must not change signed data or what holds it',
          );
        }
      }
    });

    it("by refusing a rename above one, in 1.6 as in 2.0.1 and 2.1", () => {
      const rule = renameAt("/meterValue/*/sampledValues", "sampledValue");
      for (const version of ["1.6", "2.0.1", "2.1"]) {
        expect(() => define([rule], [version])).toThrow("must not change signed data");
      }
    });

    it("and takes a rename beside one", () => {
      const rule = renameAt(`${at}/Value`, "value");
      expect(define([rule]).rules).toEqual([rule]);
    });
  });
});
