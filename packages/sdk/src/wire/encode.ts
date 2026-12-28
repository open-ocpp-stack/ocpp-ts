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
 * The text is that of the frame's JSON projection: the own enumerable
 * string-keyed properties of its objects and the indices of its arrays, each
 * read once. Symbol-keyed and non-enumerable properties and non-index array
 * properties are omitted, `-0` is written `0`, and prototypes, accessors and
 * shared references are not kept. The text decodes to a frame equal to that
 * projection.
 *
 * A value JSON would drop, rewrite or write unchecked is refused as
 * `invalid-payload`, and the message names its JSON pointer in the frame
 * (RFC 6901): `undefined` (a property or an array element, holes included), a
 * non-finite number, a function, a symbol, a bigint, a cycle, an object whose
 * prototype is neither `Object.prototype` nor `null` (a `Date`, a `Map`, a
 * class instance, a boxed primitive), or a `JSON.rawJSON` value. So is a
 * callable `toJSON`, own, hidden or inherited, and a `toJSON` getter on
 * `Array.prototype` or `Object.prototype`, whatever it returns. A frame that
 * cannot be read, or that nests past the limit of the runtime's
 * `JSON.stringify`, is refused without a pointer.
 *
 * The id of a CALLERROR or CALLRESULTERROR may be over 36 characters, so that
 * the answer `decodeFrame` owes to such an id can be written. The peer's id is
 * echoed as it came; no other frame may carry one.
 *
 * Never throws for a bad frame; throws `TypeError` only for an unknown
 * version.
 */
export function encodeFrame<V extends Version>(
  frame: NoInfer<EncodableFrame<V>>,
  options: { readonly version: V },
): EncodeResult {
  const encoded = writeElements(frame, options);
  return encoded.ok ? { ok: true, raw: encoded.raw } : encoded;
}

/**
 * As {@link encodeFrame}, with the elements of the frame as their receiver reads them: equal
 * to `JSON.parse(raw)`, and like it a tree, where no object is held twice, even one that the
 * frame shares. No one else has them.
 */
export function encodeElements<V extends Version>(
  frame: NoInfer<EncodableFrame<V>>,
  options: { readonly version: V },
): Encoded | Refusal {
  const written = writeElements(frame, options);
  if (!written.ok || !written.shares) return written;
  // The text has each reference written out: read back, each has an object of its own.
  return { ...written, elements: JSON.parse(written.raw) as unknown[] };
}

type Encoded = Extract<EncodeResult, { ok: true }> & { readonly elements: readonly unknown[] };

/** What {@link encodeElements} gives, but that `elements` hold an object twice when it `shares`. */
function writeElements(
  frame: EncodableFrame<Version>,
  options: { readonly version: Version },
): (Encoded & { readonly shares: boolean }) | Refusal {
  const { version } = options;
  if (!isVersion(version)) throw new TypeError(`Unknown OCPP version "${String(version)}"`);
  try {
    if (!Array.isArray(frame)) return refuse("unknown-message-type", "Frame is not an array");
    const source: readonly unknown[] = frame;
    // Each value of the frame is read once, here or by the walk: the text is
    // that of the values checked. The envelope is checked first so that its
    // reasons stay the decoder's; the walk then refuses what JSON would drop
    // or rewrite.
    const { length } = source;
    const elements = readEnvelope(source, length);
    const copied = check(elements, length, version) ?? copyInto(elements, source);
    if (!copied.ok) return copied;
    return { ok: true, raw: JSON.stringify(elements), elements, shares: copied.shares };
  } catch {
    // Throwing getters, Proxy traps, and a nesting deeper than JSON.stringify's stack.
    return refuse("invalid-payload", "Frame contains values JSON cannot represent");
  }
}

/**
 * The elements of a frame, as many as the longest frame has. One whose read
 * throws throws again when `check` needs it, so it does not pre-empt a refusal
 * of the elements before it.
 */
function readEnvelope(source: readonly unknown[], length: number): unknown[] {
  const elements: unknown[] = [];
  // Error frames, unsigned, have as many elements as a signed CALL.
  for (let index = 0; index < length && index < signedCallArity; index++) {
    try {
      elements.push(source[index]);
    } catch (error) {
      Object.defineProperty(elements, index, {
        get() {
          throw error;
        },
      });
    }
  }
  return elements;
}

/** A place in the frame, with the links to build its pointer on refusal only. */
type Visit = {
  readonly key: string | number;
  readonly parent: Visit | undefined;
};

/** An object or array being walked: the values of `copy` before `next` are accepted. */
type Level = Visit & {
  readonly parent: Level | undefined;
  readonly source: object;
  /** Holds the values read of `source`, each replaced by its own copy as it is accepted. */
  readonly copy: Slots;
  /** Of an object; an array has none. */
  readonly keys: readonly string[] | undefined;
  readonly length: number;
  next: number;
};

/** An object or an array, by its own keys: nothing else is ever read or written of it. */
type Slots = Record<string | number, unknown>;

/** The copy of each source visited; one without a copy yet is an ancestor. */
type Copies = Map<object, object | undefined>;

function pointer(visit: Visit): string {
  const segments: string[] = [];
  for (let at: Visit | undefined = visit; at?.parent; at = at.parent) {
    segments.push(`/${String(at.key).replaceAll("~", "~0").replaceAll("/", "~1")}`);
  }
  return segments.reverse().join("");
}

function isReference(value: unknown): value is object {
  return value !== null && typeof value === "object";
}

/** `JSON.isRawJSON`, where the runtime has it: elsewhere there is no raw JSON. */
function isRawJson(value: unknown): boolean {
  const json: JSON & { readonly isRawJSON?: (value: unknown) => boolean } = JSON;
  return json.isRawJSON?.(value) ?? false;
}

function alteration(value: unknown, copies: Copies): string | undefined {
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
      if (copies.has(value as object)) return "a cycle, which JSON cannot write";
      if (Array.isArray(value)) return undefined;
      if (isRawJson(value)) return "a JSON.rawJSON value, which JSON writes unchecked";
      const prototype: unknown = Object.getPrototypeOf(value);
      return prototype === Object.prototype || prototype === null
        ? undefined
        : "not a plain object, which JSON rewrites";
  }
}

function refuseValue(at: Visit, problem: string): Refusal {
  return refuse("invalid-payload", `Value at ${pointer(at)} is ${problem}`);
}

function refuseToJson(at: Visit): Refusal {
  return refuseValue(
    { key: "toJSON", parent: at },
    "a toJSON method or accessor, which JSON calls",
  );
}

/** Whether `JSON.stringify` would find a `toJSON` method to call on `value`. */
function hasToJsonMethod(value: unknown): boolean {
  return typeof (value as { readonly toJSON?: unknown }).toJSON === "function";
}

/**
 * Whether ordinary objects could inherit a `toJSON` method from `prototype`.
 * Unlike a property read this runs no user code: a getter would get a copy as
 * `this`, and can return something else when `JSON.stringify` reads it again.
 * `hasOwn`, because a descriptor inherits from `Object.prototype` too.
 */
function providesToJson(prototype: object): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "toJSON");
  if (!descriptor) return false;
  return Object.hasOwn(descriptor, "get")
    ? descriptor.get !== undefined
    : typeof descriptor.value === "function";
}

/**
 * The properties `keys` of `record`, each read once and in order, as own properties of an
 * ordinary object. A name that this object inherits is defined, not assigned: `__proto__`
 * is a key like any other, and no setter of `Object.prototype` runs.
 */
function readRecord(record: Readonly<Slots>, keys: readonly string[]): Slots {
  const copy: Slots = {};
  for (const key of keys) {
    const value = record[key];
    if (key in copy) {
      Object.defineProperty(copy, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else copy[key] = value;
  }
  return copy;
}

/**
 * Walks every value of the frame without recursion (a deep payload cannot
 * exhaust the stack here), refuses the first one JSON would alter, and
 * replaces each object and array in `elements` by a copy of its checked
 * values. All the values of an object are read as the walk enters it.
 *
 * The copies are ordinary objects: V8 serialises null-prototype ones
 * recursively, hence less deep.
 *
 * An object met again is walked once, and `shares` tells that its one copy is held at each
 * of its places: to copy it again there could take a time exponential in the depth.
 */
function copyInto(
  elements: unknown[],
  source: readonly unknown[],
): { readonly ok: true; readonly shares: boolean } | Refusal {
  const copies: Copies = new Map();
  let shares = false;
  /** Where `toJSON` is not among the values copied: inherited, hidden, or on an array. */
  const withoutToJsonKey: Level[] = [];

  function enter(
    key: Level["key"],
    parent: Level["parent"],
    object: object,
    keys: Level["keys"],
    copy: object,
  ): Level {
    const length = keys ? keys.length : (copy as readonly unknown[]).length;
    const level = { key, parent, source: object, copy: copy as Slots, keys, length, next: 0 };
    copies.set(object, undefined);
    if (!keys?.includes("toJSON")) withoutToJsonKey.push(level);
    return level;
  }

  const root = enter("", undefined, source, undefined, elements);
  let level: Level | undefined = root;
  while (level) {
    const { copy, keys, next }: Level = level;
    if (next === level.length) {
      copies.set(level.source, copy);
      if (level.parent) level.parent.copy[level.key] = copy;
      level = level.parent;
      continue;
    }
    level.next = next + 1;
    const key = keys ? keys[next]! : next;
    const value = copy[key];
    // A shared reference, not a cycle: copied already.
    const copied = isReference(value) ? copies.get(value) : undefined;
    if (copied) {
      copy[key] = copied;
      shares = true;
      continue;
    }
    const problem = alteration(value, copies);
    if (problem) return refuseValue({ key, parent: level }, problem);
    // As its text is read.
    if (Object.is(value, -0)) copy[key] = 0;
    if (!isReference(value)) continue;
    if (Array.isArray(value)) {
      const array: readonly unknown[] = value;
      // Indexed reads so that holes are seen as undefined.
      const { length } = array;
      const read = Array.from({ length }, (_, index) => array[index]);
      level = enter(key, level, array, undefined, read);
    } else {
      const names = Object.keys(value);
      level = enter(key, level, value, names, readRecord(value as Readonly<Slots>, names));
    }
  }
  // After the walk, so that any other refusal comes first.
  for (const level of withoutToJsonKey) {
    if (hasToJsonMethod(level.source)) return refuseToJson(level);
  }
  // Last: the copies inherit a method that a getter installed during the walk,
  // or that a source with another prototype did not. No user code may run from
  // here until JSON.stringify has read them.
  return providesToJson(Array.prototype) || providesToJson(Object.prototype)
    ? refuseToJson(root)
    : { ok: true, shares };
}

/** `frame` may hold fewer elements than `length`, the one the source declares. */
function check(frame: readonly unknown[], length: number, version: Version): Refusal | undefined {
  const rules = versionRules[version];
  const [type, id] = frame;
  if (typeof type !== "number" || arity[type] === undefined) {
    return refuse("unknown-message-type", "Message type is not a known OCPP-J message type");
  }
  // A 5-element CALL is signed (P4 §7.1); the version must define both.
  const signed = type === 2 && length === signedCallArity;
  if (!rules.messageTypes.includes(type) || (signed && !rules.signedCall)) {
    const kind = signed ? "Signed messages are" : `Message type ${type} is`;
    return refuse("unsupported-message-type", `${kind} not defined in OCPP ${version}`);
  }
  if (length !== arity[type] && !signed) {
    return refuse(
      "invalid-arity",
      `Message type ${type} expects ${arity[type]} elements, got ${length}`,
    );
  }
  // An error frame carries the id of the message it answers, too long as it may be:
  // `decodeFrame` owes that answer.
  const answersId = type === 4 || type === 5;
  if (!isNonEmptyString(id) || (id.length > maxMessageIdLength && !answersId)) {
    return refuse(
      "invalid-message-id",
      answersId
        ? "Message id is not a non-empty string"
        : `Message id is not a string of 1 to ${maxMessageIdLength} characters`,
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
