// What a frame contains, for a consumer that answers nothing: a trace archive, a
// viewer, a log (ADR 0022). `decodeFrame` says what a receiver owes for it.
import { isObject } from "./frames.js";

/**
 * The parts found at the places of an OCPP-J frame, none of them checked: each is
 * there only when the frame has it. The strings are the peer's, of any length
 * ({@link boundText}).
 */
export type FrameParts = {
  /**
   * Element 0, when it is an integer. Its decimal text, which some stations send
   * (`"3"`), is read as that integer. Any integer, known or not.
   */
  readonly messageType?: number;
  /** Element 1, when it is a string: possibly empty or too long. */
  readonly messageId?: string;
  /** Of a CALL (signed or not) and a SEND, when it is a string: possibly empty. */
  readonly action?: string;
  /** Of a CALL, a CALLRESULT and a SEND: any JSON value, `null` included. */
  readonly payload?: unknown;
  /** Of a CALLERROR and a CALLRESULTERROR, when it is a string. */
  readonly errorCode?: string;
  /** Of a CALLERROR and a CALLRESULTERROR, when it is a string. */
  readonly errorDescription?: string;
  /** Of a CALLERROR and a CALLRESULTERROR: any JSON value. */
  readonly errorDetails?: unknown;
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function messageTypeOf(value: unknown): number | undefined {
  // Eight digits: no text of the peer is read as an inexact number or as Infinity.
  const type = typeof value === "string" && /^\d{1,8}$/.test(value) ? Number(value) : value;
  return Number.isInteger(type) ? (type as number) : undefined;
}

/**
 * Reads the parts of a frame without judging it: no version, no verdict, and
 * nothing for a value that is not an array. Takes a parsed value, such as the
 * `frame` or the `value` of a `DecodeResult`, so that the text is parsed once.
 *
 * A frame is read by position, by the type of its element 0. A CALL whose element 2
 * is an object and whose element 3 is a string is read as a signed one (P4 §7.1):
 * its action is element 3, and its payload the JWS of element 4. Elements past
 * the last place of a type are not read, nor those of an unknown type past the id.
 * Never throws for JSON data.
 */
export function readFrameParts(value: unknown): FrameParts {
  if (!Array.isArray(value)) return {};
  const frame: readonly unknown[] = value;
  const parts: Mutable<FrameParts> = {};
  const messageType = messageTypeOf(frame[0]);
  if (messageType !== undefined) parts.messageType = messageType;
  if (typeof frame[1] === "string") parts.messageId = frame[1];

  const readPayload = (index: number) => {
    if (index < frame.length) parts.payload = frame[index];
  };
  switch (messageType) {
    case 2:
    case 6: {
      const signed = messageType === 2 && isObject(frame[2]) && typeof frame[3] === "string";
      const action = frame[signed ? 3 : 2];
      if (typeof action === "string") parts.action = action;
      readPayload(signed ? 4 : 3);
      break;
    }
    case 3:
      readPayload(2);
      break;
    case 4:
    case 5: {
      const [, , code, description, details] = frame;
      if (typeof code === "string") parts.errorCode = code;
      if (typeof description === "string") parts.errorDescription = description;
      if (frame.length > 4) parts.errorDetails = details;
      break;
    }
    default:
  }
  return parts;
}
