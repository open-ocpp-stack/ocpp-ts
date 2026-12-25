// Diagnostic categories and their OCPP error codes, as data per version.
import { deepFreeze } from "../model/deep-freeze.js";
import type { Version } from "../model/index.js";
import type { RpcErrorCode } from "../wire/frames.js";

/** Kind of rule a payload breaks, independent of the OCPP version. */
export type DiagnosticCategory =
  | "structure"
  | "occurrence"
  | "type"
  | "value"
  | "limit"
  | "unknown-action";

/** Every keyword the schema engine reports: its 11 assertions and its 2 resource bounds. */
type EngineKeyword =
  | "additionalProperties"
  | "required"
  | "minItems"
  | "maxItems"
  | "type"
  | "format"
  | "enum"
  | "maxLength"
  | "minimum"
  | "maximum"
  | "multipleOf"
  | "maxDepth"
  | "maxIssues";

/**
 * Category of each engine keyword. A `type` failure of the payload itself, `null`
 * included, is a `structure` one: the validator decides it by its path (#429).
 */
export const keywordCategories = deepFreeze({
  additionalProperties: "structure",
  required: "occurrence",
  minItems: "occurrence",
  maxItems: "occurrence",
  type: "type",
  format: "type",
  enum: "value",
  maxLength: "value",
  minimum: "value",
  maximum: "value",
  multipleOf: "value",
  maxDepth: "limit",
  maxIssues: "limit",
} as const satisfies Record<EngineKeyword, DiagnosticCategory>);

/** Shape of {@link categoryCodes}: every code comes from `rpcErrorCodes`. */
export type CategoryCodeTable = {
  readonly [V in Version]: Record<DiagnosticCategory, RpcErrorCode<V>>;
};

const legacyCategoryCodes = {
  structure: "FormationViolation",
  occurrence: "OccurenceConstraintViolation",
  type: "TypeConstraintViolation",
  value: "PropertyConstraintViolation",
  limit: "GenericError",
  "unknown-action": "NotImplemented",
} as const;

/**
 * OCPP error code of each category, per version: J16 §4.2.3 Table 7 for 1.6,
 * P4-201 §4.3 Table 8 for 2.0.1 and P4-21 §4.3 Table 9 for 2.1. 1.2 and 1.5
 * take the 1.6 codes and spellings: no pinned source specifies them for these
 * versions, this is the project's derivation (ADR 0008, Frames).
 *
 * - `structure`: 1.6 FormationViolation ("syntactically incorrect or not
 *   conform the PDU structure"), 2.x ProtocolError ("not conform the PDU
 *   structure"), following the tables' wording.
 * - 1.6 keeps the misspellings `FormationViolation` and
 *   `OccurenceConstraintViolation` on the wire (errata J16E §5.1, §5.2).
 * - `limit` (the engine stopped before checking everything) and
 *   `unknown-action` (no schema for the action and kind) are not specified
 *   by the standard: GenericError ("any other error") and NotImplemented
 *   ("action not known by receiver") are this SDK's choice, as are the
 *   occurrence, type and value rows' keyword assignment.
 *   `docs/validation.md`, "Why these codes", gives the reason of each.
 */
export const categoryCodes = deepFreeze({
  "1.2": legacyCategoryCodes,
  "1.5": legacyCategoryCodes,
  "1.6": legacyCategoryCodes,
  "2.0.1": {
    structure: "ProtocolError",
    occurrence: "OccurrenceConstraintViolation",
    type: "TypeConstraintViolation",
    value: "PropertyConstraintViolation",
    limit: "GenericError",
    "unknown-action": "NotImplemented",
  },
  "2.1": {
    structure: "ProtocolError",
    occurrence: "OccurrenceConstraintViolation",
    type: "TypeConstraintViolation",
    value: "PropertyConstraintViolation",
    limit: "GenericError",
    "unknown-action": "NotImplemented",
  },
} as const satisfies CategoryCodeTable);

type CodesOf = { readonly [V in Version]: (typeof categoryCodes)[V][DiagnosticCategory] };

/** OCPP error code a validation failure maps to in version `V`. */
export type ValidationErrorCode<V extends Version> = CodesOf[V];

/** Why an action may not travel in a frame between two roles. */
export type AuthorizationReason =
  | "unknown-action"
  | "binding-not-supported"
  | "wrong-frame"
  | "direction-not-allowed";

/** Shape of {@link authorizationCodes}: every code comes from `rpcErrorCodes`. */
export type AuthorizationCodeTable = {
  readonly [V in Version]: Record<AuthorizationReason, RpcErrorCode<V>>;
};

const legacyAuthorizationCodes = {
  "unknown-action": "NotImplemented",
  "binding-not-supported": "NotSupported",
  "wrong-frame": "NotSupported",
  "direction-not-allowed": "NotSupported",
} as const;

/**
 * OCPP error code of each authorization reason, per version, from the same
 * tables as {@link categoryCodes}, 1.2 and 1.5 taking those of 1.6. `unknown-action` is NotImplemented ("action
 * not known by receiver"), as for a payload without schema.
 * `binding-not-supported`, `wrong-frame` and `direction-not-allowed` are
 * NotSupported ("action recognized but not supported"): the standard specifies
 * none of these mappings, this is the SDK's choice. They are OCPP-J codes on
 * any binding: mapping one to a SOAP fault is not done here.
 */
export const authorizationCodes = deepFreeze({
  "1.2": legacyAuthorizationCodes,
  "1.5": legacyAuthorizationCodes,
  "1.6": legacyAuthorizationCodes,
  "2.0.1": {
    "unknown-action": "NotImplemented",
    "binding-not-supported": "NotSupported",
    "wrong-frame": "NotSupported",
    "direction-not-allowed": "NotSupported",
  },
  "2.1": {
    "unknown-action": "NotImplemented",
    "binding-not-supported": "NotSupported",
    "wrong-frame": "NotSupported",
    "direction-not-allowed": "NotSupported",
  },
} as const satisfies AuthorizationCodeTable);

type AuthorizationCodesOf = {
  readonly [V in Version]: (typeof authorizationCodes)[V][AuthorizationReason];
};

/** OCPP error code an authorization failure maps to in version `V`. */
export type AuthorizationErrorCode<V extends Version> = AuthorizationCodesOf[V];

/**
 * Category of an engine keyword. A keyword missing from the table would be an
 * engine change this module has not followed; it is reported as `limit`
 * (GenericError) rather than thrown, since validation never throws.
 */
export function categoryOf(keyword: string): DiagnosticCategory {
  return Object.hasOwn(keywordCategories, keyword)
    ? keywordCategories[keyword as EngineKeyword]
    : "limit";
}
