// What a handler answers a CALL with to refuse it.
import type { ProtocolProfile } from "../model/index.js";
import type { Payload, RpcErrorCode } from "../wire/index.js";

type SessionVersion = ProtocolProfile["version"];

/** Makes an object of the same shape, and any response, another type. */
declare class CallErrorBrand {
  // oxlint-disable-next-line no-unused-private-class-members -- a type-only brand
  private readonly callError: true;
}

/** The refusal of a CALL, which `callError` alone gives. */
export interface CallError<
  Code extends RpcErrorCode<SessionVersion> = RpcErrorCode<SessionVersion>,
> extends CallErrorBrand {
  readonly kind: "call-error";
  readonly code: Code;
  readonly description: string;
  readonly details: Payload;
}

const callErrors = new WeakSet<object>();

/**
 * Gives what refuses a CALL: its handler returns it, and the CALL is answered
 * with a CALLERROR. A handler that throws it fails, as with any other value.
 *
 * Never throws, and checks nothing: a code of another edition, or a content
 * that cannot be encoded, shows once the CALL is answered.
 *
 * `Code` is what its place expects, the codes of a handler for example, and the
 * code given otherwise. Inferred from the code alone, a CALLERROR of another
 * edition would vanish into an empty response of the same handler.
 *
 * @param description Empty by default.
 * @param details Empty by default.
 */
export function callError<Given extends Code, Code extends RpcErrorCode<SessionVersion> = Given>(
  code: Given,
  description = "",
  details: Payload = {},
): CallError<Code> {
  const error = Object.freeze({ kind: "call-error", code: code as Code, description, details });
  callErrors.add(error);
  return error as CallError<Code>;
}

/** Whether `callError` gave `value`. Never throws. */
export function isCallError(value: unknown): value is CallError {
  return callErrors.has(value as object);
}
