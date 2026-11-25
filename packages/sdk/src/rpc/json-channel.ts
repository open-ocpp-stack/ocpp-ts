// The OCPP-J side of a session: the only file of `rpc` that knows its frames.
import type { Result, Version } from "../model/index.js";
import { isObject, signedCallArity, versionRules } from "../wire/frames.js";
import { decodeFrame, encodeFrame } from "../wire/index.js";
import type { DecodeResult, EncodableFrame, OcppFrame, Payload } from "../wire/index.js";
import type { InboundMessage, OutboundMessage } from "./messages.js";
import type { Transport } from "./ports.js";

/** A message ready to be written. */
interface EncodedMessage {
  /** What `Channel.write` takes. */
  readonly raw: string;
  /** The payload, or the details of an error, as the receiver reads it. */
  readonly payload: unknown;
}

interface ChannelListener {
  message(message: InboundMessage): void;
  closed(cause?: unknown): void;
}

export interface Channel {
  /** Reads each value of the message once. Never throws: gives the cause. */
  encode(message: OutboundMessage): Result<EncodedMessage, unknown>;
  /** As `Transport.write`. */
  write(raw: string): Promise<void>;
  /** Sets the listener of the connection. */
  subscribe(listener: ChannelListener): void;
}

type Kind = OutboundMessage["kind"];

/** The message type number of each kind. */
export const messageTypes = Object.freeze({
  call: 2,
  result: 3,
  error: 4,
  "result-error": 5,
  send: 6,
} as const satisfies Record<Kind, OcppFrame[0]>);

const kinds: ReadonlyMap<number, Kind> = new Map(
  Object.entries(messageTypes).map(([kind, type]) => [type, kind as Kind]),
);

function frameOf(message: OutboundMessage): readonly unknown[] {
  const head = [messageTypes[message.kind], message.messageId];
  switch (message.kind) {
    case "call":
    case "send":
      return [...head, message.action, message.payload];
    case "result":
      return [...head, message.payload];
    default:
      return [...head, message.code, message.description, message.details];
  }
}

/** Undefined for a signed CALL. */
function messageOf(frame: OcppFrame): InboundMessage | undefined {
  const [type, messageId] = frame;
  switch (type) {
    case 2:
    case 6: {
      if (frame.length === signedCallArity) return undefined;
      const [, , action, payload] = frame;
      return { kind: type === 2 ? "call" : "send", messageId, action, payload };
    }
    case 3:
      return { kind: "result", messageId, payload: frame[2] };
    default: {
      const [, , code, description, details] = frame;
      return { kind: type === 4 ? "error" : "result-error", messageId, code, description, details };
    }
  }
}

type Refusal = Extract<DecodeResult<Version>, { ok: false }>;

/** Undefined for a signed CALL. */
function refusedMessageOf(
  { raw, diagnostic }: Refusal,
  version: Version,
): InboundMessage | undefined {
  const { reason, message, messageType, messageId, response } = diagnostic;
  // Without a message type, the frame may not even be an array.
  const frame: readonly unknown[] = messageType === undefined ? [] : JSON.parse(raw);
  const refused = messageType === undefined ? undefined : kinds.get(messageType);
  // A malformed signed CALL (P4 §7.1): its action is that of a signed message.
  const { signedCall } = versionRules[version];
  const signed = refused === "call" && signedCall && frame.length === signedCallArity;
  if (signed && reason === "invalid-payload") return undefined;

  const [, , actionOrCode, description, details] = frame;
  // Temporary (#19): a CALLERROR refused only for a field limit (the 2.x
  // description over 255 characters, P4 Table 7) still settles its call.
  if (
    reason === "invalid-error" &&
    refused === "error" &&
    messageId !== undefined &&
    typeof actionOrCode === "string" &&
    typeof description === "string" &&
    isObject(details)
  ) {
    return {
      kind: "error",
      messageId,
      code: actionOrCode,
      description,
      details: details as Payload,
    };
  }

  // The decoder checks the action before the payload.
  const hasAction = reason === "invalid-payload" && (refused === "call" || refused === "send");
  return {
    kind: "refused",
    reason,
    message,
    ...(refused !== undefined && { refused }),
    ...(messageId !== undefined && { messageId }),
    ...(hasAction && { action: actionOrCode as string }),
    ...(response.kind !== "ignore" && {
      due: {
        kind: response.kind === "call-error" ? "error" : "result-error",
        messageId: response.messageId,
        code: response.code,
      },
    }),
  };
}

/**
 * Carries the messages of one connection as OCPP-J frames. Signed CALLs (P4
 * §7.1), valid or malformed, are not supported (#54): they are dropped.
 */
export function createJsonChannel(transport: Transport, version: Version): Channel {
  return {
    encode(message) {
      try {
        // `encodeFrame` checks the frame against its version at runtime.
        const frame = frameOf(message) as EncodableFrame<Version>;
        const encoded = encodeFrame(frame, { version });
        if (!encoded.ok) {
          throw new TypeError(`Expected a serializable OCPP frame: ${encoded.message}`);
        }
        const { raw } = encoded;
        const payload: unknown = (JSON.parse(raw) as readonly unknown[]).at(-1);
        return { ok: true, value: { raw, payload } };
      } catch (cause) {
        return { ok: false, error: cause };
      }
    },
    write: (raw) => transport.write(raw),
    subscribe(listener) {
      transport.subscribe({
        message(raw) {
          const decoded = decodeFrame(raw, { version });
          const message = decoded.ok
            ? messageOf(decoded.frame)
            : refusedMessageOf(decoded, version);
          if (message) listener.message(message);
        },
        closed: (cause) => listener.closed(cause),
      });
    },
  };
}
