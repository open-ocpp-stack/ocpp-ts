/**
 * Opt-in compatibility profiles: named rules for the deviations of a peer,
 * which an application reviews and accepts. Without a profile, everything is
 * strict.
 *
 * A rule concerns one action and direction. It never translates between OCPP
 * versions, and has no effect on the transport, on SEND or on security.
 *
 * @packageDocumentation
 */
export { defineCompatibilityProfile } from "./profile.js";
export type {
  AcceptLongErrorDescriptionRule,
  CompatibilityDirection,
  CompatibilityMode,
  CompatibilityProfile,
  CompatibilityRule,
  RemoveNullOptionalPropertyRule,
  RenamePropertyRule,
} from "./profile.js";
