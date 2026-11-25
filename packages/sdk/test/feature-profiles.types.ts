import type { ActionName, FeatureProfile } from "../src/index.js";
import {
  featureProfileOf,
  featureProfiles,
  parseSupportedFeatureProfiles,
} from "../src/model/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type Identifiers = Expect<
  Equal<
    FeatureProfile,
    | "Core"
    | "FirmwareManagement"
    | "LocalAuthListManagement"
    | "Reservation"
    | "SmartCharging"
    | "RemoteTrigger"
  >
>;
export type KeyPerProfile = Expect<Equal<keyof typeof featureProfiles, FeatureProfile>>;
type ProfiledAction = (typeof featureProfiles)[FeatureProfile][number];
/** The core actions, which are those of 1.6 on SOAP, and no Security Whitepaper action. */
export type CoreActions = Expect<Equal<ProfiledAction, ActionName<"1.6", "soap">>>;
export type NoWhitepaperAction = Expect<Equal<Extract<ProfiledAction, "GetLog">, never>>;
export type ReservationActions = Expect<
  Equal<(typeof featureProfiles.Reservation)[number], "CancelReservation" | "ReserveNow">
>;

export const ofAnyAction: FeatureProfile | undefined = featureProfileOf("com.vendor.Action");
export type ProfileOrNone = Expect<
  Equal<ReturnType<typeof featureProfileOf>, FeatureProfile | undefined>
>;
export type Parsed = Expect<
  Equal<
    ReturnType<typeof parseSupportedFeatureProfiles>,
    {
      readonly profiles: readonly FeatureProfile[];
      readonly unknown: readonly string[];
      readonly duplicates: readonly FeatureProfile[];
    }
  >
>;

// @ts-expect-error an action may have no profile
export const assumed: FeatureProfile = featureProfileOf("Authorize");
// @ts-expect-error a profile is named by its identifier, not by its name of 1.6 §3.3
export const byName: FeatureProfile = "Firmware Management";
// @ts-expect-error identifiers are typed in the case of 1.6 §9.1.29
export const byCase: FeatureProfile = "core";
// @ts-expect-error the whitepaper defines security profiles, not feature profiles
export const security: FeatureProfile = "Security";
// @ts-expect-error the key has a value or is absent: there is nothing to parse without one
parseSupportedFeatureProfiles(undefined);
// @ts-expect-error the value is the text of the key, not a list
parseSupportedFeatureProfiles(["Core"]);
// @ts-expect-error an action is named by a string
featureProfileOf(16);
const { Core } = featureProfiles;
// @ts-expect-error the profiles are read-only
featureProfiles.Core = Core;
// @ts-expect-error the actions of a profile are read-only
featureProfiles.Core.push("GetLog");
// @ts-expect-error the reported profiles are read-only
parseSupportedFeatureProfiles("Core").profiles.push("Reservation");
