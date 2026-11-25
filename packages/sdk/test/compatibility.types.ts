// Type checks on the ./compatibility entry point.
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type {
  CompatibilityDirection,
  CompatibilityMode,
  CompatibilityProfile,
  CompatibilityRule,
} from "../src/compatibility/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
export type Checks = [
  Expect<Equal<CompatibilityMode, "strict" | "audit" | "apply">>,
  Expect<Equal<CompatibilityDirection, "incoming-request" | "incoming-response">>,
  Expect<
    Equal<
      CompatibilityRule["behavior"],
      "remove-null-optional-property" | "rename-property" | "accept-long-error-description"
    >
  >,
  // A rule of one behaviour is extracted from the union.
  Expect<
    Equal<
      keyof Extract<CompatibilityRule, { behavior: "rename-property" }>,
      "id" | "action" | "direction" | "behavior" | "path" | "to" | "reason"
    >
  >,
];

const nullRule = {
  id: "null",
  action: "Reset",
  direction: "incoming-response",
  behavior: "remove-null-optional-property",
  path: "/statusInfo",
  reason: "r",
} as const;
const renameRule = {
  id: "rename",
  action: "MeterValues",
  direction: "incoming-request",
  behavior: "rename-property",
  path: "/values/*/values",
  to: "value",
  reason: "r",
} as const;
const longRule = {
  id: "long",
  action: "Reset",
  direction: "incoming-response",
  behavior: "accept-long-error-description",
  reason: "r",
} as const;

// The versions of the profile are kept, and any profile is one of the general type.
const modern = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["2.0.1", "2.1"] },
  rules: [nullRule, longRule],
});
export const modernVersions: CompatibilityProfile<"2.0.1" | "2.1"> = modern;
export const general: CompatibilityProfile = modern;
const legacy = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.5"] },
  rules: [renameRule],
});
export const legacyVersion: CompatibilityProfile<"1.5"> = legacy;
export const generalLegacy: CompatibilityProfile = legacy;
// The expected type of the result does not change what is accepted.
export const annotated: CompatibilityProfile<"1.5"> = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.5"] },
  rules: [renameRule],
});
export const annotatedGeneral: CompatibilityProfile = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.5"] },
  rules: [renameRule],
});
// @ts-expect-error A profile of other versions is not one of 1.6.
export const wrongVersion: CompatibilityProfile<"1.6"> = modern;
// @ts-expect-error A profile is read-only.
modern.id = "other";

// A profile, its versions and its rules make another one.
export const again: typeof modern = defineCompatibilityProfile(modern);
defineCompatibilityProfile(legacy);
defineCompatibilityProfile({ ...modern, rules: [...modern.rules, nullRule] });
defineCompatibilityProfile({
  id: "q",
  appliesTo: { versions: ["2.0.1"] },
  rules: [longRule, ...modern.rules],
});
defineCompatibilityProfile({
  id: "q",
  appliesTo: legacy.appliesTo,
  rules: [...legacy.rules, { ...renameRule, id: "other" }],
});
defineCompatibilityProfile({
  ...modern,
  // @ts-expect-error An action of 1.x only, beside the rules of a 2.x profile.
  rules: [...modern.rules, { ...nullRule, action: "StartTransaction" }],
});
defineCompatibilityProfile({
  id: "q",
  appliesTo: { versions: ["1.6"] },
  // @ts-expect-error The rules of a 2.x profile may name actions that 1.6 does not have.
  rules: modern.rules,
});
// @ts-expect-error The general type does not say which actions its rules name.
defineCompatibilityProfile(general);
// @ts-expect-error Not exported: Extract gives the rule of one behaviour.
export type Hidden = import("../src/compatibility/index.js").RenamePropertyRule;

const on15 = <const R>(rule: R) =>
  ({ id: "p", appliesTo: { versions: ["1.5"] }, rules: [rule] }) as const;
const on201 = <const R>(rule: R) =>
  ({ id: "p", appliesTo: { versions: ["2.0.1"] }, rules: [rule] }) as const;

defineCompatibilityProfile(on201(nullRule));
defineCompatibilityProfile(on15(renameRule));
// @ts-expect-error No version.
defineCompatibilityProfile({ id: "p", appliesTo: { versions: [] }, rules: [nullRule] });
// @ts-expect-error Not a version.
defineCompatibilityProfile({ id: "p", appliesTo: { versions: ["2.0"] }, rules: [nullRule] });
// @ts-expect-error No rule.
defineCompatibilityProfile({ id: "p", appliesTo: { versions: ["2.0.1"] }, rules: [] });
defineCompatibilityProfile({
  id: "p",
  // @ts-expect-error What a station says of itself selects no profile.
  appliesTo: { versions: ["2.0.1"], vendor: "ExampleVendor" },
  rules: [nullRule],
});
// @ts-expect-error Not an action.
defineCompatibilityProfile(on201({ ...nullRule, action: "Rest" }));
// @ts-expect-error An action of 1.x only.
defineCompatibilityProfile(on201({ ...nullRule, action: "StartTransaction" }));
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.6", "2.0.1"] },
  // @ts-expect-error An action that one of the versions does not have.
  rules: [{ ...nullRule, action: "StartTransaction" }],
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["2.1"] },
  // @ts-expect-error A SEND action.
  rules: [{ ...nullRule, action: "NotifyPeriodicEventStream" }],
});
// @ts-expect-error Not a direction.
defineCompatibilityProfile(on201({ ...nullRule, direction: "outgoing-request" }));
// @ts-expect-error Not a behaviour.
defineCompatibilityProfile(on201({ ...nullRule, behavior: "drop" }));
// @ts-expect-error Not a JSON Pointer.
defineCompatibilityProfile(on201({ ...nullRule, path: "$.statusInfo" }));
// @ts-expect-error A rename without its name.
defineCompatibilityProfile(on15({ ...nullRule, behavior: "rename-property" }));
// @ts-expect-error Long descriptions are a CALLERROR matter, which answers a CALL.
defineCompatibilityProfile(on201({ ...longRule, direction: "incoming-request" }));
// @ts-expect-error Long descriptions are refused from 2.0.1 on only.
defineCompatibilityProfile(on15(longRule));
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.6", "2.0.1"] },
  // @ts-expect-error One of the versions is before 2.0.1.
  rules: [longRule],
});
// @ts-expect-error A rule without its reason.
defineCompatibilityProfile(on201({ ...nullRule, reason: undefined }));
