// What a handler answers a CALL with to refuse it.
import type { ProtocolProfile } from "../model/index.js";
import type { Payload, RpcErrorCode } from "../wire/index.js";

type SessionVersion = ProtocolProfile["version"];

/** Makes an object of the same shape, and any response, another type. */
declare class RejectionBrand {
  private readonly rejection: true;
}

/** The refusal of a CALL, which `rejectCall` alone gives. */
export interface Rejection<
  Code extends RpcErrorCode<SessionVersion> = RpcErrorCode<SessionVersion>,
> extends RejectionBrand {
  readonly kind: "rejection";
  readonly code: Code;
  readonly description: string;
  readonly details: Payload;
}

const rejections = new WeakSet<object>();

/**
 * Gives what refuses a CALL: its handler returns it, and the CALL is answered
 * with a CALLERROR. A handler that throws it fails, as with any other value.
 *
 * Never throws, and checks nothing: a code of another edition, or a content
 * that cannot be encoded, shows once the CALL is answered.
 *
 * `Code` is what its place expects, the codes of a handler for example, and the
 * code given otherwise. Inferred from the code alone, a rejection of another
 * edition would vanish into an empty response of the same handler.
 *
 * @param description Empty by default.
 * @param details Empty by default.
 */
export function rejectCall<Given extends Code, Code extends RpcErrorCode<SessionVersion> = Given>(
  code: Given,
  description = "",
  details: Payload = {},
): Rejection<Code> {
  const rejection = Object.freeze({ kind: "rejection", code: code as Code, description, details });
  rejections.add(rejection);
  return rejection as Rejection<Code>;
}

/** Whether `rejectCall` gave `value`. Never throws. */
export function isRejection(value: unknown): value is Rejection {
  return rejections.has(value as object);
}
