import type { Version } from "../model/index.js";
import type { Payload } from "./index.js";

// The pinned OCA sources hold no OCPP-J specification document and no JSON
// schema for OCPP 1.2 and 1.5. J16 §3.1.2 lists their subprotocol names (Table
// 1) and says that the JSON solution can be used for older versions, but gives
// no frames or payload schema for them. Their JSON bindings are derived from
// OCPP-J 1.6 (ADR 0008): every J16 rule below applies to them by that
// derivation, and their table rows are the 1.6 row.
// Frame shapes: J16 §4.2.1-4.2.3, P4-201 §4.2.1-4.2.3, P4-21 §4.2.1-4.2.4.
// CALL, CALLRESULT and SEND payloads may be `null` (J16 Table 4, P4 §4.1.5);
// error details are always objects ("MUST fill in an empty object").
export type CallFrame = readonly [
  type: 2,
  messageId: string,
  action: string,
  payload: Payload | null,
];
/**
 * Signed CALL of OCPP 2.0.1 and 2.1 (P4-201/P4-21 §7.1): the action carries the
 * `-Signed` suffix and `signedPayload` holds the flattened JWS. Decoded as is:
 * the JWS is neither extracted nor verified (follow-up: issue #54).
 */
export type SignedCallFrame = readonly [
  type: 2,
  messageId: string,
  extension: Payload,
  signedAction: `${string}-Signed`,
  signedPayload: Payload,
];
export type CallResultFrame = readonly [type: 3, messageId: string, payload: Payload | null];
/** `Code` narrows the error code; decoded frames keep any string (facts "spelling trap"). */
export type CallErrorFrame<Code extends string = string> = readonly [
  type: 4,
  messageId: string,
  code: Code,
  description: string,
  details: Payload,
];
export type CallResultErrorFrame<Code extends string = string> = readonly [
  type: 5,
  messageId: string,
  code: Code,
  description: string,
  details: Payload,
];
export type SendFrame = readonly [
  type: 6,
  messageId: string,
  action: string,
  payload: Payload | null,
];

/**
 * Frames each OCPP-J version defines (J16 §4.1.3, P4-201 §4.2 and §7.1, P4-21
 * §4.2 and §7.1), keyed by version; `Code` types the error codes. Supporting a
 * new version is one entry here.
 */
interface FramesByVersion<Code extends string> {
  "1.2": FramesByVersion<Code>["1.6"];
  "1.5": FramesByVersion<Code>["1.6"];
  "1.6": CallFrame | CallResultFrame | CallErrorFrame<Code>;
  "2.0.1": FramesByVersion<Code>["1.6"] | SignedCallFrame;
  "2.1": FramesByVersion<Code>["2.0.1"] | CallResultErrorFrame<Code> | SendFrame;
}

export type FrameFor<V extends Version> = FramesByVersion<string>[V];

export type OcppFrame = FrameFor<Version>;

/** A frame `encodeFrame` accepts for `V`: error codes come from `rpcErrorCodes[V]`. */
export type EncodableFrame<V extends Version> = FramesByVersion<RpcErrorCode<V>>[V];

/** Whether `V` defines CALLRESULTERROR, derived from the frame map. */
type HasCallResultError<V extends Version> =
  CallResultErrorFrame extends FrameFor<V> ? true : false;

const legacyCodes = Object.freeze([
  "NotImplemented",
  "NotSupported",
  "InternalError",
  "ProtocolError",
  "SecurityError",
  "FormationViolation",
  "PropertyConstraintViolation",
  "OccurenceConstraintViolation",
  "TypeConstraintViolation",
  "GenericError",
] as const);

const modernCodes = Object.freeze([
  "FormatViolation",
  "GenericError",
  "InternalError",
  "MessageTypeNotSupported",
  "NotImplemented",
  "NotSupported",
  "OccurrenceConstraintViolation",
  "PropertyConstraintViolation",
  "ProtocolError",
  "RpcFrameworkError",
  "SecurityError",
  "TypeConstraintViolation",
] as const);

/**
 * RPC error codes per OCPP version: J16 §4.2.3 Table 7 (misspellings kept by
 * J16E §5.1/§5.2), P4-201 §4.3 Table 8, P4-21 §4.3 Table 9.
 * `MessageTypeNotSupported` is deprecated by E201 §4.2 and E21 §4.3.
 */
export const rpcErrorCodes = Object.freeze({
  "1.2": legacyCodes,
  "1.5": legacyCodes,
  "1.6": legacyCodes,
  "2.0.1": modernCodes,
  "2.1": modernCodes,
} as const satisfies { readonly [V in Version]: readonly string[] });

export type RpcErrorCode<V extends Version> = (typeof rpcErrorCodes)[V][number];

/**
 * Whether `code` is in `rpcErrorCodes[version]`, narrowing a decoded error
 * code so the frame can be passed back to `encodeFrame`. The match is exact:
 * 1.6 and 2.x spellings differ (J16E §5.2). Throws `TypeError` on an unknown
 * version, like `decodeFrame` and `encodeFrame`.
 */
export function isRpcErrorCode<V extends Version>(
  version: V,
  code: string,
): code is RpcErrorCode<V> {
  if (!isVersion(version)) throw new TypeError(`Unknown OCPP version "${String(version)}"`);
  const codes: readonly string[] = rpcErrorCodes[version];
  return codes.includes(code);
}

/**
 * Decoder rules that differ between OCPP-J versions. Supporting a new version
 * is one entry in `versionRules`, never a new branch in the decoder.
 */
type VersionRules<V extends Version> = {
  /** Message type numbers defined for the version (J16 §4.1.3, P4 Table 3). */
  readonly messageTypes: readonly number[];
  /** A 5-element CALL is a signed message (P4 §7.1); otherwise it has the wrong arity. */
  readonly signedCall: boolean;
  /**
   * Answer owed, with id `"-1"` and `code` (P4 §4.2.3, §4.3), when a frame
   * cannot be read, and when one of `messageTypes` has an unreadable id. A
   * CALLERROR, but for a CALLRESULT: a CALLRESULTERROR (P2-21 FR.06 "SHALL"),
   * whose id no reply can match (P4-21 §4.1.4 "MUST"); `"-1"` on it is this
   * SDK's reading, P4-21 §4.2.3 defining it for a CALLERROR. Other types are
   * dropped, which the receiver "is allowed to" (P4-201 and P4-21 §4.2.3).
   * Absent: all such frames are ignored (not specified on 1.6, which cannot
   * set it).
   */
  readonly unreadable?: "RpcFrameworkError" extends RpcErrorCode<V>
    ? {
        readonly code: RpcErrorCode<V>;
        readonly messageTypes: readonly number[];
      }
    : never;
  /** Code for a CALL whose wrapper (arity, action) is malformed (by table description). */
  readonly wrapperCode: RpcErrorCode<V>;
  /** Code for a CALL whose payload is malformed ("not conform the PDU structure"). */
  readonly payloadCode: RpcErrorCode<V>;
  /** A malformed CALLRESULT owes a CALLRESULTERROR (P2-21 FR.06); otherwise ignored. */
  readonly callResultError: HasCallResultError<V>;
  /** ErrorDescription limit (P4 Table 7 `string[255]`); absent when the spec sets none. */
  readonly maxDescriptionLength?: number;
  readonly errorCodes: (typeof rpcErrorCodes)[V];
};

// 2.0.1 has no CALLRESULTERROR to answer a CALLRESULT with: it drops one.
const unreadable201 = Object.freeze({
  code: "RpcFrameworkError",
  messageTypes: Object.freeze([2]),
} as const);

const unreadable21 = Object.freeze({
  code: "RpcFrameworkError",
  messageTypes: Object.freeze([2, 3]),
} as const);

const legacyRules = Object.freeze({
  messageTypes: Object.freeze([2, 3, 4]),
  signedCall: false,
  wrapperCode: "FormationViolation",
  payloadCode: "FormationViolation",
  callResultError: false,
  errorCodes: legacyCodes,
} as const);

export const versionRules: { readonly [V in Version]: VersionRules<V> } = Object.freeze({
  "1.2": legacyRules,
  "1.5": legacyRules,
  "1.6": legacyRules,
  "2.0.1": Object.freeze({
    messageTypes: Object.freeze([2, 3, 4]),
    signedCall: true,
    unreadable: unreadable201,
    wrapperCode: "RpcFrameworkError",
    payloadCode: "ProtocolError",
    callResultError: false,
    maxDescriptionLength: 255,
    errorCodes: rpcErrorCodes["2.0.1"],
  }),
  "2.1": Object.freeze({
    messageTypes: Object.freeze([2, 3, 4, 5, 6]),
    signedCall: true,
    unreadable: unreadable21,
    wrapperCode: "RpcFrameworkError",
    payloadCode: "ProtocolError",
    callResultError: true,
    maxDescriptionLength: 255,
    errorCodes: rpcErrorCodes["2.1"],
  }),
});

// Frame checks shared by the decoder and the encoder (internal, not re-exported).
export const maxMessageIdLength = 36; // J16 §4.1.4, P4-201/P4-21 §4.1.4

/** The id of an answer to a frame whose own id cannot be read (P4 §4.2.3). */
export const unreadableMessageId = "-1";

/**
 * Code units of an action name kept where the name, read from the wire, is
 * reported: the messages of the validator and the wire observations, which
 * also bound an error code by it. An implementation policy.
 */
export const ACTION_NAME_LIMIT = 64;

/**
 * A string read from the peer as it is reported: cut after `limit` UTF-16 code
 * units, a positive integer, then marked with `…`, one more code unit beyond them.
 * A surrogate pair across the cut is left out whole, so the cut never leaves a lone
 * high surrogate. A string within the limit, empty included, is kept as it was. The
 * inspector bounds its metadata with it, a message id after 36 and a name after 64.
 */
export const boundText = (text: string, limit: number): string =>
  text.length <= limit ? text : `${cutText(text, limit)}…`;

/**
 * The first `limit` code units of a string, one fewer when a surrogate pair
 * spans the cut, so the prefix never ends on a lone high surrogate. Callers
 * that mark the cut themselves use it, as {@link boundText} does.
 */
export const cutText = (text: string, limit: number) => {
  const splitsPair =
    isHighSurrogate(text.charCodeAt(limit - 1)) && isLowSurrogate(text.charCodeAt(limit));
  return text.slice(0, splitsPair ? limit - 1 : limit);
};

const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * The peer's message id as an event or an observation carries it: bounded by
 * {@link boundText} after the {@link maxMessageIdLength} code units of a message
 * id (J16 §4.1.4, P4 §4.1.4).
 */
export const boundId = (messageId: string) => boundText(messageId, maxMessageIdLength);

/**
 * The names of the strings that {@link boundText} cuts, each given with its limit, to
 * spread in what reports them: the mark alone does not tell a cut string from one
 * that the peer ended with `…`. Nothing when none is cut.
 */
export function cutOf<Name extends string>(
  ...strings: readonly (readonly [name: Name, text: string | undefined, limit: number])[]
): { readonly cut?: readonly Name[] } {
  const cut = strings.filter(([, text, limit]) => text !== undefined && text.length > limit);
  return cut.length === 0 ? {} : { cut: Object.freeze(cut.map(([name]) => name)) };
}

/** Expected element count per message type (J16 §4.2.1-4.2.3, P4 §4.2.1-4.2.4). */
export const arity: Readonly<Record<number, number>> = Object.freeze({
  2: 4,
  3: 3,
  4: 5,
  5: 5,
  6: 4,
});
export const signedCallArity = 5; // P4-201/P4-21 §7.1
const signedSuffix = "-Signed"; // P4-201/P4-21 §7.1, case-sensitive (§4.1.6)

export function isVersion(value: unknown): value is Version {
  return typeof value === "string" && Object.hasOwn(versionRules, value);
}

export function isObject(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isSignedAction(value: unknown): boolean {
  return (
    typeof value === "string" && value.length > signedSuffix.length && value.endsWith(signedSuffix)
  );
}

/** A malformed action or payload, with the `versionRules` code a CALL refusal carries. */
type BodyViolation = {
  readonly reason: "invalid-action" | "invalid-payload";
  readonly message: string;
  readonly code: "wrapperCode" | "payloadCode";
};

/**
 * Checks the action and payload of a frame whose type, id and arity are
 * already valid (decision-table rows 7-8). Error frames (4, 5) pass.
 */
export function bodyViolation(
  frame: readonly unknown[],
  type: number,
  signed: boolean,
): BodyViolation | undefined {
  // Rows 7-8 for a signed CALL (P4 §7.1); the JWS is not inspected (#54).
  if (signed) {
    const [, , extension, signedAction, signedPayload] = frame;
    if (!isSignedAction(signedAction)) {
      return {
        reason: "invalid-action",
        message: `Signed action is not a string ending with "${signedSuffix}"`,
        code: "wrapperCode",
      };
    }
    if (!isObject(extension) || !isObject(signedPayload)) {
      return {
        reason: "invalid-payload",
        message: "Signed extension and payload are not JSON objects",
        code: "payloadCode",
      };
    }
    return undefined;
  }
  // Row 7: action (types 2 and 6). SEND is never answered (P4-21 §4.2.4).
  if ((type === 2 || type === 6) && !isNonEmptyString(frame[2])) {
    return {
      reason: "invalid-action",
      message: "Action is not a non-empty string",
      code: "wrapperCode",
    };
  }
  // Row 8: payload object or null (J16 Table 4, P4 §4.1.5).
  if (type === 2 || type === 3 || type === 6) {
    const payload = type === 3 ? frame[2] : frame[3];
    if (payload !== null && !isObject(payload)) {
      // J16 Table 7 FormationViolation; P4-201 §4.3 ProtocolError ("not conform the PDU structure").
      return {
        reason: "invalid-payload",
        message: "Payload is not a JSON object or null",
        code: "payloadCode",
      };
    }
  }
  return undefined;
}

export type DiagnosticReason =
  | "invalid-json"
  | "not-an-array"
  | "unknown-message-type"
  | "unsupported-message-type"
  | "invalid-message-id"
  | "invalid-action"
  | "invalid-arity"
  | "invalid-payload"
  | "invalid-error";

/** What the receiver owes the peer for a refused frame; the codec sends nothing. */
export type DueResponse<V extends Version> =
  | { readonly kind: "ignore" }
  | { readonly kind: "call-error"; readonly messageId: string; readonly code: RpcErrorCode<V> }
  | (V extends Version
      ? HasCallResultError<V> extends true
        ? {
            readonly kind: "call-result-error";
            readonly messageId: string;
            readonly code: RpcErrorCode<V>;
          }
        : never
      : never);

export type FrameDiagnostic<V extends Version> = {
  readonly reason: DiagnosticReason;
  readonly message: string;
  readonly messageType?: number;
  readonly messageId?: string;
  readonly response: DueResponse<V>;
};

export type DecodeResult<V extends Version> =
  | { readonly ok: true; readonly raw: string; readonly frame: FrameFor<V> }
  | {
      readonly ok: false;
      readonly raw: string;
      readonly diagnostic: FrameDiagnostic<V>;
      /**
       * The JSON value of `raw`, unchecked, for `readFrameParts`: a refused frame is
       * parsed once. Absent when `raw` is not JSON (`invalid-json`).
       */
      readonly value?: unknown;
    };

/** The encoder receives a value, not text: a non-array is `unknown-message-type`. */
export type EncodeReason = Exclude<DiagnosticReason, "invalid-json" | "not-an-array">;

export type EncodeResult =
  | { readonly ok: true; readonly raw: string }
  | { readonly ok: false; readonly reason: EncodeReason; readonly message: string };
