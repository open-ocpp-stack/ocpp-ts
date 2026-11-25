import type {
  Binding,
  BindingFor,
  ProtocolProfile,
  Result,
  Role,
  Version,
} from "../model/index.js";
import type {
  ActionDescriptor,
  PayloadKind,
  ValidationContext,
  ValidationExtensions,
  ValidationFailure,
  Validator,
} from "../validation/index.js";
import { isObject, versionRules } from "../wire/frames.js";
import type { OcppFrame, Payload } from "../wire/index.js";
import { peer, refusalOf } from "./actions.js";
import type {
  CallHandler,
  CallRequest,
  CallResponse,
  HasUnion,
  OneAction,
  Peer,
  SendPayload,
  SentAction,
  VendorActions,
  VendorName,
} from "./actions.js";
import { createCorrelation } from "./correlation.js";
import type { Correlation } from "./correlation.js";
import { createJsonChannel, messageTypes } from "./json-channel.js";
import type { Channel } from "./json-channel.js";
import type { InboundMessage, OutboundMessage, RefusedMessage } from "./messages.js";
import type { IdGenerator, Transport } from "./ports.js";

type SessionVersion = ProtocolProfile["version"];

// Contravariant: a session may forget vendor actions and never gains one.
declare class SessionIdentity<Vendor> {
  private readonly identity: (vendor: Vendor) => void;
}

type SessionFor<P extends ProtocolProfile, R extends Role, Vendor> = P extends ProtocolProfile
  ? R extends Role
    ? P & SessionIdentity<Vendor> & { readonly role: R }
    : never
  : never;

/** A {@link Session} from its {@link VendorActions}. */
export type SessionWith<V extends Version, B extends Binding, R extends Role, Vendor> = SessionFor<
  Extract<ProtocolProfile, { version: V; binding: B }>,
  R,
  Vendor
>;

/**
 * A session, which only a negotiation creates. `X` are the vendor actions of the
 * local offer, which a session may forget and never gains. While `X` is generic,
 * a session forgets all of them or none: not one part of a union.
 */
export type Session<
  V extends Version,
  B extends BindingFor<V>,
  R extends Role,
  X extends ActionDescriptor = never,
> = V extends Version ? SessionWith<V, B, R, VendorActions<V, X>> : never;

export type NegotiatedSession = Session<Version, Binding, Role>;

type Narrowed<S extends NegotiatedSession> = true extends HasUnion<S> ? never : S;

/** The vendor actions that `S` carries, on JSON only. */
type VendorOf<S> = S extends SessionIdentity<infer Vendor> & { readonly binding: "json" }
  ? Vendor
  : never;

// The routes of a vendor action are not literal types: both directions take it,
// and `authorizeAction` refuses the wrong one.
/** The CALL actions that session `S` sends. */
type OutgoingCall<S extends NegotiatedSession> =
  | SentAction<S["version"], S["binding"], S["role"], "CALL">
  | VendorName<VendorOf<S>>;
/** The CALL actions that session `S` receives. */
type IncomingCall<S extends NegotiatedSession> =
  | SentAction<S["version"], S["binding"], Peer<S["role"]>, "CALL">
  | VendorName<VendorOf<S>>;
/** The only SEND actions: those of a 2.1 station over JSON. */
type StreamAction = SentAction<"2.1", "json", "station", "SEND">;

export type SendFailure =
  | { readonly kind: "unsupported-action" }
  /** The payload, as it would travel, is invalid: nothing is written. */
  | { readonly kind: "invalid-request"; readonly failure: ValidationFailure<SessionVersion> }
  | { readonly kind: "transport"; readonly cause: unknown };

export type CallFailure =
  | SendFailure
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

export interface Operation<T> {
  readonly messageId: string;
  readonly outcome: Promise<Result<T, CallFailure>>;
}

export interface WriteReceipt {
  readonly messageId: string;
  readonly written: true;
}

export type SessionEvent =
  | {
      readonly type: "frame";
      readonly direction: "incoming" | "outgoing";
      readonly messageType: OcppFrame[0];
      readonly messageId: string;
    }
  | { readonly type: "handler-error"; readonly messageId: string; readonly action: string }
  | {
      readonly type: "invalid-payload";
      readonly messageType: 2 | 6;
      readonly messageId: string;
      readonly action: string;
    }
  | { readonly type: "receive-error" };

type Listener = (event: SessionEvent) => void;
type Handler = (payload: Payload | null) => unknown;

/** What an offer holds: validation and authorization share its registries. */
export interface OfferInternals<V extends SessionVersion = SessionVersion> {
  readonly version: V;
  readonly validator: Validator<V>;
  /** Deeply frozen. */
  readonly extensions: ValidationExtensions<V>;
}

interface PendingCall {
  readonly action: string;
  /** Keys of a DataTransfer request, which its response does not have. */
  readonly context: ValidationContext | undefined;
}

type ReplyFailure = Exclude<CallFailure, SendFailure>;
type ReplyResult = Result<Payload, ReplyFailure>;

interface State {
  readonly handlers: Map<string, Handler>;
  readonly listeners: Set<Listener>;
  readonly channel: Channel;
  readonly correlation: Correlation<PendingCall, Payload, ReplyFailure>;
  readonly version: SessionVersion;
  readonly binding: Binding;
  readonly role: Role;
  readonly offer: OfferInternals;
  readonly ids: IdGenerator;
  /** The station of the connection, on both sides of it. */
  readonly identity: string;
}

const states = new WeakMap<NegotiatedSession, State>();

function stateFor(session: NegotiatedSession): State {
  const state = states.get(session);
  if (!state) throw new TypeError("Expected an SDK-negotiated session");
  return state;
}

function emit(state: State, event: SessionEvent): void {
  const observation = Object.freeze(event);
  const observers = [...state.listeners];
  for (const listener of observers) {
    try {
      void Promise.resolve(listener(observation)).catch(() => {});
    } catch {
      // Observers cannot change the outcome of protocol processing.
    }
  }
}

function emitFrame(
  state: State,
  direction: "incoming" | "outgoing",
  { kind, messageId }: OutboundMessage,
): void {
  emit(state, { type: "frame", direction, messageType: messageTypes[kind], messageId });
}

/** Why `payload` is invalid. Throws when a schema of the offer is malformed. */
function check(
  state: State,
  action: string,
  kind: PayloadKind<SessionVersion>,
  payload: unknown,
  context?: ValidationContext,
): ValidationFailure<SessionVersion> | undefined {
  const checked = state.offer.validator.validate(action, kind, payload, context);
  return checked.ok ? undefined : checked.error;
}

/** What the response to a valid `request` is checked with. */
function responseContext(action: string, request: unknown): ValidationContext | undefined {
  if (action !== "DataTransfer") return undefined;
  const { vendorId, messageId } = request as { vendorId: string; messageId?: string };
  return { dataTransfer: { vendorId, ...(messageId !== undefined && { messageId }) } };
}

type ActionMessage = Extract<OutboundMessage, { kind: "call" | "send" }>;

/**
 * Encodes a CALL or a SEND, then checks the text: what the caller's object
 * returns to another read, or later, does not change the message.
 */
function prepare(
  state: State,
  message: ActionMessage,
): Result<{ readonly raw: string; readonly payload: unknown }, SendFailure> {
  const encoded = state.channel.encode(message);
  if (!encoded.ok) return { ok: false, error: { kind: "transport", cause: encoded.error } };
  const kind = message.kind === "call" ? "request" : "send";
  const failure = check(state, message.action, kind, encoded.value.payload);
  return failure ? { ok: false, error: { kind: "invalid-request", failure } } : encoded;
}

/** Writes a message that waits for no reply. */
function post(state: State, message: OutboundMessage, raw: string) {
  return state.correlation.post({
    raw,
    ...(message.kind === "send" && { messageId: message.messageId }),
    written: () => emitFrame(state, "outgoing", message),
  }).outcome;
}

/** Rejects when the reply cannot be written. */
async function reply(state: State, message: OutboundMessage, raw: string): Promise<void> {
  const written = await post(state, message, raw);
  if (!written.ok) throw written.error.cause;
}

async function replyError(state: State, messageId: string, code: string): Promise<void> {
  const message = { kind: "error", messageId, code, description: "", details: {} } as const;
  await reply(state, message, encodeOrThrow(state, message).raw);
}

/** Throws when the message cannot be encoded. */
function encodeOrThrow(state: State, message: OutboundMessage) {
  const result = state.channel.encode(message);
  if (!result.ok) throw result.error;
  return result.value;
}

function invalidResponse(
  message: string,
  failure?: ValidationFailure<SessionVersion>,
): ReplyResult {
  return {
    ok: false,
    error: { kind: "invalid-response", message, ...(failure && { failure }) },
  };
}

/** The result of a call, from the payload of its CALLRESULT. */
function responseResult(
  state: State,
  { action, context }: PendingCall,
  payload: unknown,
): ReplyResult {
  if (!isObject(payload)) return invalidResponse("CALLRESULT payload is not a JSON object");
  try {
    const failure = check(state, action, "response", payload, context);
    return failure
      ? invalidResponse(`CALLRESULT payload is invalid: ${failure.code}`, failure)
      : { ok: true, value: payload as Payload };
  } catch {
    return invalidResponse("CALLRESULT payload could not be checked");
  }
}

type IncomingAction = Pick<ActionMessage, "kind" | "messageId" | "action">;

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

/** The code that refuses an incoming action, if any. Not async: it delays no handler. */
function incomingRefusal(state: State, { kind, action }: IncomingAction) {
  return refusalOf(state, kind, action, peer(state.role));
}

/** Answers a refused CALL; a refused SEND is dropped. */
async function refuseAction(
  state: State,
  { kind, messageId }: IncomingAction,
  code: string,
): Promise<void> {
  if (kind === "call") await replyError(state, messageId, code);
}

// Typed handlers only ever see an object payload: a CALL or SEND carrying
// anything else is reported, and a CALL is answered with its payload code.
async function refusePayload(
  state: State,
  { kind, messageId, action }: IncomingAction,
  code: string | undefined,
): Promise<void> {
  const messageType = messageTypes[kind];
  emit(state, { type: "invalid-payload", messageType, messageId, action });
  if (kind === "call" && code !== undefined) await replyError(state, messageId, code);
}

// Refused messages are ignored, except a CALLRESULT, CALL or SEND refused for
// its payload.
async function receiveRefused(state: State, message: RefusedMessage): Promise<void> {
  const { reason, refused, messageId } = message;
  // A CALLRESULT whose payload is not an object still settles its call.
  if (reason === "invalid-payload" && refused === "result" && messageId !== undefined) {
    state.correlation.receive(messageId, () => invalidResponse(message.message));
    return;
  }
  const incoming = refusedPayload(message);
  if (!incoming) return;
  const refusal = incomingRefusal(state, incoming);
  if (refusal !== undefined) await refuseAction(state, incoming, refusal);
  else await refusePayload(state, incoming, message.due?.code);
}

async function receive(state: State, message: InboundMessage): Promise<void> {
  if (message.kind === "refused") {
    await receiveRefused(state, message);
    return;
  }
  emitFrame(state, "incoming", message);

  if (message.kind === "result") {
    const { messageId, payload } = message;
    state.correlation.receive(messageId, (pending) => responseResult(state, pending, payload));
    return;
  }
  if (message.kind === "error") {
    const { messageId, code, description, details } = message;
    state.correlation.receive(messageId, () => ({
      ok: false,
      error: { kind: "remote", code, description, details },
    }));
    return;
  }

  if (message.kind === "result-error") return;
  const { kind, messageId, action, payload } = message;
  const refusal = incomingRefusal(state, message);
  if (refusal !== undefined) {
    await refuseAction(state, message, refusal);
    return;
  }
  // The channel accepts a null payload (J16 Table 4, P4 §4.1.5); handlers do not.
  if (!isObject(payload)) {
    await refusePayload(state, message, versionRules[state.version].payloadCode);
    return;
  }
  let failure: ValidationFailure<SessionVersion> | undefined;
  try {
    failure = check(state, action, kind === "call" ? "request" : "send", payload);
  } catch {
    emit(state, { type: "receive-error" });
    if (kind === "call") await replyError(state, messageId, "InternalError");
    return;
  }
  if (failure) {
    await refusePayload(state, message, failure.code);
    return;
  }
  const handler = state.handlers.get(action);
  if (!handler) {
    if (kind === "call") await replyError(state, messageId, "NotImplemented");
    return;
  }

  // Before the handler, which may change its request.
  const context = responseContext(action, payload);
  let response: OutboundMessage;
  let raw: string;
  try {
    const result = await handler(payload as Payload);
    if (kind !== "call") return;
    if (!isObject(result)) throw new TypeError("Expected a CALL response object");
    response = { kind: "result", messageId, payload: result };
    const { raw: text, payload: sent } = encodeOrThrow(state, response);
    if (check(state, action, "response", sent, context)) {
      throw new TypeError("Expected a valid CALL response");
    }
    raw = text;
  } catch {
    emit(state, { type: "handler-error", messageId, action });
    if (kind === "call") await replyError(state, messageId, "InternalError");
    return;
  }
  await reply(state, response, raw);
}

/** Opens a session on a connection, once its offer has been selected. */
export function openSession<
  V extends SessionVersion,
  B extends BindingFor<V>,
  R extends Role,
>(options: {
  readonly offer: OfferInternals<V>;
  readonly binding: B;
  readonly role: R;
  readonly ids: IdGenerator;
  readonly identity: string;
  readonly transport: Transport;
}): Session<V, B, R> {
  const { offer, binding, role, ids, identity, transport } = options;
  const { version } = offer;
  const session = Object.freeze({ version, binding, role }) as unknown as Session<V, B, R>;
  const channel = createJsonChannel(transport, version);
  const state: State = {
    handlers: new Map(),
    listeners: new Set(),
    channel,
    correlation: createCorrelation({ write: (raw) => channel.write(raw) }),
    version,
    binding,
    role,
    offer: offer as unknown as OfferInternals,
    ids,
    identity,
  };
  states.set(session, state);
  channel.subscribe({
    message(message) {
      void receive(state, message).catch(() => emit(state, { type: "receive-error" }));
    },
    closed() {},
  });
  return session;
}

/** Not async: what a validator throws reaches the caller at once. */
function exchange(
  state: State,
  message: ActionMessage & { readonly kind: "call" },
): Promise<Result<Payload, CallFailure>> {
  const { messageId, action } = message;
  if (refusalOf(state, "call", action, state.role) !== undefined) {
    return Promise.resolve({ ok: false, error: { kind: "unsupported-action" } });
  }
  const prepared = prepare(state, message);
  if (!prepared.ok) return Promise.resolve(prepared);
  const { raw, payload } = prepared.value;
  return state.correlation.submit({
    messageId,
    raw,
    context: { action, context: responseContext(action, payload) },
    written: () => emitFrame(state, "outgoing", message),
  }).outcome;
}

/**
 * Sends a CALL. Its payload is encoded and checked before this returns: a later
 * change of `request` does not change the message.
 *
 * @throws TypeError when the session was not negotiated, or a schema of its
 * offer is malformed.
 */
export function submit<const S extends NegotiatedSession, const A extends OutgoingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingCall<NoInfer<S>>>,
  request: NoInfer<CallRequest<S["version"], A, VendorOf<S>>>,
): Operation<CallResponse<S["version"], A, VendorOf<S>>> {
  const state = stateFor(session);
  const messageId = state.ids.next();
  const outcome = exchange(state, { kind: "call", messageId, action, payload: request });

  // The caller's action selects its response type after OCPP message ID correlation.
  return { messageId, outcome } as Operation<CallResponse<S["version"], A, VendorOf<S>>>;
}

/** The outcome of {@link submit}, which throws the same errors. */
export function call<const S extends NegotiatedSession, const A extends OutgoingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingCall<NoInfer<S>>>,
  request: NoInfer<CallRequest<S["version"], A, VendorOf<S>>>,
): Promise<Result<CallResponse<S["version"], A, VendorOf<S>>, CallFailure>> {
  return submit<S, A>(session, action, request).outcome;
}

export async function send<const A extends StreamAction>(
  session: Session<"2.1", "json", "station">,
  action: A & OneAction<A, StreamAction>,
  request: NoInfer<SendPayload<"2.1", A>>,
): Promise<Result<WriteReceipt, SendFailure>> {
  const state = stateFor(session);
  if (refusalOf(state, "send", action, state.role) !== undefined) {
    return { ok: false, error: { kind: "unsupported-action" } };
  }
  const messageId = state.ids.next();
  const message = { kind: "send", messageId, action, payload: request } as const;
  const prepared = prepare(state, message);
  if (!prepared.ok) return prepared;
  const written = await post(state, message, prepared.value.raw);
  return written.ok ? { ok: true, value: { messageId, written: true } } : written;
}

function register(
  session: NegotiatedSession,
  frame: "call" | "send",
  action: string,
  handler: Handler,
): () => void {
  const state = stateFor(session);
  if (refusalOf(state, frame, action, peer(state.role)) !== undefined) {
    throw new TypeError("Action cannot be received on this session");
  }
  if (state.handlers.has(action)) throw new Error("An action handler is already registered");
  state.handlers.set(action, handler);
  return () => {
    if (state.handlers.get(action) === handler) state.handlers.delete(action);
  };
}

export function onCall<const S extends NegotiatedSession, const A extends IncomingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, IncomingCall<NoInfer<S>>>,
  handler: NoInfer<CallHandler<S["version"], A, VendorOf<S>>>,
): () => void {
  return register(session, "call", action, (raw) => (handler as unknown as Handler)(raw));
}

export function onSend<const A extends StreamAction, Outcome extends void | Promise<void>>(
  session: Session<"2.1", "json", "csms">,
  action: A & OneAction<A, StreamAction>,
  handler: (request: NoInfer<SendPayload<"2.1", A>>) => Outcome,
): () => void {
  return register(session, "send", action, (raw) =>
    handler(raw as unknown as SendPayload<"2.1", A>),
  );
}

export function onEvent<E extends SessionEvent["type"]>(
  session: NegotiatedSession,
  type: E,
  handler: (event: Extract<SessionEvent, { type: E }>) => void,
): () => void {
  const { listeners } = stateFor(session);
  const listener: Listener = (event) => {
    if (event.type === type) return handler(event as Extract<SessionEvent, { type: E }>);
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
