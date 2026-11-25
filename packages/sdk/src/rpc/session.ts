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
  ValidationExtensions,
  ValidationFailure,
  Validator,
} from "../validation/index.js";
import type { Payload } from "../wire/index.js";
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
import { createEvents } from "./events.js";
import type { SessionEvent, SessionEvents } from "./events.js";
import { check, createInbound, responseContext } from "./inbound.js";
import type { Handler, PendingCall, ReplyFailure } from "./inbound.js";
import { createJsonChannel, messageTypes } from "./json-channel.js";
import type { Channel } from "./json-channel.js";
import type { OutboundMessage } from "./messages.js";
import type { Clock, IdGenerator, Transport } from "./ports.js";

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

/** What an offer holds: validation and authorization share its registries. */
export interface OfferInternals<V extends SessionVersion = SessionVersion> {
  readonly version: V;
  readonly validator: Validator<V>;
  /** Deeply frozen. */
  readonly extensions: ValidationExtensions<V>;
}

interface State {
  readonly handlers: Map<string, Handler>;
  readonly events: SessionEvents;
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

function emitFrame(
  state: State,
  direction: "incoming" | "outgoing",
  { kind, messageId }: OutboundMessage,
): void {
  state.events.emit({ type: "frame", direction, messageType: messageTypes[kind], messageId });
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
  const failure = check(state.offer, message.action, kind, encoded.value.payload);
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

/** Opens a session on a connection, once its offer has been selected. */
export function openSession<
  V extends SessionVersion,
  B extends BindingFor<V>,
  R extends Role,
>(options: {
  readonly offer: OfferInternals<V>;
  readonly binding: B;
  readonly role: R;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly identity: string;
  readonly transport: Transport;
}): Session<V, B, R> {
  const { offer, binding, role, clock, ids, identity, transport } = options;
  const { version } = offer;
  const session = Object.freeze({ version, binding, role }) as unknown as Session<V, B, R>;
  const channel = createJsonChannel(transport, version);
  const state: State = {
    handlers: new Map(),
    events: createEvents(clock),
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
    message: createInbound({
      scope: state,
      handlers: state.handlers,
      encode: (message) => channel.encode(message),
      post: (message, raw) => post(state, message, raw),
      settle: (messageId, read) => state.correlation.receive(messageId, read),
      emit: (occurrence) => state.events.emit(occurrence),
    }),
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
  return stateFor(session).events.on((event) => {
    if (event.type === type) return handler(event as Extract<SessionEvent, { type: E }>);
  });
}
