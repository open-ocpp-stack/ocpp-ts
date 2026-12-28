// What a session makes of the messages it receives.
import { deepFreeze } from "../model/deep-freeze.js";
import type { Result, Role } from "../model/index.js";
import type { PayloadKind, ValidationContext, ValidationFailure } from "../validation/index.js";
import { boundId, isObject, isRpcErrorCode, versionRules } from "../wire/frames.js";
import type { Payload } from "../wire/index.js";
import { createAfterReply } from "./after-reply.js";
import type { AfterReplyTask, ReplyOutcome } from "./after-reply.js";
import { peer, refusalOf } from "./actions.js";
import type { ActionScope, EngineScope, OfferInternals } from "./actions.js";
import { isBeyondLimits } from "./compatibility.js";
import type { CompatibilityReport } from "./compatibility.js";
import { messageTypes, timestamp } from "./events.js";
import type { SessionEvents } from "./events.js";
import { createHistory } from "./history.js";
import { createInFlight } from "./in-flight.js";
import { sameJson } from "./same-json.js";
import { withoutPaths } from "./observation.js";
import type { ObservedVerdict, Observer } from "./observation.js";
import type { Orphans } from "./orphans.js";
import type {
  Channel,
  EncodedMessage,
  InboundMessage,
  MessageEnvelope,
  OutboundMessage,
  RefusedMessage,
} from "./messages.js";
import { compose } from "./middleware.js";
import type { ReplyFailure } from "./operations.js";
import type { Outbound } from "./outbound.js";
import type { Clock, Scheduler } from "./ports.js";
import { isCallError, callError } from "./call-error.js";
import type { CallError } from "./call-error.js";
import {
  isNoReply,
  isUncheckedReply,
  uncheckedCallError,
  uncheckedResponse,
} from "./unchecked-reply.js";
import type { NoReply, UncheckedReply } from "./unchecked-reply.js";

/** What is known of the peer on a connection. Frozen. */
export interface ConnectionContext {
  /** The station of the connection, on both sides of it. */
  readonly identity: string;
}

/** What the handling of a message comes to. */
export type InboundOutcome =
  | { readonly kind: "response"; readonly payload: Payload }
  | CallError
  /** What `uncheckedResponse` or `uncheckedCallError` gave. */
  | UncheckedReply
  /** What `noReply` gave: the CALL is left unanswered. */
  | NoReply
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
  readonly afterReply: (task: AfterReplyTask) => void;
  readonly failure?: Failure;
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
  readonly limits: {
    readonly maxInFlight: number;
    readonly maxOverdue: number;
    readonly deadlineMs: number | null;
  };
  /** The handlers that outlived the connections of its station identity. */
  readonly orphans?: Orphans | undefined;
}

export type Handler = (payload: Payload, context: MessageContext) => unknown;
/** As `Handler`, for a CALL whose payload is refused with the `failure` of the context. */
export type InvalidCallHandler = (payload: unknown, context: MessageContext) => unknown;
type Failure = ValidationFailure<ActionScope["version"]>;

/** A CALL that was sent. */
export interface PendingCall {
  readonly action: string;
  /** Keys of a DataTransfer request, which its response does not have. */
  readonly context: ValidationContext | undefined;
}

type ReplyResult = Result<Payload, ReplyFailure>;

/** What a reply is for its CALL. */
interface Reading {
  readonly result: ReplyResult;
  /** The code that refuses it. Absent of what is never answered. */
  readonly refusal?: string | undefined;
  /** Absent when no compatibility rule ran. */
  readonly report?: CompatibilityReport | undefined;
}

type ActionMessage = Extract<OutboundMessage, { kind: "call" | "send" }>;
type IncomingAction = Pick<ActionMessage, "kind" | "messageId" | "action" | "reread">;
type ReplyMessage = Exclude<OutboundMessage, ActionMessage>;

type AnswerMessage = Extract<ReplyMessage, { kind: "result" | "error" }>;

/** What a CALL is answered with, once it is checked. */
interface Answer {
  readonly message: AnswerMessage;
  readonly raw: string;
  /** As those of `EncodedMessage`. */
  readonly meta: unknown;
  readonly envelope: MessageEnvelope | undefined;
  /** The payload, or the details of an error, as the receiver reads it. */
  readonly payload: unknown;
  /** Of an unchecked reply. */
  readonly unchecked?: Unchecked | undefined;
}

/** What an unchecked reply comes to. */
interface Unchecked {
  /** Whether the session would have refused it. */
  readonly tolerated: boolean;
  /** Why the validation refuses its payload. */
  readonly failure?: Failure | undefined;
}

/** A reply ready to be written. */
export type EncodedReply = Pick<EncodedMessage, "raw" | "meta" | "envelope"> &
  Pick<Answer, "unchecked">;

/** What a CALL whose payload is refused is handled with. */
interface InvalidRequest {
  readonly handler: InvalidCallHandler;
  /** Frozen. */
  readonly failure: Failure;
}

const errorOutcome = (code: string) =>
  ({ kind: "error", code, description: "", details: {} }) as const;

/** The outcome of what threw or was refused. Every middleware may hold it. */
const failed = callError("InternalError", "", Object.freeze({}));
const lost: ReplyOutcome = Object.freeze({ kind: "failed" });
const handled = Object.freeze({ kind: "none" } as const);
const withheld: ReplyOutcome = Object.freeze({ kind: "withheld" });
/** What `run` gives for a CALL that `noReply` leaves unanswered. */
const unanswered = Symbol("unanswered");

/** May throw: `outcome` is what an application gave. */
function replyTo(messageId: string, outcome: InboundOutcome): AnswerMessage | undefined {
  if (isCallError(outcome) || (isUncheckedReply(outcome) && "code" in outcome)) {
    const { code, description, details } = outcome;
    return { kind: "error", messageId, code, description, details: details as Payload };
  }
  const { kind, payload } = outcome as Extract<InboundOutcome, { kind: "response" }>;
  return (kind === "response" || isUncheckedReply(outcome)) && isObject(payload)
    ? { kind: "result", messageId, payload }
    : undefined;
}

/** The outcome that `answer` is, which no one can change. */
function outcomeOf({ message, payload, unchecked }: Answer): InboundOutcome {
  const given = deepFreeze(payload) as Payload;
  if (unchecked) {
    return message.kind === "result"
      ? uncheckedResponse(given)
      : uncheckedCallError(message.code, message.description, given);
  }
  return message.kind === "result"
    ? Object.freeze({ kind: "response", payload: given })
    : callError(message.code as CallError["code"], message.description, given);
}

/** The validation of an offer, with the requester a binding check needs (ADR 0020). */
type TargetedValidate = (
  action: string,
  kind: PayloadKind<ActionScope["version"]>,
  payload: unknown,
  context: ValidationContext | undefined,
  requester: Role,
) => ReturnType<OfferInternals["validator"]["validate"]>;

/**
 * Why `payload` is invalid, as the CALL that `requester` sent carries it: a
 * request, or the response to it. Throws when a schema of the offer is malformed,
 * or what a binding check throws or wrongly returns; never falls back.
 */
export function check(
  { validator }: OfferInternals,
  action: string,
  kind: PayloadKind<ActionScope["version"]>,
  payload: unknown,
  requester: Role,
  context?: ValidationContext,
): Failure | undefined {
  const checked = (validator.validate as TargetedValidate)(
    action,
    kind,
    payload,
    context,
    requester,
  );
  return checked.ok ? undefined : checked.error;
}

/**
 * What the response to `request` is checked with. Of an invalid request, the keys
 * that are texts: without a vendor, the response is checked as the edition has it.
 */
export function responseContext(action: string, request: unknown): ValidationContext | undefined {
  if (action !== "DataTransfer" || !isObject(request)) return undefined;
  const { vendorId, messageId } = request as { vendorId?: unknown; messageId?: unknown };
  if (typeof vendorId !== "string") return undefined;
  return {
    dataTransfer: { vendorId, ...(typeof messageId === "string" && { messageId }) },
  };
}

/** What the observer alone is told of a message received. */
type ObservedText = Pick<InboundMessage, "raw" | "envelope">;

/** What is told of a reply received, refused by the codec for `reason` if there is one. */
interface ReceivedReply extends ObservedText {
  readonly kind: "result" | "error";
  /** That of an error. */
  readonly code?: string | undefined;
  readonly reason?: RefusedMessage["reason"];
}

/** The verdict on a reply. `reading` is absent when it was not read: it settles nothing. */
function verdictOf({ kind, reason }: ReceivedReply, reading: Reading | undefined): ObservedVerdict {
  if (!reading) {
    if (reason !== undefined) return { kind: "refused", reason };
    // The codec checks all that an error has.
    return { kind: kind === "error" ? "valid" : "unchecked" };
  }
  const { result, refusal, report } = reading;
  if (!result.ok && result.error.kind === "invalid-response") {
    const { failure } = result.error;
    return { kind: "refused", reason, code: refusal ?? failure?.code, failure };
  }
  return report ? { kind: "tolerated", failure: report.failure } : { kind: "valid" };
}

function invalidResponse(message: string, refusal?: string, failure?: Failure): Reading {
  const error = { kind: "invalid-response", message, ...(failure && { failure }) } as const;
  return { result: { ok: false, error }, refusal };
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

/**
 * Tells of the rules that ran on a message, with `send`. Its payloads and the paths
 * of its failure are left out of the event, for the capture of the offer: frozen
 * and bounded already.
 */
function tellRules(
  send: SessionEvents["emit"],
  message: { readonly messageType: 2 | 3 | 4; readonly messageId: string; readonly action: string },
  { original, normalized, failure, ...report }: CompatibilityReport,
): void {
  send(
    {
      type: "compatibility",
      ...message,
      ...report,
      ...(failure && { failure: withoutPaths(failure) }),
    },
    // A CALLERROR has no payload, and no failure.
    original && failure && (() => ({ original, failure, ...(normalized && { normalized }) })),
  );
}

export function createInbound({
  scope,
  handlers,
  invalidCall,
  encode,
  post,
  settle,
  fits,
  emit,
  observe,
  ended,
  clock,
  scheduler,
  handling,
}: {
  readonly scope: EngineScope;
  readonly handlers: ReadonlyMap<string, Handler>;
  /** The handler of the CALLs whose payload is refused, if any. */
  readonly invalidCall?: () => InvalidCallHandler | undefined;
  readonly encode: Channel["encode"];
  /** Hands a reply over, in its turn. `started` is that of `OutboundText`. */
  readonly post: (
    message: ReplyMessage,
    encoded: EncodedReply,
    /** Of the message it answers, when it is known. */
    action: string | undefined,
    started?: () => void,
  ) => Promise<Result<void, unknown>>;
  /** As `Outbound.receive`. */
  readonly settle: Outbound<PendingCall, Payload, ReplyFailure>["receive"];
  /** As `Outbound.fits`. */
  readonly fits: (raw: string) => boolean;
  readonly emit: SessionEvents["emit"];
  /** Undefined when the endpoint observes no message. */
  readonly observe?: Observer | undefined;
  /** Whether the connection has ended, which `abort` may be yet to follow. */
  readonly ended: () => boolean;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly handling: Handling;
}): {
  /**
   * Takes the messages of the channel. Never throws, and resolves once the
   * message, its handler and its reply included, has been dealt with.
   */
  readonly receive: (message: InboundMessage) => Promise<void>;
  /** Ends the messages in flight, without a word, and handles none afterwards. */
  readonly abort: (cause?: unknown) => void;
  /**
   * The action of the CALL `messageId`, if it is one of this connection whose
   * CALLRESULT gave the caller its value, not yet claimed. Claims it: once at most.
   */
  readonly claimResult: (messageId: unknown) => string | undefined;
} {
  const { version, offer, role } = scope;
  const { session, connection, middleware, limits, orphans } = handling;
  const { callResultError, payloadCode } = versionRules[version];
  const inFlight = createInFlight({ scheduler, ...limits, orphans });
  /** The actions of the CALLRESULTs given to the peer, by the ids of its CALLs. */
  const results = createHistory<string>();
  /** The actions of the CALLs settled with a value that the application has not refused. */
  const values = createHistory<string>();

  /** For a message that the end may have given up unseen: one that is not in flight. */
  const tell: typeof emit = (occurrence, content) => {
    if (!ended()) emit(occurrence, content);
  };

  /** Never rejects: settles once the task, its reply written included, has ended. */
  function start(task: () => Promise<void>): Promise<void> {
    return task().catch(() => tell({ type: "receive-error" }));
  }

  /**
   * Not after the end. A reply handed over before it still tells its failure.
   *
   * @returns Whether the transport has taken it.
   */
  async function write(
    message: ReplyMessage,
    encoded: EncodedReply,
    action: string | undefined,
    started?: () => void,
  ): Promise<boolean> {
    if (ended()) return false;
    const written = await post(message, encoded, action, started);
    if (written.ok) return true;
    const { kind, messageId } = message;
    emit({ type: "write-failure", messageType: messageTypes[kind], messageId: boundId(messageId) });
    return false;
  }

  /** As `write`. Rejects when the reply cannot be encoded. Makes none after the end. */
  async function reply(message: ReplyMessage, action?: string): Promise<boolean> {
    if (ended()) return false;
    const encoded = encode(message);
    if (!encoded.ok) throw encoded.error;
    return write(message, encoded.value, action);
  }

  /** The code that refuses an incoming action before its payload. Not async: it delays no handler. */
  function refusalCode({ kind, messageId, action }: IncomingAction): string | undefined {
    // A CALLERROR covers it (J16, P4-201 and P4-21 §4.2.3), and no code is
    // assigned to it: GenericError is an implementation policy.
    if (kind === "call" && inFlight.hasCall(messageId)) return "GenericError";
    return refusalOf(scope, kind, action, peer(role));
  }

  /**
   * Whether this is a copy of a CALL being handled (ADR 0021): the same action, and
   * the same payload as it arrived. The reply to the first one answers it too.
   */
  function isCopy({ kind, messageId, action, payload }: ActionMessage): boolean {
    const first = kind === "call" ? inFlight.requestOf(messageId) : undefined;
    return (
      first?.reread !== undefined && first.action === action && sameJson(first.reread(), payload)
    );
  }

  /** Answers a refused CALL; a refused SEND is dropped. */
  async function refuse({ kind, messageId, action }: IncomingAction, code: string): Promise<void> {
    if (kind === "call") await reply({ ...errorOutcome(code), messageId }, action);
  }

  // Typed handlers only ever see an object payload: a CALL or SEND carrying
  // anything else is reported, and a CALL is answered with its payload code.
  // Only `onInvalidCall` takes another one.
  function tellInvalid(incoming: IncomingAction, failure: Failure, delivered: boolean): void {
    const { kind, messageId, action } = incoming;
    tell({
      type: "invalid-payload",
      messageType: messageTypes[kind],
      messageId,
      action,
      failure: withoutPaths(failure),
      delivered,
    });
  }

  async function refusePayload(incoming: IncomingAction, failure: Failure): Promise<void> {
    tellInvalid(incoming, failure, false);
    await refuse(incoming, failure.code);
  }

  /** The failure of a payload that is no object, as the validator tells it. */
  function notAnObject({ kind, action }: IncomingAction): Failure {
    const diagnostic = {
      instancePath: "",
      keyword: "type",
      category: "structure",
      code: payloadCode,
    } as const;
    const failure = {
      version,
      action,
      kind: kind === "call" ? "request" : "send",
      code: payloadCode,
      diagnostics: [diagnostic],
    };
    return failure as Failure;
  }

  /** What a CALL that is not admitted comes to when a listener had its id taken. */
  function refusedAgain(message: ActionMessage): (() => Promise<void> | void) | undefined {
    const { messageId, action } = message;
    if (isCopy(message)) return () => emit({ type: "duplicate-call", messageId, action });
    const refusal = refusalCode(message);
    return refusal === undefined ? undefined : () => refuse(message, refusal);
  }

  /**
   * What the compatibility rules make of a payload refused with `failure`. Must not
   * throw: without it, the strict refusal stands.
   */
  function review(
    action: string,
    kind: "request" | "response",
    payload: Payload,
    failure: Failure,
    context?: ValidationContext,
  ) {
    const direction = kind === "response" ? "incoming-response" : "incoming-request";
    const accepts = (candidate: unknown) => {
      try {
        const requester = kind === "request" ? peer(role) : role;
        return check(offer, action, kind, candidate, requester, context) === undefined;
      } catch {
        return false;
      }
    };
    try {
      const { propertyOf } = offer;
      return offer.compatibility?.review(
        { action, direction, payload, failure, propertyOf },
        accepts,
      );
    } catch {
      return undefined;
    }
  }

  /** The same of a CALLERROR whose description is too long. */
  function reviewLongError(action: string) {
    try {
      return offer.compatibility?.reviewLongError(action);
    } catch {
      return undefined;
    }
  }

  /** The result of a call, from the payload of its CALLRESULT. */
  function readResult({ action, context }: PendingCall, payload: unknown): Reading {
    if (!isObject(payload)) {
      return invalidResponse("CALLRESULT payload is not a JSON object", payloadCode);
    }
    try {
      const failure = check(offer, action, "response", payload, role, context);
      if (!failure) return { result: { ok: true, value: payload as Payload } };
      const { accepted, report } =
        review(action, "response", payload as Payload, failure, context) ?? {};
      if (accepted) return { result: { ok: true, value: accepted }, report };
      const { code } = failure;
      const refused = invalidResponse(`CALLRESULT payload is invalid: ${code}`, code, failure);
      return { ...refused, report };
    } catch {
      return invalidResponse("CALLRESULT payload could not be checked", "InternalError");
    }
  }

  /** The result of a call of `action`, from a reply that the channel refuses. */
  function readRefused({ message, due, longError }: RefusedMessage, action: string): Reading {
    const refusal = due?.kind === "result-error" ? due.code : undefined;
    const refused = invalidResponse(message, refusal);
    if (!longError) return refused;
    const { accepted, report } = reviewLongError(action) ?? {};
    const error = { kind: "remote", ...longError } as const;
    return accepted ? { result: { ok: false, error }, report } : { ...refused, report };
  }

  /**
   * Settles the CALL in flight, if it has this id. `read` must not throw, and runs
   * before the settlement: what it reports is told afterwards.
   *
   * Answers a refused CALLRESULT (P2-21 FR.06, "SHALL respond with a RPC Framework:
   * CALLRESULTERROR") when it is the first reply to a CALL that this connection
   * remembers: at most once by CALL, so that two sides never answer each other for
   * ever. A reply to a CALL of another connection is not one to answer. It drops
   * the others, which the receiver is "allowed" to (P4-21 §4.2.3).
   */
  async function receiveReply(
    message: ReceivedReply,
    messageId: string,
    read: (pending: PendingCall) => Reading,
  ): Promise<void> {
    const { kind, code, raw, envelope } = message;
    const seen = (action: string | undefined, reading: Reading | undefined): void =>
      observe?.(
        { direction: "incoming", kind, messageId, action, code, raw, envelope },
        verdictOf(message, reading),
      );
    let settled: { readonly action: string; readonly reading: Reading } | undefined;
    const match = settle(messageId, (pending) => {
      const reading = read(pending);
      settled = { action: pending.action, reading };
      return reading.result;
    });
    let refusal: string | undefined;
    let answered: string | undefined;
    if (match.kind !== "settled") {
      // An error is never answered, nor a reply to no CALL of this connection.
      const late =
        kind === "result" && callResultError && match.kind === "late"
          ? read(match.context)
          : undefined;
      seen(match.kind === "unmatched" ? undefined : match.context.action, late);
      // A listener of its `frame` or `refused-frame` event may have ended the connection.
      if (ended()) return;
      emit({
        type: "late-response",
        messageType: messageTypes[kind],
        messageId,
        ...(match.kind !== "unmatched" && { action: match.context.action }),
        reply: match.kind,
      });
      if (late && match.kind !== "unmatched") {
        const { action } = match.context;
        answered = action;
        if (late.report) {
          tellRules(tell, { messageType: 3, messageId, action }, late.report);
        }
        ({ refusal } = late);
      }
    } else if (settled) {
      const { action, reading } = settled;
      const { result, report } = reading;
      // Before any listener, which may refuse it at once.
      if (result.ok) values.record(messageId, action);
      answered = action;
      seen(action, reading);
      if (report) {
        tellRules(tell, { messageType: messageTypes[kind], messageId, action }, report);
      }
      // A listener of its report, or the write of the next CALL, may have ended the connection.
      if (!result.ok && result.error.kind === "invalid-response") {
        tell({ type: "invalid-response", messageId, action });
      }
      ({ refusal } = reading);
    }
    if (refusal === undefined || !callResultError) return;
    const error = { kind: "result-error", messageId, code: refusal } as const;
    await reply({ ...error, description: "", details: {} }, answered);
  }

  async function receiveRefused(message: RefusedMessage & ObservedText): Promise<void> {
    const { reason, refused, messageId, due, longError, raw, envelope } = message;
    emit({
      type: "refused-frame",
      reason,
      ...(refused !== undefined && { messageType: messageTypes[refused] }),
      ...(messageId !== undefined && { messageId: boundId(messageId) }),
    });
    // A reply whose id no CALL can have is a refused frame, and no more.
    const isReply = refused === "result" || refused === "error";
    if (isReply && messageId !== undefined && reason !== "invalid-message-id") {
      const reply = { kind: refused, code: longError?.code, reason, raw, envelope };
      return receiveReply(reply, messageId, ({ action }) => readRefused(message, action));
    }
    const incoming = refusedPayload(message);
    const refusal = incoming && refusalCode(incoming);
    const failure = incoming && refusal === undefined ? notAnObject(incoming) : undefined;
    observe?.(
      { direction: "incoming", kind: refused, messageId, action: incoming?.action, raw, envelope },
      { kind: "refused", reason, code: refusal ?? failure?.code ?? due?.code, failure },
    );
    if (incoming && refusal !== undefined) await refuse(incoming, refusal);
    else if (incoming && failure) await refusePayload(incoming, failure);
    // A CALLRESULT whose id no CALL can have, unread or too long, owes a
    // CALLRESULTERROR on 2.1 (P2-21 FR.06), which settles no CALL; other reply
    // errors wait for their CALL.
    else if (
      due?.kind === "error" ||
      (due?.kind === "result-error" && reason === "invalid-message-id")
    ) {
      await reply({ description: "", details: {}, ...due });
    }
  }

  /**
   * What a CALL is answered with for `outcome`. Undefined when it is neither a
   * call error that its edition admits, a valid response nor an unchecked reply that
   * the binding can carry, or does not fit. `invalid` is told why the validation
   * refuses the response.
   */
  function read(
    { messageId, action }: IncomingAction,
    outcome: InboundOutcome,
    context: ValidationContext | undefined,
    invalid: (failure: Failure) => void,
  ): Answer | undefined {
    try {
      // In the try too: reading what an application gave may throw (a revoked proxy).
      const message = replyTo(messageId, outcome);
      if (!message) return undefined;
      const isUnchecked = isUncheckedReply(outcome);
      const strict = encode(message);
      const encoded = strict.ok || !isUnchecked ? strict : encode(message, true);
      if (!encoded.ok) return undefined;
      const { raw, payload, meta, envelope } = encoded.value;
      if (!fits(raw)) return undefined;
      const failure =
        message.kind === "result"
          ? check(offer, action, "response", payload, peer(role), context)
          : undefined;
      if (isUnchecked) {
        const unchecked = { tolerated: !strict.ok || failure !== undefined, failure };
        return { message, raw, payload, meta, envelope, unchecked };
      }
      if (failure) {
        invalid(failure);
        return undefined;
      }
      return { message, raw, payload, meta, envelope };
    } catch {
      // What cannot be checked is not sent.
      return undefined;
    }
  }

  /** Answers `InternalError` to a CALL that was admitted, as its `afterReply` tells it. */
  async function fail({ kind, messageId, action }: IncomingAction): Promise<ReplyOutcome> {
    if (kind === "send") return handled;
    const code = "InternalError";
    return (await reply({ ...errorOutcome(code), messageId }, action))
      ? { kind: "error", code }
      : lost;
  }

  /** The only place that runs a handler, and at once when nothing is around it. */
  async function run(
    incoming: IncomingAction,
    payload: unknown,
    entry: { readonly signal: AbortSignal; readonly active: boolean },
    afterReply: (task: AfterReplyTask) => void,
    invalidRequest: InvalidRequest | undefined,
  ): Promise<Answer | typeof unanswered | undefined> {
    const { kind, messageId, action } = incoming;
    const { signal } = entry;
    const receivedAt = timestamp(clock);
    // The clock may have ended the message.
    if (!entry.active) return undefined;
    const failure = invalidRequest?.failure;
    const context = Object.freeze({
      session,
      messageId,
      action,
      connection,
      signal,
      receivedAt,
      afterReply,
      ...(failure && { failure }),
    });
    // Before the handler, which may change its request.
    const request = responseContext(action, payload);
    /** The outcomes that were checked, with the text that was. */
    const answers = new Map<InboundOutcome, Answer | typeof unanswered>();
    // Of the outcome refused last, until it is reported: a step that throws has none.
    let refused: Failure | undefined;
    const invalid = (failure: Failure) => {
      refused = deepFreeze(failure);
    };
    const report = (reason: "exception" | "response" | "middleware") => {
      const why = refused;
      refused = undefined;
      emit({
        type: "handler-error",
        reason,
        messageId,
        action,
        ...(why !== undefined && { failure: why }),
      });
    };

    const outcome = await compose<MessageContext, InboundOutcome>(middleware, {
      context,
      active: () => entry.active,
      async innermost() {
        let answered: InboundOutcome = callError("NotSupported");
        // Validated, unless the handler is that of the invalid ones.
        const handler = invalidRequest?.handler ?? (handlers.get(action) as InvalidCallHandler);
        if (handler) {
          const given = await handler(payload, context);
          if (kind === "send") return handled;
          answered =
            isCallError(given) || isUncheckedReply(given) || isNoReply(given)
              ? given
              : { kind: "response", payload: given as Payload };
          // Left to the session, which refuses it as it would without this handler.
          if (invalidRequest && given === undefined) {
            answered = callError(invalidRequest.failure.code as CallError["code"]);
          }
        }
        // Without middleware nothing else checks it, nor sees it afterwards.
        if (isNoReply(answered)) answers.set(answered, unanswered);
        else if (kind === "call" && middleware.length === 0 && entry.active) {
          const answer = read(incoming, answered, request, invalid);
          if (answer) answers.set(answered, answer);
          // Reading it may have ended the message.
          else if (entry.active) report("response");
        }
        return answered;
      },
      check(given) {
        if (kind === "send") return isCallError(given) ? given : handled;
        if (isNoReply(given)) {
          answers.set(given, unanswered);
          return given;
        }
        const answer = read(incoming, given as InboundOutcome, request, invalid);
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

  /** The peer may refuse a CALLRESULT from the start of its write. */
  async function give(
    answer: Answer,
    { messageId, action }: IncomingAction,
  ): Promise<ReplyOutcome> {
    const { message } = answer;
    const recorded = callResultError && message.kind === "result";
    const taken = await write(
      message,
      answer,
      action,
      recorded ? () => results.record(messageId, action) : undefined,
    );
    if (!taken) return lost;
    return message.kind === "result" ? { kind: "result" } : { kind: "error", code: message.code };
  }

  /**
   * Admits a message, then has `tellAll` tell what its events say of it: a listener that
   * has another CALL received finds the id of this one taken, and its place too.
   */
  async function handle(
    incoming: IncomingAction,
    payload: unknown,
    tellAll?: (admitted: boolean) => void,
    invalidRequest?: InvalidRequest,
  ): Promise<void> {
    const { kind, messageId, action } = incoming;
    const after = createAfterReply(() =>
      emit({ type: "handler-error", reason: "after-reply", messageId, action }),
    );
    /** Answers, then has the tasks run, whatever comes of the reply. */
    const answered = async (outcome: Promise<ReplyOutcome>): Promise<void> => {
      try {
        after.settle(await outcome);
      } finally {
        after.settle(lost);
      }
    };
    const admission = inFlight.admit({
      ...(kind === "call" && {
        callId: messageId,
        request: { action, reread: incoming.reread },
      }),
      expired: () =>
        void start(async () => {
          // What ends the connection may run the deadlines that it cancels.
          if (ended()) return after.settle(lost);
          emit({ type: "handler-error", reason: "deadline", messageId, action });
          await answered(fail(incoming));
        }),
      // A message that the end of the connection gives up has no reply.
      dropped: () => after.settle(lost),
    });
    tellAll?.(admission.kind === "admitted");
    if (admission.kind === "closed") return;
    if (admission.kind === "full") {
      const { bound } = admission;
      emit({ type: "overload", messageType: messageTypes[kind], messageId, action, bound });
      // No code is assigned to it either: GenericError is an implementation policy.
      return refuse(incoming, "GenericError");
    }
    if (admission.kind === "failed") {
      emit({ type: "receive-error" });
      return refuse(incoming, "InternalError");
    }
    const { entry } = admission;
    let answer: Answer | typeof unanswered | undefined;
    let due: boolean;
    try {
      answer = await run(incoming, payload, entry, after.add, invalidRequest);
    } finally {
      // Free again before the reply, which its receiver may answer at once.
      due = entry.settle();
    }
    if (!due) return;
    // Nothing is written, and the CALL is forgotten: its place is already free.
    if (answer === unanswered) return after.settle(withheld);
    await answered(answer ? give(answer, incoming) : fail(incoming));
  }

  async function receiveAction(message: ActionMessage & ObservedText): Promise<void> {
    const { kind, messageId, action, payload, raw, envelope } = message;
    const seen = (verdict: ObservedVerdict): void =>
      observe?.({ direction: "incoming", kind, messageId, action, raw, envelope }, verdict);
    if (isCopy(message)) {
      seen({ kind: "unchecked" });
      return emit({ type: "duplicate-call", messageId, action });
    }
    const refusal = refusalCode(message);
    if (refusal !== undefined) {
      seen({ kind: "refused", code: refusal });
      return refuse(message, refusal);
    }
    let failure: Failure | undefined;
    // The channel accepts a null payload (J16 Table 4, P4 §4.1.5); handlers do not.
    if (!isObject(payload)) failure = notAnObject(message);
    else {
      try {
        failure = check(offer, action, kind === "call" ? "request" : "send", payload, peer(role));
      } catch {
        seen({ kind: "refused", code: "InternalError" });
        tell({ type: "receive-error" });
        return refuse(message, "InternalError");
      }
    }
    const reviewed =
      failure && kind === "call" && isObject(payload)
        ? review(action, "request", payload as Payload, failure)
        : undefined;
    const accepted = reviewed?.accepted;
    // What still refuses the payload, once the rules ran.
    const refused = accepted ? undefined : failure;
    const taker = refused && kind === "call" ? invalidCall?.() : undefined;
    const tellAll = (admitted: boolean): void => {
      if (!failure) seen({ kind: "valid" });
      else if (accepted || taker) seen({ kind: "tolerated", failure });
      else seen({ kind: "refused", code: failure.code, failure });
      if (reviewed) tellRules(tell, { messageType: 2, messageId, action }, reviewed.report);
      if (refused) tellInvalid(message, refused, admitted && taker !== undefined);
    };
    if (refused && !taker) {
      tellAll(false);
      return refuse(message, refused.code);
    }
    const isSupported = () => taker !== undefined || middleware.length > 0 || handlers.has(action);
    const invalidRequest = taker && refused && { handler: taker, failure: deepFreeze(refused) };
    if (isSupported()) return handle(message, accepted ?? payload, tellAll, invalidRequest);
    tellAll(false);
    // A listener may have had a CALL of the same id admitted, or registered the handler.
    const reused = refusedAgain(message);
    if (reused !== undefined) return reused();
    // Recognized, and not supported: a known action is never NotImplemented.
    if (!isSupported()) return refuse(message, "NotSupported");
    return handle(message, accepted ?? payload);
  }

  async function receive(message: InboundMessage): Promise<void> {
    if (message.kind === "refused") return receiveRefused(message);
    const { kind, messageId, raw, envelope } = message;
    emit({ type: "frame", direction: "incoming", messageType: messageTypes[kind], messageId });
    if (kind === "call" || kind === "send") return receiveAction(message);
    if (kind === "result") {
      return receiveReply({ kind, raw, envelope }, messageId, (pending) =>
        readResult(pending, message.payload),
      );
    }
    const { code, description, details } = message;
    if (kind === "error") {
      const error = { kind: "remote", code, description, details } as const;
      return receiveReply({ kind, code, raw, envelope }, messageId, () => ({
        result: { ok: false, error },
      }));
    }
    const action = results.get(messageId);
    observe?.(
      { direction: "incoming", kind, messageId, action, code, raw },
      { kind: action === undefined ? "unchecked" : "valid" },
    );
    // The code is the peer's string: the event keeps only one that the edition defines.
    // Only 2.1 has a CALLRESULTERROR (`versionRules`): no other edition reaches here.
    const told = version === "2.1" && isRpcErrorCode(version, code) ? code : "non-standard";
    emit(
      { type: "call-result-error", messageId, ...(action !== undefined && { action }), code: told },
      // Details within the bounds of a payload, which make them safe to freeze.
      // Implementation policy: beyond them, the code and the description go alone.
      () => ({
        code,
        description,
        ...(!isBeyondLimits(details) && { details: deepFreeze(details) }),
      }),
    );
  }

  return {
    receive: (message) => start(() => receive(message)),
    abort: (cause) => inFlight.abortAll(cause),
    claimResult(messageId) {
      const id = messageId as string;
      const action = values.get(id);
      // Forgotten, not recorded again: that would make it the newest.
      if (action !== undefined) values.delete(id);
      return action;
    },
  };
}
