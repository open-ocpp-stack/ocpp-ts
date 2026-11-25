// What becomes of the messages that a session sends.
import type { ProtocolProfile, Result } from "../model/index.js";
import type { ValidationFailure } from "../validation/index.js";
import type { Payload } from "../wire/index.js";

type SessionVersion = ProtocolProfile["version"];

export type SendFailure =
  | { readonly kind: "unsupported-action" }
  /** The payload, as it would travel, is invalid: nothing is written. */
  | { readonly kind: "invalid-request"; readonly failure: ValidationFailure<SessionVersion> }
  | { readonly kind: "transport"; readonly cause: unknown };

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
  readonly outcome: Promise<Result<T, CallFailure>>;
}

export interface WriteReceipt {
  readonly messageId: string;
  readonly written: true;
}
