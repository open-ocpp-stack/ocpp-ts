// Type checks on the ./compatibility entry point.
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type {
  CompatibilityDirection,
  CompatibilityMode,
  CompatibilityProfile,
  CompatibilityRule,
} from "../src/compatibility/index.js";
import { connectMemory, createCsms, createStation, defineOffer } from "../src/index.js";
import type { CompatibilityOptions, Offer } from "../src/index.js";
import type { CompatibilityOptions as RpcCompatibilityOptions } from "../src/rpc/index.js";
import { schemas as schemas15 } from "../src/validation/v15.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type KeyOf<T> = T extends unknown ? keyof T : never;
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
  // Nothing else: no option on the transport, its security or the limits.
  Expect<
    Equal<
      KeyOf<CompatibilityRule>,
      "id" | "action" | "direction" | "behavior" | "path" | "to" | "reason"
    >
  >,
  Expect<Equal<keyof CompatibilityProfile, "id" | "appliesTo" | "rules">>,
  Expect<Equal<keyof CompatibilityProfile["appliesTo"], "versions">>,
  Expect<Equal<keyof CompatibilityOptions, "mode" | "profiles">>,
  Expect<
    Equal<Parameters<typeof defineOffer>[0]["compatibility"], CompatibilityOptions | undefined>
  >,
  // The root and `/rpc` export the same type.
  Expect<Equal<RpcCompatibilityOptions, CompatibilityOptions>>,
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
  action: "GetConfiguration",
  direction: "incoming-response",
  behavior: "rename-property",
  path: "/configurationKey/*/Value",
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
  appliesTo: { versions: ["1.6"] },
  rules: [renameRule],
});
export const legacyVersion: CompatibilityProfile<"1.6"> = legacy;
export const generalLegacy: CompatibilityProfile = legacy;
// The expected type of the result does not change what is accepted.
export const annotated: CompatibilityProfile<"1.6"> = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.6"] },
  rules: [renameRule],
});
export const annotatedGeneral: CompatibilityProfile = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.6"] },
  rules: [renameRule],
});
// OCPP 1.2 and 1.5 have profiles, as their sessions do (#171).
export type Legacy15 = CompatibilityProfile<"1.5">;
export type Legacy12 = CompatibilityProfile<"1.2">;
const girRename = {
  id: "gir",
  action: "MeterValues",
  direction: "incoming-request",
  behavior: "rename-property",
  path: "/values/*/values",
  to: "value",
  reason: "GIR OCPP-J 1.5 page",
} as const;
export const gir: CompatibilityProfile<"1.5"> = defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.5"] },
  rules: [girRename],
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.2", "1.5"] },
  rules: [{ ...girRename, path: "/values/*/value" }],
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.5"] },
  // @ts-expect-error OCPP 1.5 has no TransactionEvent.
  rules: [{ ...girRename, action: "TransactionEvent" }],
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.2"] },
  // @ts-expect-error OCPP 1.2 has no DataTransfer.
  rules: [{ ...girRename, action: "DataTransfer" }],
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.5"] },
  rules: [
    {
      id: "l",
      action: "Reset",
      direction: "incoming-response",
      // @ts-expect-error accept-long-error-description is for 2.0.1 and 2.1.
      behavior: "accept-long-error-description",
      reason: "r",
    },
  ],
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

const on16 = <const R>(rule: R) =>
  ({ id: "p", appliesTo: { versions: ["1.6"] }, rules: [rule] }) as const;
const on201 = <const R>(rule: R) =>
  ({ id: "p", appliesTo: { versions: ["2.0.1"] }, rules: [rule] }) as const;

defineCompatibilityProfile(on201(nullRule));
defineCompatibilityProfile(on16(renameRule));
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
defineCompatibilityProfile(on16({ ...nullRule, behavior: "rename-property" }));
// @ts-expect-error Long descriptions are a CALLERROR matter, which answers a CALL.
defineCompatibilityProfile(on201({ ...longRule, direction: "incoming-request" }));
// @ts-expect-error Long descriptions are refused from 2.0.1 on only.
defineCompatibilityProfile(on16(longRule));
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["1.6", "2.0.1"] },
  // @ts-expect-error One of the versions is before 2.0.1.
  rules: [longRule],
});
// @ts-expect-error A rule without its reason.
defineCompatibilityProfile(on201({ ...nullRule, reason: undefined }));

// The compatibility of an offer, which changes nothing in its type.
const on201Offer = { version: "2.0.1", binding: "json", schemas: schemas201 } as const;
const offered = defineOffer({
  ...on201Offer,
  compatibility: { mode: "apply", profiles: [modern] },
});
export type Offered = Expect<Equal<typeof offered, Offer<"2.0.1">>>;
// The mode is strict by default, and the profiles of other versions are only
// refused when the offer is defined.
defineOffer({ ...on201Offer, compatibility: { profiles: [modern, general, legacy] } });
declare const mode: CompatibilityMode;
declare const profiles: readonly CompatibilityProfile[];
defineOffer({ ...on201Offer, compatibility: { mode, profiles } });
const options: CompatibilityOptions = { mode, profiles };
defineOffer({ ...on201Offer, compatibility: options });
// @ts-expect-error The options are read-only.
options.mode = "apply";
// @ts-expect-error A mode without profiles.
export const noProfiles: CompatibilityOptions = { mode };
defineOffer({
  version: "2.1",
  binding: "json",
  schemas: schemas21,
  compatibility: {
    mode: "audit",
    profiles: [{ id: "plain", appliesTo: { versions: ["2.1"] }, rules: [nullRule] }],
  },
});
// @ts-expect-error Not a mode.
defineOffer({ ...on201Offer, compatibility: { mode: "lenient", profiles: [modern] } });
// @ts-expect-error No profiles.
defineOffer({ ...on201Offer, compatibility: { mode: "apply" } });
// @ts-expect-error One profile, not a list.
defineOffer({ ...on201Offer, compatibility: { mode: "apply", profiles: modern } });
// @ts-expect-error Not a profile.
defineOffer({ ...on201Offer, compatibility: { mode: "apply", profiles: [nullRule] } });
defineOffer({
  ...on201Offer,
  // @ts-expect-error Nothing the peer says of itself selects a profile.
  compatibility: { mode: "apply", profiles: [modern], vendor: "ExampleVendor" },
});
defineOffer({
  ...on201Offer,
  // @ts-expect-error Nor does a profile weaken the transport.
  compatibility: { mode: "apply", profiles: [modern], tls: { rejectUnauthorized: false } },
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["2.0.1"] },
  rules: [nullRule],
  // @ts-expect-error Nor the authentication.
  auth: "off",
});
defineCompatibilityProfile({
  id: "p",
  appliesTo: { versions: ["2.0.1"] },
  // @ts-expect-error Nor the limits of the validation.
  rules: [{ ...nullRule, limits: { maxDepth: 1000 } }],
});
// Types do not tie the profiles to the version of the offer: `defineOffer`
// throws, since these profiles do not list OCPP 1.5.
export const legacyOffer = () =>
  defineOffer({ version: "1.5", binding: "json", schemas: schemas15, compatibility: { profiles } });

// The compatibility of one connection replaces that of the offer of a side.
const station201 = createStation({ offers: [defineOffer(on201Offer)] });
const csms201 = createCsms({ offers: [offered] });
connectMemory(station201, csms201, { compatibility: { csms: { mode: "audit", profiles } } });
connectMemory(station201, csms201, { compatibility: { station: options, csms: options } });
connectMemory(station201, csms201, { compatibility: {} });
// A profile of another version is refused when the connection opens, as in an offer.
connectMemory(station201, csms201, { compatibility: { csms: { profiles: [legacy] } } });
connectMemory(station201, csms201, {
  // @ts-expect-error A connection has a station and a CSMS, nothing else.
  compatibility: { server: { profiles } },
});
connectMemory(station201, csms201, {
  // @ts-expect-error Not a mode.
  compatibility: { csms: { mode: "lenient", profiles } },
});
connectMemory(station201, csms201, {
  // @ts-expect-error The capture stays that of the offer.
  compatibility: { csms: { profiles, capture: () => undefined } },
});
// @ts-expect-error Profiles, not one.
connectMemory(station201, csms201, { compatibility: { csms: { profiles: modern } } });

// An offer's validator always checks formats: `formats` is `createValidator`'s alone (#476).
// @ts-expect-error an offer takes no formats option
defineOffer({ ...on201Offer, formats: "ignore" });
