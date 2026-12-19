import type { Result, Role } from "@open-ocpp-stack/ocpp-ts/model";
import type { BindingDiagnostic as SoapDiagnostic } from "@open-ocpp-stack/ocpp-ts/rpc/transport";
import type { SoapDialect, SoapField, SoapService } from "./dialect.js";
import {
  collapse,
  fractionDigitsOf,
  isAnyUri,
  isDateTime,
  isInt32,
  plainDecimal,
} from "./lexical.js";

/** The message a payload is checked as: of `action`, requested by `requester`. */
export interface SoapPayloadTarget {
  /** The role that sends the request: the operation is its peer's service's. */
  readonly requester: Role;
  readonly action: string;
  readonly kind: "request" | "response";
}

/**
 * The XSD constraint a payload breaks (XML Schema Part 1 §3.8, §3.9; Part 2 §4.3):
 * `element`, a member its type's sequence does not have; `minOccurs`, a required
 * element absent, or a required list empty; `maxOccurs`, several values where one
 * is allowed; `type`, a value outside its type's lexical and value space, a
 * scalar where an object or a list is owed; then the facets of a simple type.
 */
export type SoapConstraint =
  | "element"
  | "minOccurs"
  | "maxOccurs"
  | "type"
  | "maxLength"
  | "enumeration"
  | "fractionDigits";

/**
 * Why a payload is not one the WSDL allows. It names where, as a JSON Pointer,
 * never a value of the payload. A refused request is the sender's fault
 * (`Sender`, SOAP 1.2 Part 1 §5.4.6).
 */
export type SoapValidationFailure =
  | { readonly reason: "unknown-action" }
  | {
      readonly reason: "invalid-payload";
      readonly constraint: SoapConstraint;
      readonly path: string;
    };

/** The diagnostic category of each XSD constraint, as OCPP-J names them (ADR 0020 D3). */
const categories = {
  element: "structure",
  minOccurs: "occurrence",
  maxOccurs: "occurrence",
  type: "type",
  maxLength: "value",
  enumeration: "value",
  fractionDigits: "value",
} as const satisfies Record<SoapConstraint, SoapDiagnostic["category"]>;

/** The diagnostic of `constraint` at `path`, for the engine. */
export const diagnosticOf = (constraint: SoapConstraint, path: string): SoapDiagnostic => ({
  instancePath: path,
  keyword: constraint,
  category: categories[constraint],
});

class Invalid {
  constructor(
    readonly constraint: SoapConstraint,
    readonly path: string,
  ) {}
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const pointer = (path: string, token: string | number) =>
  `${path}/${String(token).replace(/~/g, "~0").replace(/\//g, "~1")}`;

/**
 * Checks a payload against the WSDL of the dialect, as OCPP-S defines the
 * message: the sequence of each complex type, the occurrences of its elements,
 * the lexical and value space of each XSD primitive (an `xsd:int` is 32 bits, an
 * `xsd:dateTime` is XSD 1.0's), and the facets of the simple types: `maxLength`
 * in characters, `enumeration`, `fractionDigits`. Not the OCPP-J validation of
 * `/validation/v16`: where the WSDL and the JSON schema differ, the WSDL decides
 * here (docs/soap.md, "OCPP-S validation").
 *
 * A payload is the JSON value `decodeSoap` reads and the encoders write: a member
 * absent or `undefined` is an element absent, an empty list an optional list
 * absent. Whether a string is text XML can carry is the encoder's to refuse.
 * Never throws for JSON data; a payload built in code with a throwing getter or
 * a `Proxy` can still throw while it is read.
 *
 * @throws TypeError when `requester` is not a role, `kind` not a payload kind, or
 * `action` not a string.
 */
export function validateSoapPayload(
  dialect: SoapDialect,
  target: SoapPayloadTarget,
  payload: unknown,
): Result<void, SoapValidationFailure> {
  const { requester, action, kind } = target;
  if (requester !== "csms" && requester !== "station") {
    throw new TypeError('requester must be "csms" or "station"');
  }
  if (kind !== "request" && kind !== "response") {
    throw new TypeError('kind must be "request" or "response"');
  }
  if (typeof action !== "string") throw new TypeError("An action is a string");
  const service = dialect.services[requester === "station" ? "csms" : "station"];
  if (!Object.hasOwn(service.operations, action)) {
    return { ok: false, error: { reason: "unknown-action" } };
  }
  try {
    checkComplex(service, service.operations[action]![kind].type, payload, "");
    return { ok: true, value: undefined };
  } catch (error) {
    if (!(error instanceof Invalid)) throw error;
    const { constraint, path } = error;
    return { ok: false, error: { reason: "invalid-payload", constraint, path } };
  }
}

function checkComplex(service: SoapService, type: string, value: unknown, path: string): void {
  const fields = service.types[type]!;
  if (!isRecord(value)) throw new Invalid("type", path);
  for (const key of Object.keys(value)) {
    if (!fields.some((field) => field.name === key))
      throw new Invalid("element", pointer(path, key));
  }
  for (const field of fields) {
    const member = Object.hasOwn(value, field.name) ? value[field.name] : undefined;
    const at = pointer(path, field.name);
    if (member === undefined) {
      if (field.optional) continue;
      throw new Invalid("minOccurs", at);
    }
    if (!field.list) {
      if (Array.isArray(member)) throw new Invalid("maxOccurs", at);
      checkField(service, field, member, at);
      continue;
    }
    if (!Array.isArray(member)) throw new Invalid("type", at);
    if (member.length === 0 && !field.optional) throw new Invalid("minOccurs", at);
    // An index, not `forEach`: a hole of a sparse array is a missing item.
    for (let index = 0; index < member.length; index += 1) {
      checkField(service, field, member[index], pointer(at, index));
    }
  }
}

function checkField(service: SoapService, field: SoapField, value: unknown, path: string): void {
  if (Object.hasOwn(service.types, field.type)) {
    checkComplex(service, field.type, value, path);
    return;
  }
  if (!isPrimitive(field.type, value)) throw new Invalid("type", path);
  // A code point is a character of XML (XML 1.0 §2.2), whatever its UTF-16 length.
  if (field.maxLength !== undefined && [...(value as string)].length > field.maxLength) {
    throw new Invalid("maxLength", path);
  }
  if (field.enumeration !== undefined && !field.enumeration.includes(value as string)) {
    throw new Invalid("enumeration", path);
  }
  if (
    field.fractionDigits !== undefined &&
    fractionDigits(value as number) > field.fractionDigits
  ) {
    throw new Invalid("fractionDigits", path);
  }
}

// `type` is a primitive of the dialect: the generator admits no other.
function isPrimitive(type: string, value: unknown): boolean {
  if (type === "string") return typeof value === "string";
  if (type === "anyURI") {
    return typeof value === "string" && collapse(value) === value && isAnyUri(value);
  }
  if (type === "dateTime") return typeof value === "string" && isDateTime(value);
  if (type === "integer") return Number.isInteger(value) && isInt32(value as number);
  if (type === "decimal") return typeof value === "number" && Number.isFinite(value);
  return typeof value === "boolean";
}

/** The fraction digits of the decimal the encoder writes for `value`. */
const fractionDigits = (value: number) => fractionDigitsOf(plainDecimal(value));
