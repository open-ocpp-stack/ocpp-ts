// What a session makes of the messages it receives.
import type { Result } from "../model/index.js";
import type { PayloadKind, ValidationContext, ValidationFailure } from "../validation/index.js";
import { isObject, versionRules } from "../wire/frames.js";
import type { Payload } from "../wire/index.js";
import { peer, refusalOf } from "./actions.js";
import type { ActionScope, EngineScope, OfferInternals } from "./actions.js";
import { messageTypes } from "./events.js";
import type { SessionEvents } from "./events.js";
import type { Channel, InboundMessage, OutboundMessage, RefusedMessage } from "./messages.js";
import type { ReplyFailure } from "./operations.js";
import type { Outbound } from "./outbound.js";

export type Handler = (payload: Payload) => unknown;
type Failure = ValidationFailure<ActionScope["version"]>;

/** A CALL in flight. */
export interface PendingCall {
  readonly action: string;
  /** Keys of a DataTransfer request, which its response does not have. */
  readonly context: ValidationContext | undefined;
}

type ReplyResult = Result<Payload, ReplyFailure>;

type ActionMessage = Extract<OutboundMessage, { kind: "call" | "send" }>;
type IncomingAction = Pick<ActionMessage, "kind" | "messageId" | "action">;
type ReplyMessage = Exclude<OutboundMessage, ActionMessage>;

/** What a CALL is answered with. */
type HandlerOutcome =
  | { readonly kind: "result"; readonly payload: unknown }
  | Omit<Extract<OutboundMessage, { kind: "error" }>, "messageId">;

const errorOutcome = (code: string) =>
  ({ kind: "error", code, description: "", details: {} }) as const;

/** Why `payload` is invalid. Throws when a schema of the offer is malformed. */
export function check(
  { validator }: OfferInternals,
  action: string,
  kind: PayloadKind<ActionScope["version"]>,
  payload: unknown,
  context?: ValidationContext,
): Failure | undefined {
  const checked = validator.validate(action, kind, payload, context);
  return checked.ok ? undefined : checked.error;
}

/** What the response to a valid `request` is checked with. */
export function responseContext(action: string, request: unknown): ValidationContext | undefined {
  if (action !== "DataTransfer") return undefined;
  const { vendorId, messageId } = request as { vendorId: string; messageId?: string };
  return { dataTransfer: { vendorId, ...(messageId !== undefined && { messageId }) } };
}

function invalidResponse(message: string, failure?: Failure): ReplyResult {
  return {
    ok: false,
    error: { kind: "invalid-response", message, ...(failure && { failure }) },
  };
}

/** The CALL or SEND that was refused only for its payload (an array or a scalar). */
function refusedPayload({
  refused,
  messageId,
  action,
}: RefusedMessage): IncomingAction | undefined {
  if (messageId === undefined || action === undefined) return undefined;
  return refused === "call" || refused === "send"
    ? { kind: refused, messageId, action }
    : undefined;
}

/** Gives what takes the messages of the channel, which never throws. */
export function createInbound({
  scope,
  handlers,
  encode,
  post,
  settle,
  fits,
  emit,
}: {
  readonly scope: EngineScope;
  readonly handlers: ReadonlyMap<string, Handler>;
  readonly encode: Channel["encode"];
  /** Hands a reply over, in its turn. */
  readonly post: (message: ReplyMessage, raw: string) => Promise<Result<void, unknown>>;
  /** As `Outbound.receive`. */
  readonly settle: Outbound<PendingCall, Payload, ReplyFailure>["receive"];
  /** As `Outbound.fits`. */
  readonly fits: (raw: string) => boolean;
  readonly emit: SessionEvents["emit"];
}): (message: InboundMessage) => void {
  const { version, offer, role } = scope;
  /** The ids of the CALLs whose handler has not been answered for yet. */
  const handling = new Set<string>();

  async function write(message: ReplyMessage, raw: string): Promise<void> {
    const written = await post(message, raw);
    if (written.ok) return;
    const { kind, messageId } = message;
    emit({ type: "write-failure", messageType: messageTypes[kind], messageId });
  }

  /** Rejects when the reply cannot be encoded. */
  async function reply(message: ReplyMessage): Promise<void> {
    const encoded = encode(message);
    if (!encoded.ok) throw encoded.error;
    await write(message, encoded.value.raw);
  }

  /** The code that refuses an incoming action before its payload. Not async: it delays no handler. */
  function refusalCode({ kind, messageId, action }: IncomingAction): string | undefined {
    // A CALLERROR covers it (J16, P4-201 and P4-21 §4.2.3), and no code is
    // assigned to it: GenericError is an implementation policy.
    if (kind === "call" && handling.has(messageId)) return "GenericError";
    return refusalOf(scope, kind, action, peer(role));
  }

  /** Answers a refused CALL; a refused SEND is dropped. */
  async function refuse({ kind, messageId }: IncomingAction, code: string): Promise<void> {
    if (kind === "call") await reply({ ...errorOutcome(code), messageId });
  }

  // Typed handlers only ever see an object payload: a CALL or SEND carrying
  // anything else is reported, and a CALL is answered with its payload code.
  async function refusePayload(incoming: IncomingAction, code: string): Promise<void> {
    const { kind, messageId, action } = incoming;
    emit({ type: "invalid-payload", messageType: messageTypes[kind], messageId, action });
    await refuse(incoming, code);
  }

  /** The result of a call, from the payload of its CALLRESULT. */
  function responseResult({ action, context }: PendingCall, payload: unknown): ReplyResult {
    if (!isObject(payload)) return invalidResponse("CALLRESULT payload is not a JSON object");
    try {
      const failure = check(offer, action, "response", payload, context);
      return failure
        ? invalidResponse(`CALLRESULT payload is invalid: ${failure.code}`, failure)
        : { ok: true, value: payload as Payload };
    } catch {
      return invalidResponse("CALLRESULT payload could not be checked");
    }
  }

  /** Settles the CALL in flight, if it has this id. `read` must not throw. */
  function settleCall(
    kind: "result" | "error",
    messageId: string,
    read: (pending: PendingCall) => ReplyResult,
  ): void {
    let refused: string | undefined;
    const match = settle(messageId, (pending) => {
      const result = read(pending);
      if (!result.ok && result.error.kind === "invalid-response") refused = pending.action;
      return result;
    });
    if (match.kind !== "settled") {
      emit({
        type: "late-response",
        messageType: messageTypes[kind],
        messageId,
        ...(match.kind !== "unmatched" && { action: match.context.action }),
        reply: match.kind,
      });
    } else if (refused !== undefined) {
      emit({ type: "invalid-response", messageId, action: refused });
    }
  }

  async function receiveRefused(message: RefusedMessage): Promise<void> {
    const { reason, refused, messageId, due } = message;
    emit({
      type: "refused-frame",
      reason,
      ...(refused !== undefined && { messageType: messageTypes[refused] }),
      ...(messageId !== undefined && { messageId }),
    });
    // A reply whose id no CALL can have is a refused frame, and no more.
    const isReply = refused === "result" || refused === "error";
    if (isReply && messageId !== undefined && reason !== "invalid-message-id") {
      settleCall(refused, messageId, () => invalidResponse(message.message));
    }
    const incoming = refusedPayload(message);
    const refusal = incoming && refusalCode(incoming);
    if (incoming && refusal !== undefined) await refuse(incoming, refusal);
    else if (incoming) await refusePayload(incoming, versionRules[version].payloadCode);
    else if (due) await reply({ description: "", details: {}, ...due });
  }

  /** The only place that runs a handler, and at once. */
  async function invoke(
    { messageId, action }: IncomingAction,
    handler: Handler,
    payload: Payload,
  ): Promise<HandlerOutcome> {
    try {
      return { kind: "result", payload: await handler(payload) };
    } catch {
      emit({ type: "handler-error", messageId, action });
      return errorOutcome("InternalError");
    }
  }

  /** The text of the response of a handler, which must be valid. */
  function encodeResponse(
    response: Extract<ReplyMessage, { kind: "result" }>,
    action: string,
    context: ValidationContext | undefined,
  ): string | undefined {
    try {
      // In the try too: reading what a handler gave may throw (a revoked proxy).
      const encoded = isObject(response.payload) ? encode(response) : undefined;
      if (
        encoded?.ok &&
        fits(encoded.value.raw) &&
        !check(offer, action, "response", encoded.value.payload, context)
      ) {
        return encoded.value.raw;
      }
    } catch {
      // A response that cannot be checked is not sent.
    }
    emit({ type: "handler-error", messageId: response.messageId, action });
    return undefined;
  }

  async function handle(
    incoming: IncomingAction,
    handler: Handler,
    payload: Payload,
  ): Promise<void> {
    const { kind, messageId, action } = incoming;
    // Before the handler, which may change its request.
    const context = responseContext(action, payload);
    if (kind === "send") {
      await invoke(incoming, handler, payload);
      return;
    }
    let answer: ReplyMessage;
    let raw: string | undefined;
    handling.add(messageId);
    try {
      answer = { ...(await invoke(incoming, handler, payload)), messageId };
      if (answer.kind === "result") raw = encodeResponse(answer, action, context);
    } finally {
      // Free again before the reply, which its receiver may answer at once.
      handling.delete(messageId);
    }
    if (raw !== undefined) await write(answer, raw);
    else
      await reply(
        answer.kind === "error" ? answer : { ...errorOutcome("InternalError"), messageId },
      );
  }

  async function receiveAction(message: ActionMessage): Promise<void> {
    const { kind, action, payload } = message;
    const refusal = refusalCode(message);
    if (refusal !== undefined) return refuse(message, refusal);
    // The channel accepts a null payload (J16 Table 4, P4 §4.1.5); handlers do not.
    if (!isObject(payload)) return refusePayload(message, versionRules[version].payloadCode);
    let failure: Failure | undefined;
    try {
      failure = check(offer, action, kind === "call" ? "request" : "send", payload);
    } catch {
      emit({ type: "receive-error" });
      return refuse(message, "InternalError");
    }
    if (failure) return refusePayload(message, failure.code);
    const handler = handlers.get(action);
    // Recognized, and not supported: a known action is never NotImplemented.
    if (!handler) return refuse(message, "NotSupported");
    return handle(message, handler, payload as Payload);
  }

  async function receive(message: InboundMessage): Promise<void> {
    if (message.kind === "refused") return receiveRefused(message);
    const { kind, messageId } = message;
    emit({ type: "frame", direction: "incoming", messageType: messageTypes[kind], messageId });
    if (kind === "call" || kind === "send") return receiveAction(message);
    if (kind === "result") {
      settleCall(kind, messageId, (pending) => responseResult(pending, message.payload));
    } else if (kind === "error") {
      const { code, description, details } = message;
      const error = { kind: "remote", code, description, details } as const;
      settleCall(kind, messageId, () => ({ ok: false, error }));
    }
  }

  return (message) => {
    void receive(message).catch(() => emit({ type: "receive-error" }));
  };
}
