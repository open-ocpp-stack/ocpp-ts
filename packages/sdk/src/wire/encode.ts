import type { Version } from "../model/index.js";
import {
  arity,
  isNonEmptyString,
  isObject,
  isSignedAction,
  isVersion,
  maxMessageIdLength,
  signedCallArity,
  signedSuffix,
  versionRules,
} from "./frames.js";
import type { EncodableFrame, EncodeReason, EncodeResult } from "./frames.js";

type Refusal = Extract<EncodeResult, { ok: false }>;

function refuse(reason: EncodeReason, message: string): Refusal {
  return { ok: false, reason, message };
}

/**
 * Encodes one frame as OCPP-J text for a negotiated version. The frame type
 * only admits the kinds and error codes `V` defines; the same checks run at
 * runtime, so a frame that bypassed the types comes back as a refusal. Never
 * throws for a bad frame; throws `TypeError` only for an unknown version.
 */
export function encodeFrame<V extends Version>(
  frame: NoInfer<EncodableFrame<V>>,
  options: { readonly version: V },
): EncodeResult {
  const { version } = options;
  if (!isVersion(version)) throw new TypeError(`Unknown OCPP version "${String(version)}"`);
  try {
    // The given frame is checked so that JSON's silent rewrites (undefined
    // or a function becoming null) are refused; the serialised snapshot is
    // checked so that what `toJSON` produced is what the decoder accepts.
    const before = check(frame, version);
    if (before) return before;
    const raw = JSON.stringify(frame);
    return check(JSON.parse(raw), version) ?? { ok: true, raw };
  } catch {
    // BigInt values, cycles, throwing getters and Proxy traps.
    return refuse("invalid-payload", "Frame contains values JSON cannot represent");
  }
}

function check(value: unknown, version: Version): Refusal | undefined {
  const rules = versionRules[version];
  if (!Array.isArray(value)) return refuse("unknown-message-type", "Frame is not an array");
  const frame: readonly unknown[] = value;
  const [type, id] = frame;
  if (typeof type !== "number" || arity[type] === undefined) {
    return refuse("unknown-message-type", "Message type is not a known OCPP-J message type");
  }
  // A 5-element CALL is signed (P4 §7.1); the version must define both.
  const signed = type === 2 && frame.length === signedCallArity;
  if (!rules.messageTypes.includes(type) || (signed && !rules.signedCall)) {
    const kind = signed ? "Signed messages are" : `Message type ${type} is`;
    return refuse("unsupported-message-type", `${kind} not defined in OCPP ${version}`);
  }
  if (frame.length !== arity[type] && !signed) {
    return refuse(
      "invalid-arity",
      `Message type ${type} expects ${arity[type]} elements, got ${frame.length}`,
    );
  }
  if (!isNonEmptyString(id) || id.length > maxMessageIdLength) {
    return refuse(
      "invalid-message-id",
      `Message id is not a string of 1 to ${maxMessageIdLength} characters`,
    );
  }
  if (signed) {
    const [, , extension, signedAction, signedPayload] = frame;
    if (!isSignedAction(signedAction)) {
      return refuse(
        "invalid-action",
        `Signed action is not a string ending with "${signedSuffix}"`,
      );
    }
    if (!isObject(extension) || !isObject(signedPayload)) {
      return refuse("invalid-payload", "Signed extension and payload are not JSON objects");
    }
    return undefined;
  }
  if ((type === 2 || type === 6) && !isNonEmptyString(frame[2])) {
    return refuse("invalid-action", "Action is not a non-empty string");
  }
  if (type === 2 || type === 3 || type === 6) {
    const payload = type === 3 ? frame[2] : frame[3];
    if (payload !== null && !isObject(payload)) {
      return refuse("invalid-payload", "Payload is not a JSON object or null");
    }
    return undefined;
  }
  // Error frames (4, 5): the code table is enforced on encode only.
  const [, , code, description, details] = frame;
  const codes: readonly string[] = rules.errorCodes;
  if (typeof code !== "string" || !codes.includes(code)) {
    return refuse("invalid-error", `Error code is not an RPC error code of OCPP ${version}`);
  }
  const { maxDescriptionLength = Infinity } = rules;
  if (typeof description !== "string" || description.length > maxDescriptionLength) {
    return refuse("invalid-error", "Error description is not a string within the length limit");
  }
  if (!isObject(details)) return refuse("invalid-error", "Error details are not a JSON object");
  return undefined;
}
