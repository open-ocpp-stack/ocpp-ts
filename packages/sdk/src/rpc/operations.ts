// What becomes of the messages that a session sends.
import type { ProtocolProfile, Result } from "../model/index.js";
import type { ValidationFailure } from "../validation/index.js";
import type { Payload } from "../wire/index.js";

/**
 * Where an operation stands. `canceled` and `failed` without a reply mean that
 * the peer was not handed the message; `outcome-unknown` that it may have been.
 */
export type OperationState =
  | "queued"
  | "writing"
  | "awaiting-response"
  | "completed"
  | "failed"
  | "canceled"
  | "outcome-unknown";

/** Why an operation ended without a reply. */
export type OutboundFailure =
  // Not handed over to the peer.
  /** Beyond the `QueueLimits`, on submission. */
  | { readonly kind: "queue-full" }
  | { readonly kind: "canceled"; readonly cause: unknown }
  | { readonly kind: "deadline"; readonly deadline: "queue" | "write" | "total" }
  | { readonly kind: "closed"; readonly cause: unknown }
  /**
   * Not written: the message could not be encoded, its id was taken, or the
   * transport proved with a `NotTransmittedError` that the text did not leave.
   */
  | { readonly kind: "transport"; readonly cause: unknown }
  // The write had started: the peer may have received the message and acted on it.
  | {
      readonly kind: "outcome-unknown";
      /** `transport`: the write failed without a `NotTransmittedError`. */
      readonly reason: "canceled" | "closed" | "transport";
      readonly cause: unknown;
    }
  | {
      readonly kind: "outcome-unknown";
      readonly reason: "write-deadline" | "response-deadline" | "total-deadline";
    };

type SessionVersion = ProtocolProfile["version"];

export type SendFailure =
  | { readonly kind: "unsupported-action" }
  /** The payload, as it would travel, is invalid: nothing is written. */
  | { readonly kind: "invalid-payload"; readonly failure: ValidationFailure<SessionVersion> }
  | OutboundFailure;

/** Why `callResultError` wrote no CALLRESULTERROR, or may not have. */
export type CallResultErrorFailure =
  /** The edition of the session has no CALLRESULTERROR (2.1 only). */
  | { readonly kind: "unsupported-version" }
  /**
   * The id is not that of a CALL of this connection whose CALLRESULT gave its
   * value, or that CALLRESULT was refused already.
   */
  | { readonly kind: "not-correlated" }
  | OutboundFailure;

/** What a reply makes of its CALL, other than a success. */
export type ReplyFailure =
  | {
      readonly kind: "invalid-response";
      readonly message: string;
      /** Present when the response is an object that the validator refuses. */
      readonly failure?: ValidationFailure<SessionVersion>;
    }
  | {
      readonly kind: "remote";
      readonly code: string;
      readonly description: string;
      readonly details: Payload;
    };

export type CallFailure = SendFailure | ReplyFailure;

export interface Operation<T> {
  readonly messageId: string;
  /** The current state, read on the operation itself: a copy does not follow it. */
  readonly state: OperationState;
  /** Never rejects. */
  readonly outcome: Promise<Result<T, CallFailure>>;
  /** Gives up. Once the write has started, the peer is not told and may still act. */
  cancel(reason?: unknown): void;
}

/** An operation of `submitUnchecked`. */
export interface UncheckedOperation<T> extends Operation<T> {
  /**
   * Why the request is invalid, absent when it is valid. It is sent all the same,
   * unless the binding cannot carry it: the outcome is then `invalid-payload`, with
   * the same failure.
   */
  readonly failure?: ValidationFailure<SessionVersion>;
}

export interface WriteReceipt {
  readonly messageId: string;
  /**
   * The transport took the text. Neither the peer nor the socket confirmed
   * it was written: a socket that does not tell when it wrote may still
   * hold it unsent.
   */
  readonly taken: true;
}

/** What `sendRaw` wrote: a text has no id of its own. */
export interface RawReceipt {
  /** As that of {@link WriteReceipt}. */
  readonly taken: true;
}

/** Why `sendRaw` wrote no text, or may not have. */
export type RawFailure = OutboundFailure;

/** What `callResultError` wrote: `replaced` when InternalError took the place of the error given. */
export interface CallResultErrorReceipt extends WriteReceipt {
  readonly replaced: boolean;
}
