import type { ActionName, FeatureProfile16 } from "../src/index.js";
import {
  featureProfileOf16,
  featureProfiles16,
  parseSupportedFeatureProfiles,
} from "../src/model/index.js";
import * as model from "../src/model/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type Identifiers = Expect<
  Equal<
    FeatureProfile16,
    | "Core"
    | "FirmwareManagement"
    | "LocalAuthListManagement"
    | "Reservation"
    | "SmartCharging"
    | "RemoteTrigger"
  >
>;
export type KeyPerProfile = Expect<Equal<keyof typeof featureProfiles16, FeatureProfile16>>;
type ProfiledAction = (typeof featureProfiles16)[FeatureProfile16][number];
/** The core actions, which are those of 1.6 on SOAP, and no Security Whitepaper action. */
export type CoreActions = Expect<Equal<ProfiledAction, ActionName<"1.6", "soap">>>;
export type ReservationActions = Expect<
  Equal<(typeof featureProfiles16.Reservation)[number], "CancelReservation" | "ReserveNow">
>;

export const ofAnyAction: FeatureProfile16 | undefined = featureProfileOf16("com.vendor.Action");
export type ProfileOrNone = Expect<
  Equal<ReturnType<typeof featureProfileOf16>, FeatureProfile16 | undefined>
>;
export type Parsed = Expect<
  Equal<
    ReturnType<typeof parseSupportedFeatureProfiles>,
    {
      readonly profiles: readonly FeatureProfile16[];
      readonly unknown: readonly string[];
      readonly duplicates: readonly FeatureProfile16[];
    }
  >
>;

// @ts-expect-error an action may have no profile
export const assumed: FeatureProfile16 = featureProfileOf16("Authorize");
// @ts-expect-error a profile is named by its identifier, not by its name of 1.6 §3.3
export const byName: FeatureProfile16 = "Firmware Management";
// @ts-expect-error identifiers are typed in the case of 1.6 §9.1.29
export const byCase: FeatureProfile16 = "core";
// @ts-expect-error the whitepaper defines security profiles, not feature profiles
export const security: FeatureProfile16 = "Security";
// @ts-expect-error the key has a value or is absent: there is nothing to parse without one
parseSupportedFeatureProfiles(undefined);
// @ts-expect-error the value is the text of the key, not a list
parseSupportedFeatureProfiles(["Core"]);
// @ts-expect-error an action is named by a string
featureProfileOf16(16);
const { Core } = featureProfiles16;
// @ts-expect-error the profiles are read-only
featureProfiles16.Core = Core;
// @ts-expect-error the actions of a profile are read-only
featureProfiles16.Core.push("Authorize");
// @ts-expect-error the reported profiles are read-only
parseSupportedFeatureProfiles("Core").profiles.push("Reservation");
// @ts-expect-error the names of the 1.6 profiles carry their version
export const unversionedProfiles = model.featureProfiles;
// @ts-expect-error the names of the 1.6 profiles carry their version
export const unversionedProfileOf = model.featureProfileOf;
// @ts-expect-error the names of the 1.6 profiles carry their version
export type UnversionedProfile = model.FeatureProfile;
