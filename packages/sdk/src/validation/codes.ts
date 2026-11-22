// Diagnostic categories and their OCPP error codes, as data per version.
import type { Version } from "../model/index.js";
import { deepFreeze } from "./schemas.js";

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

/** Category of each engine keyword. */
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

/**
 * OCPP error code of each category, per version: J16 §4.2.3 Table 7 for 1.6,
 * P4-201 §4.3 Table 8 for 2.0.1 and P4-21 §4.3 Table 9 for 2.1.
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
 */
export const categoryCodes = deepFreeze({
  "1.6": {
    structure: "FormationViolation",
    occurrence: "OccurenceConstraintViolation",
    type: "TypeConstraintViolation",
    value: "PropertyConstraintViolation",
    limit: "GenericError",
    "unknown-action": "NotImplemented",
  },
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
} as const satisfies Record<Version, Record<DiagnosticCategory, string>>);

type CodesOf = { readonly [V in Version]: (typeof categoryCodes)[V][DiagnosticCategory] };

/** OCPP error code a validation failure maps to in version `V`. */
export type ValidationErrorCode<V extends Version> = CodesOf[V];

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
