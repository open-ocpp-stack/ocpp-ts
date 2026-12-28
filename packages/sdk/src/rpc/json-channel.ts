// The OCPP-J side of a session: the only file of `rpc` that knows its frames.
import { deepFreeze } from "../model/deep-freeze.js";
import type { Version } from "../model/index.js";
import { isObject, signedCallArity, versionRules } from "../wire/frames.js";
import { encodeElements } from "../wire/encode.js";
import { decodeFrame, readFrameParts } from "../wire/index.js";
import type { DecodeResult, EncodableFrame, OcppFrame, Payload } from "../wire/index.js";
import { messageTypes } from "./events.js";
import type {
  Channel,
  InboundMessage,
  OutboundMessage,
  ReceivedFrame,
  RefusedMessage,
  TextHead,
} from "./messages.js";
import type { Transport } from "./ports.js";

type Kind = OutboundMessage["kind"];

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

/** What a parsed text says of itself, whatever else it is. */
function headOf(value: unknown): TextHead {
  const { messageType, messageId, action, errorCode } = readFrameParts(value);
  const kind = messageType === undefined ? undefined : kinds.get(messageType);
  return {
    ...(kind !== undefined && { kind }),
    ...(messageId !== undefined && { messageId }),
    ...(action !== undefined && { action }),
    ...(errorCode !== undefined && { code: errorCode }),
  };
}

/** Undefined for a signed CALL. */
function messageOf(frame: OcppFrame, raw: string): InboundMessage | undefined {
  const [type, messageId] = frame;
  switch (type) {
    case 2:
    case 6: {
      if (frame.length === signedCallArity) return undefined;
      const [, , action, payload] = frame;
      if (type === 6) return { kind: "send", messageId, action, payload };
      // Read again only for a copy of the CALL (ADR 0021): nothing is kept but the text.
      const reread = () => (JSON.parse(raw) as readonly unknown[])[3];
      return { kind: "call", messageId, action, payload, reread };
    }
    case 3:
      return { kind: "result", messageId, payload: frame[2] };
    default: {
      const [, , code, description, details] = frame;
      return { kind: type === 4 ? "error" : "result-error", messageId, code, description, details };
    }
  }
}

/** Undefined when anything but the length of its description refuses an error frame. */
function longErrorOf(frame: readonly unknown[], version: Version): RefusedMessage["longError"] {
  const { maxDescriptionLength = Infinity } = versionRules[version];
  const [, , code, description, details] = frame;
  // As the codec counts: in UTF-16 code units.
  return typeof code === "string" &&
    typeof description === "string" &&
    description.length > maxDescriptionLength &&
    isObject(details)
    ? { code, description, details: details as Payload }
    : undefined;
}

type Refusal = Extract<DecodeResult<Version>, { ok: false }>;

/** Undefined for a signed CALL. */
function refusedMessageOf(
  { diagnostic, value }: Refusal,
  version: Version,
): InboundMessage | undefined {
  const { reason, message, messageType, messageId, response } = diagnostic;
  // Without a message type, the frame may not even be an array.
  const frame = messageType === undefined ? [] : (value as readonly unknown[]);
  const refused = messageType === undefined ? undefined : kinds.get(messageType);
  // A malformed signed CALL (P4 §7.1): its action is that of a signed message.
  const { signedCall } = versionRules[version];
  const signed = refused === "call" && signedCall && frame.length === signedCallArity;
  if (signed && reason === "invalid-payload") return undefined;

  const [, , action] = frame;
  // The decoder checks the action before the payload.
  const hasAction = reason === "invalid-payload" && (refused === "call" || refused === "send");
  // The decoder checks what an error holds last, after its id and its arity.
  const longError =
    reason === "invalid-error" && refused === "error" ? longErrorOf(frame, version) : undefined;
  return {
    kind: "refused",
    reason,
    message,
    ...(refused !== undefined && { refused }),
    ...(messageId !== undefined && { messageId }),
    ...(hasAction && { action: action as string }),
    ...(longError && { longError }),
    ...(response.kind !== "ignore" && {
      due: {
        kind: response.kind === "call-error" ? "error" : "result-error",
        messageId: response.messageId,
        code: response.code,
      },
    }),
  };
}

/** The text of a frame and its elements, as read back. Throws when the codec refuses it. */
function textOf(message: OutboundMessage, version: Version) {
  // `encodeElements` checks the frame against its version at runtime.
  const encoded = encodeElements(frameOf(message) as EncodableFrame<Version>, { version });
  if (!encoded.ok) throw new TypeError(`Expected a serializable OCPP frame: ${encoded.message}`);
  return encoded;
}

/** The same of an error whose code and description may be any text. */
function anyErrorOf(
  message: Extract<OutboundMessage, { kind: "error" }>,
  version: Version,
): ReturnType<typeof textOf> {
  const { code, description } = message as {
    readonly code: unknown;
    readonly description: unknown;
  };
  if (typeof code !== "string" || typeof description !== "string") {
    throw new TypeError("Expected the code and the description of an error to be strings");
  }
  // The codec checks all the rest, on an error that every edition defines.
  const checked = textOf({ ...message, code: "InternalError", description: "" }, version);
  const [type, messageId, , , details] = checked.elements;
  const elements = [type, messageId, code, description, details];
  return { ok: true, raw: JSON.stringify(elements), elements };
}

/**
 * `raw` as the application sees it, and what the session goes on with. The first one to
 * read the decoding that was made has it: the application frozen, when it is read before
 * `handOver`, and the session as it is. The other one gets that of the text, decoded again.
 */
function receivedFrame(raw: string, decoded: DecodeResult<Version>, version: Version) {
  let unread: DecodeResult<Version> | undefined = decoded;
  let shown: DecodeResult<Version> | undefined;
  /** The decoding made, once, then new ones: nobody else holds what this returns. */
  const take = (): DecodeResult<Version> => {
    const taken = unread ?? decodeFrame(raw, { version });
    unread = undefined;
    return taken;
  };
  const frame: ReceivedFrame = Object.freeze({
    raw,
    get decoded() {
      shown ??= deepFreeze(take());
      return shown;
    },
  });
  return { frame, handOver: take };
}

/**
 * Carries the messages of one connection as OCPP-J frames. Signed CALLs (P4
 * §7.1), valid or malformed, are not supported (#54): they are dropped.
 */
export function createJsonChannel(transport: Transport, version: Version): Channel {
  return {
    encode(message, unchecked) {
      try {
        const { raw, elements } =
          unchecked && message.kind === "error"
            ? anyErrorOf(message, version)
            : textOf(message, version);
        return { ok: true, value: { raw, payload: elements.at(-1) } };
      } catch (cause) {
        return { ok: false, error: cause };
      }
    },
    write: (raw) => transport.write(raw),
    describe(raw) {
      try {
        return headOf(JSON.parse(raw));
      } catch {
        return {};
      }
    },
    subscribe(listener) {
      transport.subscribe({
        message(raw) {
          let decoded = decodeFrame(raw, { version });
          const { claim } = listener;
          if (claim) {
            const head = headOf(decoded.ok ? decoded.frame : decoded.value);
            const { frame, handOver } = receivedFrame(raw, decoded, version);
            if (claim(frame, head)) return;
            decoded = handOver();
          }
          const message = decoded.ok
            ? messageOf(decoded.frame, raw)
            : refusedMessageOf(decoded, version);
          // The engine has a use for the text only when it observes its messages.
          if (message) return listener.message(listener.aside ? { ...message, raw } : message);
          const messageId = decoded.ok ? decoded.frame[1] : decoded.diagnostic.messageId;
          listener.aside?.({
            direction: "incoming",
            kind: "call",
            ...(messageId !== undefined && { messageId }),
            raw,
            verdict: "unchecked",
          });
        },
        closed: (cause) => listener.closed(cause),
      });
    },
  };
}
