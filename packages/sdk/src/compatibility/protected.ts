// The signed data of the payloads, which no compatibility rule may reach.
import type { Version } from "../model/index.js";
import type { PathStep } from "./path.js";

/**
 * Property names that look like signed data, in any version and action: a
 * floor below the inventory, for what no schema declares. Case-insensitive, so
 * that `SignedMeterValue` and `priceScheduleSignature` are caught, but not
 * `signal` or `tariffAssignments`.
 */
const SIGNED_NAME = /signature|signed|signing/i;

// The items of a 1.5 or 1.6 list of SampledValue: see SAMPLED_VALUES.
const SAMPLED = ["value", "format"];

/**
 * The paths of signed data, by version and CALL action, request and response
 * alike, with `*` for every item of a list. A test walks the schemas and fails
 * when this misses one, or holds one that they do not have.
 *
 * - OCPP 1.6 SignedUpdateFirmware (Security whitepaper), 2.0.1 and 2.1
 *   UpdateFirmware: the signature of the firmware and its signing certificate.
 * - OCPP 2.0.1 and 2.1: the `signedMeterValue` of a SampledValue.
 * - OCPP 2.1: the `signatureId` of a charging schedule and the
 *   `priceScheduleSignature` of a charging profile (ISO 15118-20).
 * - OCPP 1.2 and 1.5: none. Their derived schemas have no signed property:
 *   only the 1.5 `SignedData` format of a SampledValue, in MeterValues and
 *   StopTransaction, which SAMPLED_VALUES protects.
 *
 * No clause speaks of rules: keeping them off this data is implementation policy.
 */
export const PROTECTED_PATHS: Readonly<
  Record<Version, Readonly<Record<string, readonly string[]>>>
> = {
  "1.2": {},
  "1.5": {},
  "1.6": {
    SignedUpdateFirmware: ["/firmware/signature", "/firmware/signingCertificate"],
  },
  "2.0.1": {
    MeterValues: ["/meterValue/*/sampledValue/*/signedMeterValue"],
    TransactionEvent: ["/meterValue/*/sampledValue/*/signedMeterValue"],
    UpdateFirmware: ["/firmware/signature", "/firmware/signingCertificate"],
  },
  "2.1": {
    MeterValues: ["/meterValue/*/sampledValue/*/signedMeterValue"],
    TransactionEvent: ["/meterValue/*/sampledValue/*/signedMeterValue"],
    UpdateFirmware: ["/firmware/signature", "/firmware/signingCertificate"],
    NotifyChargingLimit: ["/chargingSchedule/*/signatureId"],
    NotifyEVChargingSchedule: ["/chargingSchedule/signatureId"],
    ReportChargingProfiles: [
      "/chargingProfile/*/chargingSchedule/*/signatureId",
      "/chargingProfile/*/priceScheduleSignature",
    ],
    RequestStartTransaction: [
      "/chargingProfile/chargingSchedule/*/signatureId",
      "/chargingProfile/priceScheduleSignature",
    ],
    SetChargingProfile: [
      "/chargingProfile/chargingSchedule/*/signatureId",
      "/chargingProfile/priceScheduleSignature",
    ],
  },
};

/**
 * The lists of SampledValue of OCPP 1.5 and 1.6, by version and action. The
 * `value` of an item is signed when its `format` is `SignedData`, which only the
 * instance tells. Rules are checked before any instance, so both are protected
 * whatever the format, like the paths above: on, above and into them. A rename
 * of a list itself moves signed SampledValues: only those of
 * {@link LIST_RENAMES} are allowed.
 */
export const SAMPLED_VALUES: Readonly<Record<Version, Readonly<Record<string, string>>>> = {
  "1.2": {},
  "1.5": {
    MeterValues: "/values/*/value/*",
    StopTransaction: "/transactionData/*/values/*/value/*",
  },
  "1.6": {
    MeterValues: "/meterValue/*/sampledValue/*",
    StopTransaction: "/transactionData/*/sampledValue/*",
  },
  "2.0.1": {},
  "2.1": {},
};

/**
 * The renames of a list of SampledValues that a profile may have, exactly, by
 * version and action, on an incoming request: the path, as a profile spells
 * it, and its new name. Each moves the list as it is: no SampledValue, `value` or `format` is read or
 * rewritten, and a rename that would overwrite a property is rejected
 * (`target-exists`). The only exception to the integrity rules, decided on #174:
 * the GIR OCPP-J 1.5 page spells the samples of a meter value `values`, where
 * the schema this project derives from the WSDL says `value` (ADR 0008).
 */
export const LIST_RENAMES: Readonly<
  Record<Version, Readonly<Record<string, readonly (readonly [path: string, to: string])[]>>>
> = {
  "1.2": {},
  "1.5": {
    MeterValues: [["/values/*/values", "value"]],
    StopTransaction: [["/transactionData/*/values/*/values", "value"]],
  },
  "1.6": {},
  "2.0.1": {},
  "2.1": {},
};

/** Whether a rename of `path` to `to` in `action` of `version` is one of {@link LIST_RENAMES}. */
export function isListRename(version: Version, action: string, path: string, to: unknown): boolean {
  return (own(LIST_RENAMES[version], action) ?? []).some(
    ([allowed, name]) => allowed === path && name === to,
  );
}

const tokensOf = (path: string): readonly PathStep[] =>
  path
    .split("/")
    .slice(1)
    .map((token) => (token === "*" ? null : token));

/** Whether one path is the other, or starts with it. */
function overlaps(a: readonly PathStep[], b: readonly PathStep[]): boolean {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * Whether a rule on `steps` of `action` would change signed data of `version`,
 * or what holds it: a step has a signed name, or the path is on, above or into
 * a protected one, or the `value` or `format` of a 1.5 or 1.6 SampledValue,
 * in a list of SAMPLED_VALUES or one that a rename of LIST_RENAMES moves.
 */
export function isProtected(version: Version, action: string, steps: readonly PathStep[]): boolean {
  if (steps.some((step) => step !== null && SIGNED_NAME.test(step))) return true;
  const list = own(SAMPLED_VALUES[version], action);
  // A list that a rename of LIST_RENAMES moves holds SampledValues too.
  const lists = [
    ...(list === undefined ? [] : [list]),
    ...(own(LIST_RENAMES[version], action) ?? []).map(([path]) => `${path}/*`),
  ];
  const paths = [
    ...(own(PROTECTED_PATHS[version], action) ?? []),
    ...lists.flatMap((items) => SAMPLED.map((name) => `${items}/${name}`)),
  ];
  return paths.some((path) => overlaps(tokensOf(path), steps));
}

/**
 * Whether `value` holds, at any depth, a property with `signature`, `signed` or
 * `signing` in its name: the floor of {@link isProtected}, for what a rename
 * would move when a message is received. The paths of the inventory are checked
 * before any message, but not what the schemas leave open, such as `customData`.
 * Names only: a value is never read as signed data.
 */
export function holdsSignedName(value: unknown): boolean {
  // A stack, not recursion: the depth of a payload does not matter.
  const stack = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
    } else if (typeof node === "object" && node !== null) {
      for (const [key, child] of Object.entries(node)) {
        if (SIGNED_NAME.test(key)) return true;
        stack.push(child);
      }
    }
  }
  return false;
}
