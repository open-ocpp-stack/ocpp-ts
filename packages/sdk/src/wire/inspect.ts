import type { Version } from "../model/index.js";
import { decodeFrame } from "./decode.js";
import {
  ACTION_NAME_LIMIT,
  boundId,
  boundText,
  cutOf,
  isVersion,
  maxMessageIdLength,
  signedCallArity,
} from "./frames.js";
import type { DecodeResult, DiagnosticReason } from "./frames.js";

/** Who sent the frame, named after the peers (matches the model `Role`). */
export type WireDirection = "station-to-csms" | "csms-to-station";
/** How the caller obtained the text it observes; passed through, never checked. */
export type WireEncoding = "text" | "binary" | "lossy-binary";
/**
 * What an observation keeps beyond the envelope: nothing, the text, bounded, or
 * the result of the decoding, whole.
 */
export type WireCapture = "metadata" | "raw" | "decoded";

export type WireContext = {
  readonly direction: WireDirection;
  /** Negotiated OCPP-J version, used to decode the frame. */
  readonly version: Version;
  readonly encoding?: WireEncoding;
  /** Open passthrough (session id, tenant, chargePointId...), kept by reference. */
  readonly connection?: Readonly<Record<string, unknown>>;
};

/** Envelope facts only: no payload, no error description or details. */
export type WireObservationMetadata = {
  readonly messageType?: number;
  readonly messageId?: string;
  /** CALL (plain and signed forms) and SEND only. */
  readonly action?: string;
  /** CALLERROR and CALLRESULTERROR only. */
  readonly errorCode?: string;
  /**
   * Which of the strings above were cut, absent when none was. A string that ends
   * with `…` and is not named here is the peer's own.
   */
  readonly cut?: readonly ("messageId" | "action" | "errorCode")[];
  /** Set iff `decodeFrame` refused the frame. */
  readonly diagnostic?: DiagnosticReason;
};

export type WireObservation = {
  readonly direction: WireDirection;
  readonly version: Version;
  /** ISO 8601 UTC, from the inspector's clock. */
  readonly timestamp: string;
  readonly encoding?: WireEncoding;
  readonly connection?: Readonly<Record<string, unknown>>;
  /** UTF-8 byte length of the whole observed text. */
  readonly size: number;
  /** True iff `raw` holds fewer bytes than `size`; always false in metadata and decoded modes. */
  readonly truncated: boolean;
  readonly metadata: WireObservationMetadata;
  /** Raw capture only: the input itself, or a prefix of at most `maxRawLength` UTF-8 bytes. */
  readonly raw?: string;
  /**
   * Decoded capture only: the result of the one `decodeFrame` that also gave
   * `metadata`, for a consumer that checks payloads or reads a refused frame. It
   * holds the peer's text and payload, neither bounded nor redacted nor frozen.
   * Absent when the context's version is unknown.
   */
  readonly decoded?: DecodeResult<Version>;
};

export type WireInspectorOptions = {
  /** Default `"metadata"`. */
  readonly capture?: WireCapture;
  /** UTF-8 bytes kept in raw capture, default 65 536. */
  readonly maxRawLength?: number;
  /** Without a function here the inspector is disabled: `observe` returns at once. */
  readonly onObservation?: (observation: WireObservation) => void | Promise<void>;
  /** Observer throw or rejection, clock failure, invalid context version. */
  readonly onError?: (error: unknown) => void;
  /** Default `() => new Date()`. */
  readonly now?: () => Date;
};

export type WireInspector = { readonly observe: (raw: string, context: WireContext) => void };

const defaultMaxRawLength = 65_536;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Creates a passive observer of OCPP-J text frames. `observe` never throws,
 * never rejects and never changes the text: metadata comes from `decodeFrame`,
 * raw capture keeps the input itself or a prefix that never splits a surrogate
 * pair, and decoded capture keeps the result of that same `decodeFrame`. Throws
 * `TypeError` only for an invalid `maxRawLength`.
 */
export function createWireInspector(options: WireInspectorOptions = {}): WireInspector {
  const {
    capture = "metadata",
    maxRawLength = defaultMaxRawLength,
    onObservation,
    onError,
    now = () => new Date(),
  } = options;
  if (!Number.isSafeInteger(maxRawLength) || maxRawLength < 0) {
    throw new TypeError(`maxRawLength must be a non-negative safe integer, got ${maxRawLength}`);
  }
  const report = (error: unknown): void => {
    try {
      onError?.(error);
    } catch {
      // onError's own failure has nowhere left to go.
    }
  };
  const measure = createMeasure(capture === "raw" ? maxRawLength : Infinity);

  const notify = (observation: WireObservation): void => {
    let result: unknown;
    try {
      result = onObservation?.(observation);
    } catch (error) {
      report(error);
      return;
    }
    if (isThenable(result)) {
      try {
        result.then(undefined, report);
      } catch (error) {
        report(error);
      }
    }
  };

  const observe = (raw: string, context: WireContext): void => {
    if (typeof onObservation !== "function") return;
    try {
      const { direction, version, encoding, connection } = context;
      let timestamp: string;
      try {
        timestamp = now().toISOString();
      } catch (error) {
        report(error);
        return;
      }
      const { size, end } = measure(raw);
      let metadata: WireObservationMetadata = {};
      let decoded: DecodeResult<Version> | undefined;
      if (isVersion(version)) {
        decoded = decodeFrame(raw, { version });
        metadata = describeFrame(decoded);
      } else {
        report(new TypeError(`Unknown OCPP version "${String(version)}"`));
      }
      const observation: Mutable<WireObservation> = {
        direction,
        version,
        timestamp,
        size,
        truncated: false,
        metadata: Object.freeze(metadata),
      };
      if (encoding !== undefined) observation.encoding = encoding;
      if (connection !== undefined) observation.connection = connection;
      if (capture === "raw") {
        observation.truncated = end < raw.length;
        observation.raw = observation.truncated ? raw.slice(0, end) : raw;
      }
      if (capture === "decoded" && decoded !== undefined) observation.decoded = decoded;
      notify(Object.freeze(observation));
    } catch (error) {
      report(error);
    }
  };

  return Object.freeze({ observe });
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

type Measured = { readonly size: number; readonly end: number };

/**
 * {@link scan} within `limit`, or the byte counter of Node, Bun and Deno where there
 * is one: it gives the same size for a fraction of the cost (#416), and the scan then
 * runs only for a text to cut.
 *
 * The counter is read once, when the inspector is created, on purpose: a `Buffer` that a
 * polyfill or an instrumentation installs, replaces or removes later changes nothing for it.
 */
function createMeasure(limit: number): (text: string) => Measured {
  const { Buffer: native } = globalThis as {
    readonly Buffer?: { readonly byteLength?: (text: string) => number };
  };
  if (typeof native?.byteLength !== "function") return (text) => scan(text, limit);
  const byteLength = native.byteLength.bind(native);
  return (text) => {
    const size = byteLength(text);
    return size > limit ? scan(text, limit) : { size, end: text.length };
  };
}

/**
 * UTF-8 length of `text` as `TextEncoder` counts it (a lone surrogate is
 * U+FFFD, 3 bytes), and the end of the longest prefix within `limit` bytes
 * that does not split a surrogate pair. Allocates nothing.
 */
function scan(text: string, limit: number): Measured {
  let size = 0;
  let end = text.length;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    let bytes = 3;
    let units = 1;
    if (unit < 0x80) bytes = 1;
    else if (unit < 0x800) bytes = 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes = 4;
        units = 2;
      }
    }
    if (end === text.length && size + bytes > limit) end = index;
    size += bytes;
    index += units - 1;
  }
  return { size, end };
}

/** An action or an error code read from the peer, bounded as it is reported. */
const boundName = <Field extends "action" | "errorCode">(field: Field, name: string) => ({
  ...({ [field]: boundText(name, ACTION_NAME_LIMIT) } as Record<Field, string>),
  ...cutOf([field, name, ACTION_NAME_LIMIT]),
});

/**
 * Envelope metadata from the codec's verdict; payloads are never copied, and
 * the peer's strings are bounded ({@link boundId}, {@link boundName}).
 */
function describeFrame(result: DecodeResult<Version>): WireObservationMetadata {
  if (!result.ok) {
    const { reason, messageType, messageId } = result.diagnostic;
    const metadata: Mutable<WireObservationMetadata> = {};
    if (messageType !== undefined) metadata.messageType = messageType;
    if (messageId !== undefined) metadata.messageId = boundId(messageId);
    metadata.diagnostic = reason;
    return { ...metadata, ...cutOf(["messageId", messageId, maxMessageIdLength]) };
  }
  const frame = result.frame;
  switch (frame[0]) {
    case 2:
      // A 5-element CALL is the signed form: the action is the fourth element (P4 §7.1).
      return {
        messageType: 2,
        messageId: frame[1],
        ...boundName("action", frame.length === signedCallArity ? frame[3] : frame[2]),
      };
    case 6:
      return { messageType: 6, messageId: frame[1], ...boundName("action", frame[2]) };
    case 4:
    case 5:
      return { messageType: frame[0], messageId: frame[1], ...boundName("errorCode", frame[2]) };
    default:
      return { messageType: frame[0], messageId: frame[1] };
  }
}
