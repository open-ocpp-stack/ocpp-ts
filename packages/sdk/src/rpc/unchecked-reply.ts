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

/** No reply at all, which `noReply` alone gives. */
export interface NoReply extends UncheckedReplyBrand {
  readonly kind: "no-reply";
}

const withheld = branded({ kind: "no-reply" }) as unknown as NoReply;

/**
 * Leaves a CALL unanswered: the session writes nothing for it, frees the place of its
 * handler and forgets it, and the tasks of `afterReply` get `withheld`. For a test peer
 * or a simulator that stays silent, or that answers with `sendRaw`; never for a product.
 * A handler returns it, or a middleware. Of a SEND it is a SEND handled. Never throws.
 */
export function noReply(): NoReply {
  return withheld;
}

/** Whether `noReply` gave `value`. Never throws. */
export function isNoReply(value: unknown): value is NoReply {
  return value === withheld;
}

/** Whether `uncheckedResponse` or `uncheckedCallError` gave `value`. Never throws. */
export function isUncheckedReply(value: unknown): value is UncheckedReply {
  return replies.has(value as object) && value !== withheld;
}
