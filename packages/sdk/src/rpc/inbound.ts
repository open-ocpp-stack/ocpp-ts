// What a session makes of the messages it receives.
import { deepFreeze } from "../model/deep-freeze.js";
import type { Result } from "../model/index.js";
import type { PayloadKind, ValidationContext, ValidationFailure } from "../validation/index.js";
import { isObject, versionRules } from "../wire/frames.js";
import type { Payload } from "../wire/index.js";
import { peer, refusalOf } from "./actions.js";
import type { ActionScope, EngineScope, OfferInternals } from "./actions.js";
import { messageTypes, timestamp } from "./events.js";
import type { SessionEvents } from "./events.js";
import { createInFlight } from "./in-flight.js";
import type { Channel, InboundMessage, OutboundMessage, RefusedMessage } from "./messages.js";
import { compose } from "./middleware.js";
import type { ReplyFailure } from "./operations.js";
import type { Outbound } from "./outbound.js";
import type { Clock, Scheduler } from "./ports.js";
import { isRejection, rejectCall } from "./rejection.js";
import type { Rejection } from "./rejection.js";

/** What is known of the peer on a connection. Frozen. */
export interface ConnectionContext {
  /** The station of the connection, on both sides of it. */
  readonly identity: string;
}

/** What the handling of a message comes to. */
export type InboundOutcome =
  | { readonly kind: "response"; readonly payload: Payload }
  | Rejection
  /** A SEND was handled. */
  | { readonly kind: "none" };

/** As `HandlerContext`, whose session and action have their types. */
interface MessageContext {
  readonly session: object;
  readonly messageId: string;
  readonly action: string;
  readonly connection: ConnectionContext;
  readonly signal: AbortSignal;
  readonly receivedAt: string;
}

/** What the messages of a session are handled with. */
export interface Handling {
  readonly session: object;
  /** Frozen. */
  readonly connection: ConnectionContext;
  /** Run around the handler, the first one outermost. */
  readonly middleware: readonly ((
    context: MessageContext,
    next: () => Promise<InboundOutcome>,
  ) => unknown)[];
  readonly limits: { readonly maxInFlight: number; readonly deadlineMs: number | null };
}

export type Handler = (payload: Payload, context: MessageContext) => unknown;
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

type AnswerMessage = Extract<ReplyMessage, { kind: "result" | "error" }>;

/** What a CALL is answered with, once it is checked. */
interface Answer {
  readonly message: AnswerMessage;
  readonly raw: string;
  /** The payload, or the details of an error, as the receiver reads it. */
  readonly payload: unknown;
}

const errorOutcome = (code: string) =>
  ({ kind: "error", code, description: "", details: {} }) as const;

/** The outcome of what threw or was refused. Every middleware may hold it. */
const failed = rejectCall("InternalError", "", Object.freeze({}));
const handled = Object.freeze({ kind: "none" } as const);

/** May throw: `outcome` is what an application gave. */
function replyTo(messageId: string, outcome: InboundOutcome): AnswerMessage | undefined {
  if (isRejection(outcome)) {
    const { code, description, details } = outcome;
    return { kind: "error", messageId, code, description, details };
  }
  const { kind, payload } = outcome as Extract<InboundOutcome, { kind: "response" }>;
  return kind === "response" && isObject(payload)
    ? { kind: "result", messageId, payload }
    : undefined;
}

/** The outcome that `answer` is, which no one can change. */
function outcomeOf({ message, payload }: Answer): InboundOutcome {
  const given = deepFreeze(payload) as Payload;
  return message.kind === "result"
    ? Object.freeze({ kind: "response", payload: given })
    : rejectCall(message.code as Rejection["code"], message.description, given);
}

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

export function createInbound({
  scope,
  handlers,
  encode,
  post,
  settle,
  fits,
  emit,
  ended,
  clock,
  scheduler,
  handling,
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
  /** Whether the connection has ended, which `abort` may be yet to follow. */
  readonly ended: () => boolean;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly handling: Handling;
}): {
  /** Takes the messages of the channel. Never throws. */
  readonly receive: (message: InboundMessage) => void;
  /** Ends the messages in flight, without a word, and handles none afterwards. */
  readonly abort: (cause?: unknown) => void;
} {
  const { version, offer, role } = scope;
  const { session, connection, middleware, limits } = handling;
  const inFlight = createInFlight({ scheduler, ...limits });

  /** For a message that the end may have given up unseen: one that is not in flight. */
  const tell: typeof emit = (occurrence) => {
    if (!ended()) emit(occurrence);
  };

  /** Never rejects. */
  function start(task: () => Promise<void>): void {
    void task().catch(() => tell({ type: "receive-error" }));
  }

  /** Not after the end. A reply handed over before it still tells its failure. */
  async function write(message: ReplyMessage, raw: string): Promise<void> {
    if (ended()) return;
    const written = await post(message, raw);
    if (written.ok) return;
    const { kind, messageId } = message;
    emit({ type: "write-failure", messageType: messageTypes[kind], messageId });
  }

  /** Rejects when the reply cannot be encoded. Makes none after the end. */
  async function reply(message: ReplyMessage): Promise<void> {
    if (ended()) return;
    const encoded = encode(message);
    if (!encoded.ok) throw encoded.error;
    await write(message, encoded.value.raw);
  }

  /** The code that refuses an incoming action before its payload. Not async: it delays no handler. */
  function refusalCode({ kind, messageId, action }: IncomingAction): string | undefined {
    // A CALLERROR covers it (J16, P4-201 and P4-21 §4.2.3), and no code is
    // assigned to it: GenericError is an implementation policy.
    if (kind === "call" && inFlight.hasCall(messageId)) return "GenericError";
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
    tell({ type: "invalid-payload", messageType: messageTypes[kind], messageId, action });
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

  /**
   * What a CALL is answered with for `outcome`. Undefined when it is neither a
   * rejection that its edition admits nor a valid response, or does not fit.
   */
  function read(
    { messageId, action }: IncomingAction,
    outcome: InboundOutcome,
    context: ValidationContext | undefined,
  ): Answer | undefined {
    try {
      // In the try too: reading what an application gave may throw (a revoked proxy).
      const message = replyTo(messageId, outcome);
      if (!message) return undefined;
      const encoded = encode(message);
      if (!encoded.ok) return undefined;
      const { raw, payload } = encoded.value;
      if (!fits(raw)) return undefined;
      if (message.kind === "result" && check(offer, action, "response", payload, context)) {
        return undefined;
      }
      return { message, raw, payload };
    } catch {
      // What cannot be checked is not sent.
      return undefined;
    }
  }

  /** The only place that runs a handler, and at once when nothing is around it. */
  async function run(
    incoming: IncomingAction,
    payload: Payload,
    entry: { readonly signal: AbortSignal; readonly active: boolean },
  ): Promise<Answer | undefined> {
    const { kind, messageId, action } = incoming;
    const { signal } = entry;
    const receivedAt = timestamp(clock);
    // The clock may have ended the message.
    if (!entry.active) return undefined;
    const context = Object.freeze({ session, messageId, action, connection, signal, receivedAt });
    // Before the handler, which may change its request.
    const request = responseContext(action, payload);
    /** The outcomes that were checked, with the text that was. */
    const answers = new Map<InboundOutcome, Answer>();
    const report = (reason: "exception" | "response" | "middleware") =>
      emit({ type: "handler-error", reason, messageId, action });

    const outcome = await compose<MessageContext, InboundOutcome>(middleware, {
      context,
      active: () => entry.active,
      async innermost() {
        let answered: InboundOutcome = rejectCall("NotSupported");
        const handler = handlers.get(action);
        if (handler) {
          const given = await handler(payload, context);
          if (kind === "send") return handled;
          answered = isRejection(given) ? given : { kind: "response", payload: given as Payload };
        }
        // Without middleware nothing else checks it, nor sees it afterwards.
        if (kind === "call" && middleware.length === 0 && entry.active) {
          const answer = read(incoming, answered, request);
          if (answer) answers.set(answered, answer);
          // Reading it may have ended the message.
          else if (entry.active) report("response");
        }
        return answered;
      },
      check(given) {
        if (kind === "send") return isRejection(given) ? given : handled;
        const answer = read(incoming, given as InboundOutcome, request);
        if (!answer) return undefined;
        const checked = outcomeOf(answer);
        answers.set(checked, answer);
        return checked;
      },
      refusal: failed,
      report,
    });
    return answers.get(outcome);
  }

  async function handle(incoming: IncomingAction, payload: Payload): Promise<void> {
    const { kind, messageId, action } = incoming;
    const admission = inFlight.admit({
      ...(kind === "call" && { callId: messageId }),
      expired: () =>
        start(async () => {
          // What ends the connection may run the deadlines that it cancels.
          if (ended()) return;
          emit({ type: "handler-error", reason: "deadline", messageId, action });
          await refuse(incoming, "InternalError");
        }),
    });
    if (admission.kind === "closed") return;
    if (admission.kind === "full") {
      emit({ type: "overload", messageType: messageTypes[kind], messageId, action });
      // No code is assigned to it either: GenericError is an implementation policy.
      return refuse(incoming, "GenericError");
    }
    if (admission.kind === "failed") {
      emit({ type: "receive-error" });
      return refuse(incoming, "InternalError");
    }
    const { entry } = admission;
    let answer: Answer | undefined;
    let due: boolean;
    try {
      answer = await run(incoming, payload, entry);
    } finally {
      // Free again before the reply, which its receiver may answer at once.
      due = entry.settle();
    }
    if (!due) return;
    if (answer) await write(answer.message, answer.raw);
    else await refuse(incoming, "InternalError");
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
      tell({ type: "receive-error" });
      return refuse(message, "InternalError");
    }
    if (failure) return refusePayload(message, failure.code);
    // Recognized, and not supported: a known action is never NotImplemented.
    if (middleware.length === 0 && !handlers.has(action)) return refuse(message, "NotSupported");
    return handle(message, payload as Payload);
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

  return {
    receive: (message) => start(() => receive(message)),
    abort: (cause) => inFlight.abortAll(cause),
  };
}
