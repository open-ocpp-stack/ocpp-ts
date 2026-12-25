import type { Version } from "../model/index.js";
import {
  arity,
  bodyViolation,
  isNonEmptyString,
  isObject,
  isVersion,
  maxMessageIdLength,
  signedCallArity,
  unreadableMessageId as unreadableId,
  versionRules,
} from "./frames.js";
import type {
  DecodeResult,
  DiagnosticReason,
  DueResponse,
  FrameDiagnostic,
  FrameFor,
  RpcErrorCode,
} from "./frames.js";

const ignore = Object.freeze({ kind: "ignore" } as const);

type AnyDue = DueResponse<Version>;
type AnyCode = RpcErrorCode<Version>;
type Rules = (typeof versionRules)[Version];

function callError(messageId: string, code: AnyCode): AnyDue {
  return { kind: "call-error", messageId, code };
}

/** CALLRESULTERROR owed for a malformed CALLRESULT, or ignore (P2-21 FR.06). */
function resultRefusal(
  rules: Rules,
  messageId: string,
  code: "wrapperCode" | "payloadCode",
): AnyDue {
  if (!rules.callResultError) return ignore;
  return { kind: "call-result-error", messageId, code: rules[code] };
}

/** Response owed for a refused CALL or CALLRESULT whose id is read; other types are ignored. */
function owedFor(
  rules: Rules,
  type: number,
  messageId: string,
  code: "wrapperCode" | "payloadCode",
): AnyDue {
  if (type === 2) return callError(messageId, rules[code]);
  if (type === 3) return resultRefusal(rules, messageId, code);
  return ignore;
}

/** Rows 1-2: the frame could not be read at all (P4 §4.2.3 "-1" rule; not specified on 1.6). */
function unreadable(rules: Rules): AnyDue {
  return rules.unreadable ? callError(unreadableId, rules.unreadable.code) : ignore;
}

/**
 * Row 5: an id that cannot be read is answered, if at all, with "-1". One that is
 * only too long is read: its answer carries it, as "the exact same id" does (P4 §4.1.4).
 */
function refusedMessageId(rules: Rules, type: number, id: unknown): AnyDue {
  if (isNonEmptyString(id)) return owedFor(rules, type, id, "wrapperCode");
  if (!rules.unreadable?.messageTypes.includes(type)) return ignore;
  if (type !== 3) return unreadable(rules);
  return { kind: "call-result-error", messageId: unreadableId, code: rules.unreadable.code };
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
  // Undefined until the text is read as JSON, which never gives `undefined`.
  let value: unknown;
  const refuse = (
    reason: DiagnosticReason,
    message: string,
    response: AnyDue,
    evidence: { messageType?: number; messageId?: string } = {},
  ): DecodeResult<Version> => {
    const diagnostic: FrameDiagnostic<Version> = { reason, message, ...evidence, response };
    return { ok: false, raw, diagnostic, ...(value !== undefined && { value }) };
  };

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
  // Row 5: unreadable id (P4 §4.2.3, §4.3, P2-21 FR.06; empty: not specified), or
  // one too long, which J16 and P4 §4.2.3 name among the uses of a CALLERROR.
  if (!isNonEmptyString(id) || id.length > maxMessageIdLength) {
    return fail(
      "invalid-message-id",
      `Message id is not a string of 1 to ${maxMessageIdLength} characters`,
      refusedMessageId(rules, type, id),
    );
  }
  const owed = (code: "wrapperCode" | "payloadCode") => owedFor(rules, type, id, code);
  // Row 6: wrong element count; a 5-element CALL is signed where the version allows it.
  const signed = type === 2 && rules.signedCall && frame.length === signedCallArity;
  if (frame.length !== arity[type] && !signed) {
    return fail(
      "invalid-arity",
      `Message type ${type} expects ${arity[type]} elements, got ${frame.length}`,
      owed("wrapperCode"),
    );
  }
  // Rows 7-8 (signed CALL included; a signed CALL is type 2, so row 9 never sees it).
  const violation = bodyViolation(frame, type, signed);
  if (violation) return fail(violation.reason, violation.message, owed(violation.code));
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
