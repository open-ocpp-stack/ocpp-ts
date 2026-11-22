import type { Version } from "../model/index.js";
import {
  arity,
  bodyViolation,
  isNonEmptyString,
  isObject,
  isVersion,
  maxMessageIdLength,
  signedCallArity,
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
 * runtime, so a frame that bypassed the types comes back as a refusal.
 *
 * Every value the frame carries must be one JSON writes unchanged: for
 * JSON-representable data, the text decodes back to an equal frame.
 * `undefined` (a property or an array element, holes included), a
 * non-finite number, a function, a symbol,
 * a bigint, a cycle, or an object whose prototype is neither
 * `Object.prototype` nor `null` (a `Date`, a `Map`, a class instance, a boxed
 * primitive) is refused as `invalid-payload`, and the message names its JSON
 * pointer in the frame (RFC 6901). An object with a `toJSON` method is
 * refused for that method.
 *
 * This does not yet guarantee JavaScript object identity: own symbol-keyed
 * properties, non-enumerable own properties, non-index array properties and
 * signed zero (`-0`) are dropped or normalised by JSON serialisation, tracked
 * in https://github.com/open-ocpp-stack/ocpp-ts/issues/77.
 *
 * Never throws for a bad frame; throws `TypeError` only for an unknown
 * version.
 */
export function encodeFrame<V extends Version>(
  frame: NoInfer<EncodableFrame<V>>,
  options: { readonly version: V },
): EncodeResult {
  const { version } = options;
  if (!isVersion(version)) throw new TypeError(`Unknown OCPP version "${String(version)}"`);
  try {
    // The envelope is checked first so that its reasons stay the decoder's;
    // the walk then refuses what JSON would drop or rewrite, and the
    // serialised snapshot is checked so that the text is what the decoder accepts.
    const refusal = check(frame, version) ?? alteredValue(frame);
    if (refusal) return refusal;
    const raw = JSON.stringify(frame);
    return check(JSON.parse(raw), version) ?? { ok: true, raw };
  } catch {
    // Throwing getters, Proxy traps, and a nesting deeper than JSON.stringify's stack.
    return refuse("invalid-payload", "Frame contains values JSON cannot represent");
  }
}

/** A value awaiting the walk, with the link to build its pointer on refusal only. */
type Visit = {
  readonly value: unknown;
  readonly key: string;
  readonly parent: Visit | undefined;
};

/** Leaving an object or array: it is no longer an ancestor. */
type Leave = { readonly leave: object };

function pointer(visit: Visit): string {
  const segments: string[] = [];
  for (let at: Visit | undefined = visit; at?.parent; at = at.parent) {
    segments.push(`/${at.key.replaceAll("~", "~0").replaceAll("/", "~1")}`);
  }
  return segments.reverse().join("");
}

function alteration(value: unknown, ancestors: ReadonlySet<object>): string | undefined {
  switch (typeof value) {
    case "string":
    case "boolean":
      return undefined;
    case "number":
      return Number.isFinite(value) ? undefined : `${value}, which JSON writes as null`;
    case "undefined":
      return "undefined, which JSON drops or writes as null";
    case "function":
    case "symbol":
      return `a ${typeof value}, which JSON drops or writes as null`;
    case "bigint":
      return "a bigint, which JSON cannot write";
    default:
      if (value === null) return undefined;
      if (ancestors.has(value as object)) return "a cycle, which JSON cannot write";
      if (Array.isArray(value)) return undefined;
      const prototype: unknown = Object.getPrototypeOf(value);
      return prototype === Object.prototype || prototype === null
        ? undefined
        : "not a plain object, which JSON rewrites";
  }
}

/**
 * Walks every value of the frame without recursion (a deep payload cannot
 * exhaust the stack here) and refuses the first one JSON would alter.
 * Objects are read through `Object.keys`, as `JSON.stringify` reads them.
 */
function alteredValue(frame: unknown): Refusal | undefined {
  const ancestors = new Set<object>();
  const stack: (Visit | Leave)[] = [{ value: frame, key: "", parent: undefined }];
  for (let item = stack.pop(); item; item = stack.pop()) {
    if ("leave" in item) {
      ancestors.delete(item.leave);
      continue;
    }
    const { value } = item;
    const problem = alteration(value, ancestors);
    if (problem) return refuse("invalid-payload", `Value at ${pointer(item)} is ${problem}`);
    if (value === null || typeof value !== "object") continue;
    ancestors.add(value);
    stack.push({ leave: value });
    const record = value as Record<string, unknown>;
    // Indexed reads so that holes are seen as undefined; pushed in reverse to visit in order.
    const keys = Array.isArray(value)
      ? Array.from({ length: value.length }, (_, index) => String(index))
      : Object.keys(value);
    for (let index = keys.length - 1; index >= 0; index--) {
      const key = keys[index] as string;
      stack.push({ value: record[key], key, parent: item });
    }
  }
  return undefined;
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
  const violation = bodyViolation(frame, type, signed);
  if (violation) return refuse(violation.reason, violation.message);
  // A signed CALL is type 2.
  if (type === 2 || type === 3 || type === 6) return undefined;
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
