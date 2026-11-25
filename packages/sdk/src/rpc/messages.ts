// The messages of a session, whatever the binding that carries them.
import type { DiagnosticReason, Payload } from "../wire/index.js";

interface ActionMessage<Kind extends "call" | "send"> {
  readonly kind: Kind;
  readonly messageId: string;
  readonly action: string;
  readonly payload: unknown;
}

interface ResultMessage {
  readonly kind: "result";
  readonly messageId: string;
  readonly payload: unknown;
}

interface ErrorMessage<Kind extends "error" | "result-error"> {
  readonly kind: Kind;
  readonly messageId: string;
  readonly code: string;
  readonly description: string;
  readonly details: Payload;
}

export type OutboundMessage =
  | ActionMessage<"call">
  | ActionMessage<"send">
  | ResultMessage
  | ErrorMessage<"error">
  | ErrorMessage<"result-error">;

/** A message that the binding refused: no rule of its edition admits it. */
export interface RefusedMessage {
  readonly kind: "refused";
  readonly reason: DiagnosticReason;
  readonly message: string;
  /** What the message claims to be, when it can be told. */
  readonly refused?: OutboundMessage["kind"];
  /** As it was read: possibly empty or too long. */
  readonly messageId?: string;
  /** The action of a CALL or a SEND refused for its payload. */
  readonly action?: string;
  /** The reply that the peer is owed. Nothing is owed without it. */
  readonly due?: Pick<ErrorMessage<"error" | "result-error">, "kind" | "messageId" | "code">;
}

export type InboundMessage = OutboundMessage | RefusedMessage;
