import type { Version } from "../model/index.js";
import { versionRules } from "./frames.js";
import type {
  DecodeResult,
  DiagnosticReason,
  DueResponse,
  FrameDiagnostic,
  FrameFor,
  RpcErrorCode,
} from "./frames.js";

const maxMessageIdLength = 36; // J16 §4.1.4, P4-201/P4-21 §4.1.4
const unreadableId = "-1"; // P4 §4.2.3

// Expected element count per message type (J16 §4.2.1-4.2.3, P4 §4.2.1-4.2.4).
const arity: Readonly<Record<number, number>> = { 2: 4, 3: 3, 4: 5, 5: 5, 6: 4 };
const signedCallArity = 5; // P4-201/P4-21 §7.1
const signedSuffix = "-Signed"; // P4-201/P4-21 §7.1, case-sensitive (§4.1.6)

const ignore = Object.freeze({ kind: "ignore" } as const);

type AnyDue = DueResponse<Version>;
type AnyCode = RpcErrorCode<Version>;
type Rules = (typeof versionRules)[Version];

function isVersion(value: unknown): value is Version {
  return typeof value === "string" && Object.hasOwn(versionRules, value);
}

function isObject(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isSignedAction(value: unknown): boolean {
  return (
    typeof value === "string" && value.length > signedSuffix.length && value.endsWith(signedSuffix)
  );
}

function callError(messageId: string, code: AnyCode): AnyDue {
  return { kind: "call-error", messageId, code };
}

/** CALLRESULTERROR owed for a malformed CALLRESULT, or ignore (P2-21 FR.06). */
function resultRefusal(rules: Rules, messageId: string, code: AnyCode): AnyDue {
  if (!rules.callResultError) return ignore;
  // Only versions with `callResultError` reach here, and their codes are 2.1 codes.
  return { kind: "call-result-error", messageId, code: code as RpcErrorCode<"2.1"> };
}

/** Rows 1-2: the frame could not be read at all (P4 §4.2.3 "-1" rule; not specified on 1.6). */
function unreadable(rules: Rules): AnyDue {
  return rules.unreadable ? callError(unreadableId, rules.unreadable.code) : ignore;
}

/**
 * Decodes one OCPP-J text frame for a negotiated version. Never throws for a
 * string input: refusals come back as a diagnostic carrying the response the
 * receiver owes the peer. Throws `TypeError` only for an unknown version.
 */
export function decodeFrame<V extends Version>(
  raw: string,
  options: { readonly version: V },
): DecodeResult<V> {
  const { version } = options;
  if (!isVersion(version)) throw new TypeError(`Unknown OCPP version "${String(version)}"`);
  return decode(raw, version) as DecodeResult<V>;
}

function decode(raw: string, version: Version): DecodeResult<Version> {
  const rules: Rules = versionRules[version];
  const refuse = (
    reason: DiagnosticReason,
    message: string,
    response: AnyDue,
    evidence: { messageType?: number; messageId?: string } = {},
  ): DecodeResult<Version> => {
    const diagnostic: FrameDiagnostic<Version> = { reason, message, ...evidence, response };
    return { ok: false, raw, diagnostic };
  };

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return refuse("invalid-json", "Frame is not valid JSON", unreadable(rules));
  }
  if (!Array.isArray(value)) {
    return refuse("not-an-array", "Frame is not a JSON array", unreadable(rules));
  }

  const frame: readonly unknown[] = value;
  const [type, id] = frame;
  const evidence: { messageType?: number; messageId?: string } = {};
  if (typeof type === "number") evidence.messageType = type;
  if (typeof id === "string") evidence.messageId = id;
  const fail = (reason: DiagnosticReason, message: string, response: AnyDue = ignore) =>
    refuse(reason, message, response, evidence);

  // Row 3: J16 §4.1.3, E201 §4.1, E21 §4.1 — unknown types are ignored.
  if (typeof type !== "number" || arity[type] === undefined) {
    return fail("unknown-message-type", "Message type is not a known OCPP-J message type");
  }
  // Row 4: known OCPP-J type the negotiated version does not define.
  if (!rules.messageTypes.includes(type)) {
    return fail(
      "unsupported-message-type",
      `Message type ${type} is not defined in OCPP ${version}`,
    );
  }
  // Row 5: unreadable id (P4 §4.2.3, §4.3; empty or too long: not specified).
  if (!isNonEmptyString(id) || id.length > maxMessageIdLength) {
    return fail(
      "invalid-message-id",
      `Message id is not a string of 1 to ${maxMessageIdLength} characters`,
      rules.unreadable?.messageTypes.includes(type)
        ? callError(unreadableId, rules.unreadable.code)
        : ignore,
    );
  }
  // Row 6: wrong element count; a 5-element CALL is signed where the version allows it.
  const signed = type === 2 && rules.signedCall && frame.length === signedCallArity;
  if (frame.length !== arity[type] && !signed) {
    const message = `Message type ${type} expects ${arity[type]} elements, got ${frame.length}`;
    if (type === 2) return fail("invalid-arity", message, callError(id, rules.wrapperCode));
    if (type === 3)
      return fail("invalid-arity", message, resultRefusal(rules, id, rules.wrapperCode));
    return fail("invalid-arity", message);
  }
  // Rows 7-8 for a signed CALL (P4 §7.1); the JWS is not inspected (#54).
  if (signed) {
    const [, , extension, signedAction, signedPayload] = frame;
    if (!isSignedAction(signedAction)) {
      return fail(
        "invalid-action",
        `Signed action is not a string ending with "${signedSuffix}"`,
        callError(id, rules.wrapperCode),
      );
    }
    if (!isObject(extension) || !isObject(signedPayload)) {
      return fail(
        "invalid-payload",
        "Signed extension and payload are not JSON objects",
        callError(id, rules.payloadCode),
      );
    }
    return { ok: true, raw, frame: frame as FrameFor<Version> };
  }
  // Row 7: action (types 2 and 6). SEND is never answered (P4-21 §4.2.4).
  if ((type === 2 || type === 6) && !isNonEmptyString(frame[2])) {
    return fail(
      "invalid-action",
      "Action is not a non-empty string",
      type === 2 ? callError(id, rules.wrapperCode) : ignore,
    );
  }
  // Row 8: payload object or null (J16 Table 4, P4 §4.1.5).
  if (type === 2 || type === 3 || type === 6) {
    const payload = type === 3 ? frame[2] : frame[3];
    if (payload !== null && !isObject(payload)) {
      const message = "Payload is not a JSON object or null";
      // J16 Table 7 FormationViolation; P4-201 §4.3 ProtocolError ("not conform the PDU structure").
      if (type === 2) return fail("invalid-payload", message, callError(id, rules.payloadCode));
      if (type === 3) {
        return fail("invalid-payload", message, resultRefusal(rules, id, rules.payloadCode));
      }
      return fail("invalid-payload", message);
    }
  }
  // Row 9: error frames are never answered with an error (not specified).
  if (type === 4 || type === 5) {
    const [, , code, description, details] = frame;
    const { maxDescriptionLength = Infinity } = rules;
    if (
      typeof code !== "string" ||
      typeof description !== "string" ||
      description.length > maxDescriptionLength ||
      !isObject(details)
    ) {
      return fail(
        "invalid-error",
        "Error frame needs a string code, a string description and an object of details",
      );
    }
  }
  return { ok: true, raw, frame: frame as FrameFor<Version> };
}
