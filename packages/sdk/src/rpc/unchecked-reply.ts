// What a handler answers a CALL with, whether the session finds it valid or not.

/** Makes an object of the same shape, and any response, another type. */
declare class UncheckedReplyBrand {
  // oxlint-disable-next-line no-unused-private-class-members -- a type-only brand
  private readonly uncheckedReply: true;
}

/** A response of any shape, which `uncheckedResponse` alone gives. */
interface UncheckedResponse extends UncheckedReplyBrand {
  readonly kind: "unchecked-response";
  readonly payload: unknown;
}

/** A call error of any code, which `uncheckedCallError` alone gives. */
interface UncheckedCallError extends UncheckedReplyBrand {
  readonly kind: "unchecked-call-error";
  readonly code: string;
  readonly description: string;
  readonly details: unknown;
}

/** A reply that is sent whether it is valid or not. */
export type UncheckedReply = UncheckedResponse | UncheckedCallError;

const replies = new WeakSet<object>();

function branded<const Reply extends object>(reply: Reply): Reply {
  Object.freeze(reply);
  replies.add(reply);
  return reply;
}

/**
 * Gives a response that the session sends even when the validation refuses it: for a
 * test peer or a simulator, never for a product. A handler returns it, or a middleware.
 *
 * Never throws, and checks nothing: a payload that the binding cannot carry (an array
 * or a scalar on JSON, an element that the WSDL has not on SOAP) shows once the CALL is
 * answered, with `InternalError` as that of any other response.
 */
export function uncheckedResponse(payload: unknown): UncheckedReply {
  return branded({ kind: "unchecked-response", payload }) as unknown as UncheckedReply;
}

/**
 * Gives a call error whose code and description may be any text, one that the edition
 * does not define included. As {@link uncheckedResponse} otherwise.
 *
 * @param description Empty by default.
 * @param details An object. Empty by default.
 */
export function uncheckedCallError(
  code: string,
  description = "",
  details: unknown = {},
): UncheckedReply {
  const reply = { kind: "unchecked-call-error", code, description, details } as const;
  return branded(reply) as unknown as UncheckedReply;
}

/** Whether `uncheckedResponse` or `uncheckedCallError` gave `value`. Never throws. */
export function isUncheckedReply(value: unknown): value is UncheckedReply {
  return replies.has(value as object);
}
