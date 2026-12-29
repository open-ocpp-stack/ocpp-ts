// What an endpoint that observes its messages tells of each one (ADR 0024).
import { deepFreeze } from "../model/deep-freeze.js";
import type { ProtocolProfile } from "../model/index.js";
import type { ValidationFailure } from "../validation/index.js";
import { boundId, boundText, cutOf, maxMessageIdLength } from "../wire/frames.js";
import type { DiagnosticReason } from "../wire/index.js";
import { messageTypes } from "./events.js";
import type { MessageVerdict, SessionEvent, SessionEvents } from "./events.js";
import type { MessageEnvelope, OutboundMessage } from "./messages.js";

/** What the `message-observed` events of an endpoint hold. */
export type Observation = "metadata" | "raw";

type MessageObserved = Extract<SessionEvent, { type: "message-observed" }>;
type Failure = ValidationFailure<ProtocolProfile["version"]>;

/** The longest action or error code of the peer that an event holds, in UTF-16 code units. */
const MAX_NAME_LENGTH = 64;
/** The same of an id of WS-Addressing: a URI, which no edition bounds. */
const MAX_URI_LENGTH = 512;

/** A message, by what is known of it. */
interface ObservedMessage {
  readonly direction: "incoming" | "outgoing";
  readonly kind?: OutboundMessage["kind"] | undefined;
  readonly messageId?: string | undefined;
  /** Its own, or that of the CALL it answers. */
  readonly action?: string | undefined;
  /** That of an error. */
  readonly code?: string | undefined;
  /** The text the connection carried. */
  readonly raw?: string | undefined;
  /** What the binding read of that text. */
  readonly envelope?: MessageEnvelope | undefined;
}

/** A verdict, with the paths of its failure. */
export type ObservedVerdict =
  | { readonly kind: "valid" }
  | { readonly kind: "tolerated"; readonly failure?: Failure | undefined }
  | {
      readonly kind: "refused";
      readonly reason?: DiagnosticReason | undefined;
      readonly code?: string | undefined;
      readonly failure?: Failure | undefined;
    }
  | { readonly kind: "unchecked" };

/** Tells of a message. Never throws. */
export type Observer = (message: ObservedMessage, verdict: ObservedVerdict) => void;

/**
 * A failure without the paths of its diagnostics. Every producer of a diagnostic
 * builds its path from the keys of the payload, open objects included: no segment
 * can be kept on the word of the schema alone. Each diagnostic keeps the fields
 * it names and no other, so that a field added later goes to no event unseen.
 */
export function withoutPaths({ diagnostics, ...failure }: Failure) {
  return deepFreeze({
    ...failure,
    diagnostics: diagnostics.map((diagnostic) => {
      const { keyword, category, code } = diagnostic;
      const rule = "rule" in diagnostic ? diagnostic.rule : undefined;
      return { keyword, category, code, ...(rule !== undefined && { rule }) };
    }),
  });
}

function verdictOf(verdict: ObservedVerdict, observation: Observation): MessageVerdict {
  if (verdict.kind === "valid" || verdict.kind === "unchecked") return verdict;
  const { failure } = verdict;
  const told = failure && {
    failure: observation === "raw" ? deepFreeze(failure) : withoutPaths(failure),
  };
  if (verdict.kind === "tolerated") return { kind: "tolerated", ...told };
  const { reason, code } = verdict;
  return {
    kind: "refused",
    ...(reason !== undefined && { reason }),
    ...(code !== undefined && { code }),
    ...told,
  };
}

/** A frozen copy of JSON data. Throws on anything else, a cycle included. */
function jsonCopy(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return Object.freeze(Array.from(value, jsonCopy));
  if (typeof value !== "object") throw new TypeError("Not JSON data");
  const prototype: unknown = Object.getPrototypeOf(value);
  // The prototype of a plain object, of any realm, has none.
  if (prototype !== null && Object.getPrototypeOf(prototype) !== null) {
    throw new TypeError("Not a plain object");
  }
  const members = Object.entries(value).filter(([, member]) => member !== undefined);
  return Object.freeze(Object.fromEntries(members.map(([key, item]) => [key, jsonCopy(item)])));
}

/** What `read` gives, or nothing when it throws: a channel may be of another package. */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

const stringOf = (value: unknown) => (typeof value === "string" ? value : undefined);

/** The ids of an envelope, bounded. One that is no string is left out. */
function addressingOf({ addressing }: MessageEnvelope): Pick<MessageObserved, "addressing"> {
  if (!addressing) return {};
  const messageId = stringOf(addressing.messageId);
  const relatesTo = stringOf(addressing.relatesTo);
  return {
    addressing: Object.freeze({
      ...(messageId !== undefined && { messageId: boundText(messageId, MAX_URI_LENGTH) }),
      ...(relatesTo !== undefined && { relatesTo: boundText(relatesTo, MAX_URI_LENGTH) }),
      ...cutOf(["messageId", messageId, MAX_URI_LENGTH], ["relatesTo", relatesTo, MAX_URI_LENGTH]),
    }),
  };
}

/** A copy: the handler of a request may change its own. */
const payloadOf = ({ payload }: MessageEnvelope): Pick<MessageObserved, "payload"> =>
  payload === undefined ? {} : { payload: jsonCopy(payload) };

/** Undefined for an endpoint that observes nothing: its sessions then do no work for it. */
export function createObserver(
  observation: Observation | undefined,
  emit: SessionEvents["emit"],
): Observer | undefined {
  if (observation === undefined) return undefined;
  return ({ direction, kind, messageId, action, code, raw, envelope }, verdict) =>
    emit({
      type: "message-observed",
      direction,
      ...(kind !== undefined && { messageType: messageTypes[kind] }),
      ...(messageId !== undefined && { messageId: boundId(messageId) }),
      ...(action !== undefined && { action: boundText(action, MAX_NAME_LENGTH) }),
      ...(code !== undefined && { errorCode: boundText(code, MAX_NAME_LENGTH) }),
      ...cutOf(
        ["messageId", messageId, maxMessageIdLength],
        ["action", action, MAX_NAME_LENGTH],
        ["errorCode", code, MAX_NAME_LENGTH],
      ),
      ...(observation === "raw" && raw !== undefined && { raw }),
      ...(envelope && attempt(() => addressingOf(envelope))),
      ...(envelope && observation === "raw" && attempt(() => payloadOf(envelope))),
      verdict: Object.freeze(verdictOf(verdict, observation)),
    });
}
