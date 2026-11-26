import { deepFreeze } from "./deep-freeze.js";
import { featureProfiles as generatedFeatureProfiles } from "./generated/feature-profiles.js";

/** Identifier of an OCPP 1.6 feature profile (1.6 §9.1.29). */
export type FeatureProfile16 = keyof typeof generatedFeatureProfiles;

/**
 * The 28 core actions of OCPP 1.6 grouped by feature profile (1.6 Edition 2
 * §3.3, as corrected by erratum 3.2 of the errata sheet), deeply frozen.
 */
export const featureProfiles16: typeof generatedFeatureProfiles =
  deepFreeze(generatedFeatureProfiles);

const identifiers = Object.keys(featureProfiles16) as readonly FeatureProfile16[];
const profileByAction: ReadonlyMap<string, FeatureProfile16> = new Map(
  identifiers.flatMap((profile) =>
    featureProfiles16[profile].map((action): [string, FeatureProfile16] => [action, profile]),
  ),
);
const profileByFoldedIdentifier: ReadonlyMap<string, FeatureProfile16> = new Map(
  identifiers.map((profile) => [profile.toLowerCase(), profile]),
);

/**
 * The feature profile of an OCPP 1.6 action, or `undefined` when 1.6 §3.3 gives
 * it none: Security Whitepaper actions, vendor actions and any other name.
 *
 * It takes a 1.6 action name and does not know the version of the caller: an
 * action of another version that has the same name, such as the 2.1 `Authorize`,
 * gets the 1.6 profile.
 */
export function featureProfileOf16(action: string): FeatureProfile16 | undefined {
  return profileByAction.get(action);
}

/**
 * Parses the value of the OCPP 1.6 `SupportedFeatureProfiles` configuration key,
 * a comma separated list (1.6 §9.1.29, §2.3). It only informs: no session reads
 * it, and the profiles are those the value names, `Core` included.
 *
 * Identifiers match in any case: the value is a `CiString500Type` (1.6 §7.29),
 * which is case insensitive (1.6 §7.19). What no clause settles is
 * implementation policy: white space around an item and empty items are
 * ignored; `profiles` has each profile once, in the order of the value;
 * `duplicates` has once each profile named again, whatever its case; `unknown`
 * has every other item as the value writes it, repeated or not.
 */
export function parseSupportedFeatureProfiles(value: string): {
  readonly profiles: readonly FeatureProfile16[];
  readonly unknown: readonly string[];
  readonly duplicates: readonly FeatureProfile16[];
} {
  const profiles = new Set<FeatureProfile16>();
  const duplicates = new Set<FeatureProfile16>();
  const unknown: string[] = [];
  for (const item of value.split(",").map((text) => text.trim())) {
    if (item === "") continue;
    const profile = profileByFoldedIdentifier.get(item.toLowerCase());
    if (profile === undefined) unknown.push(item);
    else if (profiles.has(profile)) duplicates.add(profile);
    else profiles.add(profile);
  }
  return deepFreeze({ profiles: [...profiles], unknown, duplicates: [...duplicates] });
}
