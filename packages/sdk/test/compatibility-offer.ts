// Offers with compatibility rules, for the tests of the sessions that run them.
import { defineCompatibilityProfile } from "../src/compatibility/index.js";
import type { CompatibilityDirection, CompatibilityProfile } from "../src/compatibility/index.js";
import { defineOffer } from "../src/index.js";
import type { OfferInternals } from "../src/rpc/actions.js";
import { offerInternals } from "../src/rpc/endpoint.js";
import type { ValidationExtensions } from "../src/validation/index.js";
import { schemas as schemas16 } from "../src/validation/v16.js";
import { schemas as schemas201 } from "../src/validation/v201.js";
import { schemas as schemas21 } from "../src/validation/v21.js";
import type { Edition } from "./rpc-integration-pair.js";
import { untyped } from "./session-peer.js";

export type Compatibility = NonNullable<Parameters<typeof defineOffer>[0]["compatibility"]>;

const rule = (id: string, action: string, direction: CompatibilityDirection) => ({
  id,
  action,
  direction,
  reason: "test",
});

/** The rules of one direction. */
export const rulesOf = (direction: CompatibilityDirection, byDefault: string) => ({
  removeNull: (path: `/${string}`, action = byDefault, id = "null") => ({
    ...rule(id, action, direction),
    behavior: "remove-null-optional-property" as const,
    path,
  }),
  rename: (path: `/${string}`, to: string, action = byDefault, id = "rename") => ({
    ...rule(id, action, direction),
    behavior: "rename-property" as const,
    path,
    to,
  }),
});

export const acceptLong = (action: string, id = "long") => ({
  ...rule(id, action, "incoming-response"),
  behavior: "accept-long-error-description" as const,
});

export const profile = (
  version: Edition,
  rules: readonly object[],
  id = "test-profile",
): CompatibilityProfile =>
  untyped(defineCompatibilityProfile, {
    id,
    appliesTo: { versions: [version] },
    rules,
  }) as CompatibilityProfile;

/**
 * Profiles of `version` holding `total` rules in all, 64 at most each, that
 * remove a null `/x<n>` from a BootNotification.
 */
export const profilesOf = (version: Edition, total: number): CompatibilityProfile[] => {
  const { removeNull } = rulesOf("incoming-request", "BootNotification");
  const rules = Array.from({ length: total }, (_, index) =>
    removeNull(`/x${index}`, "BootNotification", `r${index}`),
  );
  return Array.from({ length: Math.ceil(total / 64) }, (_, index) =>
    profile(version, rules.slice(index * 64, (index + 1) * 64), `p${index}`),
  );
};

const schemaSets = { "1.6": schemas16, "2.0.1": schemas201, "2.1": schemas21 };
export const internalsOf = (
  version: Edition,
  compatibility?: Compatibility,
  extensions?: ValidationExtensions,
) =>
  offerInternals(
    untyped(defineOffer, {
      version,
      binding: "json",
      schemas: schemaSets[version],
      extensions,
      compatibility,
    }) as never,
  ) as OfferInternals;
