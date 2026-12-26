// The messages of a session and their channel, whatever the binding that carries them.
import type { Result, Version } from "../model/index.js";
import type { DecodeResult, DiagnosticReason, Payload } from "../wire/index.js";

interface ActionMessage<Kind extends "call" | "send"> {
  readonly kind: Kind;
  readonly messageId: string;
  readonly action: string;
  readonly payload: unknown;
  /**
   * Of a received CALL: reads its payload again, as it arrived, whatever its
   * handler did to `payload`. A channel whose exchanges never share an id has none.
   */
  readonly reread?: () => unknown;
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
  /** The CALLERROR that this is, when only the length of its description refuses it. */
  readonly longError?: Omit<ErrorMessage<"error">, "kind" | "messageId">;
  /**
   * The reply that the peer is owed. Nothing is owed without it. A CALLRESULTERROR
   * is owed only for the reply to a CALL, which the binding cannot tell, or for a
   * CALLRESULT that no CALL can have (`invalid-message-id`): with id "-1" when its
   * own cannot be read, or with its own when that is only too long.
   */
  readonly due?: Pick<ErrorMessage<"error" | "result-error">, "kind" | "messageId" | "code">;
}

/**
 * What the envelope of a message holds, for the endpoints that observe their messages:
 * of a binding whose text costs too much to be decoded a second time.
 */
export interface MessageEnvelope {
  /** Its ids for WS-Addressing, unbounded: `messageId` of the message is that of the session. */
  readonly addressing?: {
    readonly messageId?: string | undefined;
    readonly relatesTo?: string | undefined;
  };
  /**
   * The payload of a request or of a response, as it was decoded: JSON data, that is null,
   * booleans, finite numbers, strings, arrays and plain objects. The events get a copy.
   * They have no `payload` when any part of it is something else, and nothing else changes.
   */
  readonly payload?: unknown;
}

/**
 * `raw`: the text that carried it, for the endpoints that observe their messages, and
 * `envelope` what the binding read of it. Omitted, their events have none.
 */
export type InboundMessage = (OutboundMessage | RefusedMessage) & {
  readonly raw?: string | undefined;
  readonly envelope?: MessageEnvelope | undefined;
};

/**
 * A text that the connection carried and that the engine does not see: one that the
 * channel handles, answers or drops by itself.
 */
export interface AsideMessage {
  readonly direction: "incoming" | "outgoing";
  readonly kind?: OutboundMessage["kind"];
  readonly messageId?: string;
  readonly action?: string;
  /** That of an error. */
  readonly code?: string;
  readonly raw?: string | undefined;
  readonly envelope?: MessageEnvelope | undefined;
  readonly verdict: "valid" | "refused" | "unchecked";
}

/**
 * What a write carries besides its text: the kind and the id of the message,
 * for a channel whose binding answers a CALL on the exchange that carried it.
 */
export interface MessageHead {
  readonly kind: OutboundMessage["kind"];
  readonly messageId: string;
  /** The `meta` that `encode` gave the text, as given: the engine never reads it. */
  readonly meta?: unknown;
}

/** A message ready to be written. */
export interface EncodedMessage {
  /** What `Channel.write` takes. */
  readonly raw: string;
  /** The payload, or the details of an error, as the receiver reads it. */
  readonly payload: unknown;
  /**
   * What the channel needs to write the text, opaque to the engine, which hands
   * it back in the `head` of the write of this text: no channel keeps a table of
   * what it encoded. Omitted, the head has none.
   */
  readonly meta?: unknown;
  /** As that of an `InboundMessage`. */
  readonly envelope?: MessageEnvelope | undefined;
}

/** What a text says of itself, unchecked: each is there when the text has it. */
export interface TextHead {
  readonly kind?: OutboundMessage["kind"];
  readonly messageId?: string;
  readonly action?: string;
  /** That of an error. */
  readonly code?: string;
}

/** A text received on a session, before the session does anything of it. Frozen. */
export interface ReceivedFrame {
  readonly raw: string;
  /**
   * What `decodeFrame` makes of it, for the version of the session: a copy, frozen at
   * every depth and made when it is first read. The session goes on with its own.
   */
  readonly decoded: DecodeResult<Version>;
}

export interface ChannelListener {
  /**
   * Whether the application takes a frame for itself: the channel then does nothing
   * else of it. For a channel that has `describe`. Undefined when nothing takes any.
   */
  readonly claim?: ((frame: ReceivedFrame, head: TextHead) => boolean) | undefined;
  message(message: InboundMessage): void;
  closed(cause?: unknown): void;
  /**
   * The exchange that carried the CALL `messageId` ended without its reply, after
   * its write: for a binding whose reply travels on the exchange of its CALL. The
   * CALL in flight settles as `transport` when `cause` is a `NotTransmittedError`,
   * as `outcome-unknown` otherwise, and gives its place to the next one. Ignored
   * for any other id.
   */
  lost(messageId: string, cause: unknown): void;
  /**
   * Tells of a text that this listener is not given, for the endpoints that observe
   * their messages. Undefined on the others, and on an engine that has no use for it.
   */
  readonly aside?: ((message: AsideMessage) => void) | undefined;
}

/** Carries the messages of one connection. */
export interface Channel {
  /**
   * Never throws: gives the cause. `unchecked`: writes an error that the edition does
   * not admit, for its code or its description, or a payload that its schema refuses,
   * when the binding can carry it.
   */
  encode(message: OutboundMessage, unchecked?: boolean): Result<EncodedMessage, unknown>;
  /** As `Transport.write`; `head` names the message `raw` encodes. */
  write(raw: string, head?: MessageHead): Promise<void>;
  /** Sets the listener of the connection. */
  subscribe(listener: ChannelListener): void;
  /**
   * Called once a CALL whose write started has ended without its reply (canceled,
   * a deadline, the end): the channel may stop the exchange that carries it.
   * Never for a CALL that had its reply. What it throws is ignored.
   */
  abandon?(messageId: string): void;
  /**
   * What a text of the application says of itself: only a channel that writes any text,
   * without a `head`, has it. Never throws.
   */
  describe?(raw: string): TextHead;
}
