// What an endpoint that observes its messages tells of each one (ADR 0024).
import { deepFreeze } from "../model/deep-freeze.js";
import type { ProtocolProfile } from "../model/index.js";
import type { ValidationFailure } from "../validation/index.js";
import { boundId, boundText } from "../wire/frames.js";
import type { DiagnosticReason } from "../wire/index.js";
import { messageTypes } from "./events.js";
import type { MessageVerdict, SessionEvents } from "./events.js";
import type { OutboundMessage } from "./messages.js";

/** What the `message-observed` events of an endpoint hold. */
export type Observation = "metadata" | "raw";

type Failure = ValidationFailure<ProtocolProfile["version"]>;

/** The longest action or error code of the peer that an event holds, in UTF-16 code units. */
const MAX_NAME_LENGTH = 64;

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

/** Undefined for an endpoint that observes nothing: its sessions then do no work for it. */
export function createObserver(
  observation: Observation | undefined,
  emit: SessionEvents["emit"],
): Observer | undefined {
  if (observation === undefined) return undefined;
  return ({ direction, kind, messageId, action, code, raw }, verdict) =>
    emit({
      type: "message-observed",
      direction,
      ...(kind !== undefined && { messageType: messageTypes[kind] }),
      ...(messageId !== undefined && { messageId: boundId(messageId) }),
      ...(action !== undefined && { action: boundText(action, MAX_NAME_LENGTH) }),
      ...(code !== undefined && { errorCode: boundText(code, MAX_NAME_LENGTH) }),
      ...(observation === "raw" && raw !== undefined && { raw }),
      verdict: Object.freeze(verdictOf(verdict, observation)),
    });
}
