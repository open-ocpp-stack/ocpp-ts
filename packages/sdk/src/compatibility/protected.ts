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
 * whatever the format. A rule above them stays allowed: a rename moves an item
 * whole, and a removal only takes a `null`, so the pair is never parted or
 * changed. That is what the GIR 1.5 spelling `values` needs (issue #24).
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
 * or what holds it: a step has a signed name, the path is on, above or into a
 * protected one, or on or into the `value` or `format` of a 1.5 or 1.6
 * SampledValue.
 */
export function isProtected(version: Version, action: string, steps: readonly PathStep[]): boolean {
  if (steps.some((step) => step !== null && SIGNED_NAME.test(step))) return true;
  const paths = own(PROTECTED_PATHS[version], action) ?? [];
  if (paths.some((path) => overlaps(tokensOf(path), steps))) return true;
  const list = own(SAMPLED_VALUES[version], action);
  if (list === undefined) return false;
  const item = tokensOf(list);
  return (
    steps.length > item.length &&
    overlaps(item, steps) &&
    SAMPLED.includes(steps[item.length] as string)
  );
}
