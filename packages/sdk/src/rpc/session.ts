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
import { decodeFrame, encodeFrame } from "../wire/index.js";
import type { EncodableFrame, OcppFrame, Payload } from "../wire/index.js";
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
import type { IdGenerator, Transport } from "./ports.js";

type SessionVersion = ProtocolProfile["version"];

// Contravariant: a session may forget vendor actions and never gains one.
declare class SessionIdentity<in Vendor> {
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
  readonly resolve: (result: Result<Payload, CallFailure>) => void;
}

interface State {
  readonly handlers: Map<string, Handler>;
  readonly listeners: Set<Listener>;
  readonly pending: Map<string, PendingCall>;
  readonly version: SessionVersion;
  readonly binding: Binding;
  readonly role: Role;
  readonly offer: OfferInternals;
  readonly ids: IdGenerator;
  /** The station of the connection, on both sides of it. */
  readonly identity: string;
  readonly transport: Transport;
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

function emitFrame(state: State, direction: "incoming" | "outgoing", frame: OcppFrame): void {
  emit(state, { type: "frame", direction, messageType: frame[0], messageId: frame[1] });
}

type OutgoingFrame = readonly unknown[] & Pick<OcppFrame, 0 | 1>;

function encode(state: State, frame: OutgoingFrame): string {
  // The session only builds frames its version defines, with payloads typed by
  // the action; `encodeFrame` checks the same rules again at runtime.
  const encoded = encodeFrame(frame as EncodableFrame<Version>, { version: state.version });
  if (!encoded.ok) throw new TypeError(`Expected a serializable OCPP frame: ${encoded.message}`);
  return encoded.raw;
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

/** The payload of an encoded frame, as its receiver reads it. */
function payloadOf(raw: string): unknown {
  return (JSON.parse(raw) as readonly unknown[]).at(-1);
}

/** What the response to a valid `request` is checked with. */
function responseContext(action: string, request: unknown): ValidationContext | undefined {
  if (action !== "DataTransfer") return undefined;
  const { vendorId, messageId } = request as { vendorId: string; messageId?: string };
  return { dataTransfer: { vendorId, ...(messageId !== undefined && { messageId }) } };
}

/**
 * Encodes a CALL or a SEND, then checks the text: what the caller's object
 * returns to another read, or later, does not change the message.
 */
function prepare(
  state: State,
  frame: readonly [2 | 6, string, string, unknown],
): Result<{ readonly raw: string; readonly payload: unknown }, SendFailure> {
  let raw: string;
  let payload: unknown;
  try {
    raw = encode(state, frame);
    payload = payloadOf(raw);
  } catch (cause) {
    return { ok: false, error: { kind: "transport", cause } };
  }
  const failure = check(state, frame[2], frame[0] === 2 ? "request" : "send", payload);
  return failure
    ? { ok: false, error: { kind: "invalid-request", failure } }
    : { ok: true, value: { raw, payload } };
}

async function write(
  state: State,
  frame: OutgoingFrame,
  raw = encode(state, frame),
): Promise<void> {
  await state.transport.write(raw);
  emit(state, {
    type: "frame",
    direction: "outgoing",
    messageType: frame[0],
    messageId: frame[1],
  });
}

// A CALLERROR refused only for a field limit (the 2.x description over
// 255 characters, P4 Table 7) still settles its pending call.
function toleratedCallError(
  decoded: Extract<ReturnType<typeof decodeFrame>, { ok: false }>,
): OcppFrame | undefined {
  const { reason, messageType, messageId } = decoded.diagnostic;
  if (reason !== "invalid-error" || messageType !== 4 || messageId === undefined) return undefined;
  const [, , code, description, details]: unknown[] = JSON.parse(decoded.raw);
  if (typeof code !== "string" || typeof description !== "string") return undefined;
  if (details === null || typeof details !== "object" || Array.isArray(details)) return undefined;
  return [4, messageId, code, description, details as Payload];
}

function settle(state: State, messageId: string, result: Result<Payload, CallFailure>): void {
  const call = state.pending.get(messageId);
  if (!call) return;
  state.pending.delete(messageId);
  call.resolve(result);
}

function invalidResponse(
  message: string,
  failure?: ValidationFailure<SessionVersion>,
): Result<Payload, CallFailure> {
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
): Result<Payload, CallFailure> {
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

type IncomingAction = Omit<Extract<SessionEvent, { type: "invalid-payload" }>, "type">;

// An unsigned CALL or SEND refused only for its payload (an array or a
// scalar), with the action the decoder checked before the payload (row 7).
function refusedPayload(
  decoded: Extract<ReturnType<typeof decodeFrame>, { ok: false }>,
): IncomingAction | undefined {
  const { reason, messageType, messageId } = decoded.diagnostic;
  if (reason !== "invalid-payload" || messageId === undefined) return undefined;
  if (messageType !== 2 && messageType !== 6) return undefined;
  const frame: unknown[] = JSON.parse(decoded.raw);
  // A signed CALL (P4 §7.1) refused for its extension or payload stays ignored.
  if (frame.length !== 4 || typeof frame[2] !== "string") return undefined;
  return { messageType, messageId, action: frame[2] };
}

/** The code that refuses an incoming action, if any. Not async: it delays no handler. */
function incomingRefusal(state: State, { messageType, action }: IncomingAction) {
  return refusalOf(state, messageType === 2 ? "call" : "send", action, peer(state.role));
}

/** Answers a refused CALL; a refused SEND is dropped. */
async function refuseAction(
  state: State,
  { messageType, messageId }: IncomingAction,
  code: string,
): Promise<void> {
  if (messageType === 2) await write(state, [4, messageId, code, "", {}]);
}

// Typed handlers only ever see an object payload: a CALL or SEND carrying
// anything else is reported, and a CALL is answered with its payload code.
async function refusePayload(
  state: State,
  refused: IncomingAction,
  code: string | undefined,
): Promise<void> {
  emit(state, { type: "invalid-payload", ...refused });
  if (refused.messageType === 2 && code !== undefined) {
    await write(state, [4, refused.messageId, code, "", {}]);
  }
}

async function receive(session: NegotiatedSession, raw: string): Promise<void> {
  // Refused frames are ignored, except a CALLRESULT, CALL or SEND refused for
  // its payload and a CALLERROR refused only for its description length.
  const decoded = decodeFrame(raw, { version: session.version });
  if (!decoded.ok) {
    const { reason, message, messageType, messageId, response } = decoded.diagnostic;
    // A CALLRESULT whose payload is not an object still settles its call.
    if (reason === "invalid-payload" && messageType === 3 && messageId !== undefined) {
      settle(stateFor(session), messageId, invalidResponse(message));
      return;
    }
    const refused = refusedPayload(decoded);
    if (refused) {
      const state = stateFor(session);
      const refusal = incomingRefusal(state, refused);
      if (refusal !== undefined) {
        await refuseAction(state, refused, refusal);
        return;
      }
      const code = response.kind === "call-error" ? response.code : undefined;
      await refusePayload(state, refused, code);
      return;
    }
  }
  const frame = decoded.ok ? decoded.frame : toleratedCallError(decoded);
  if (!frame) return;
  // Signed CALLs (P4 §7.1) are not supported by the session and are ignored.
  if (frame.length === 5 && frame[0] === 2) return;
  const [type, messageId] = frame;
  const state = stateFor(session);
  emitFrame(state, "incoming", frame);

  if (frame[0] === 3) {
    const pending = state.pending.get(messageId);
    if (pending) settle(state, messageId, responseResult(state, pending, frame[2]));
    return;
  }
  if (frame[0] === 4) {
    settle(state, messageId, {
      ok: false,
      error: { kind: "remote", code: frame[2], description: frame[3], details: frame[4] },
    });
    return;
  }

  if (type === 5) return;
  const [, , action, payload] = frame;
  const incoming = { messageType: frame[0], messageId, action };
  const refusal = incomingRefusal(state, incoming);
  if (refusal !== undefined) {
    await refuseAction(state, incoming, refusal);
    return;
  }
  // `decodeFrame` accepts a null payload (J16 Table 4, P4 §4.1.5); handlers do not.
  if (!isObject(payload)) {
    await refusePayload(state, incoming, versionRules[session.version].payloadCode);
    return;
  }
  let failure: ValidationFailure<SessionVersion> | undefined;
  try {
    failure = check(state, action, type === 2 ? "request" : "send", payload);
  } catch {
    emit(state, { type: "receive-error" });
    if (type === 2) await write(state, [4, messageId, "InternalError", "", {}]);
    return;
  }
  if (failure) {
    await refusePayload(state, incoming, failure.code);
    return;
  }
  const handler = state.handlers.get(action);
  if (!handler) {
    if (type === 2) await write(state, [4, messageId, "NotImplemented", "", {}]);
    return;
  }

  // Before the handler, which may change its request.
  const context = responseContext(action, payload);
  let reply: OutgoingFrame;
  let rawReply: string;
  try {
    const response = await handler(payload);
    if (type !== 2) return;
    if (response === null || typeof response !== "object" || Array.isArray(response)) {
      throw new TypeError("Expected a CALL response object");
    }
    reply = [3, messageId, response];
    rawReply = encode(state, reply);
    if (check(state, action, "response", payloadOf(rawReply), context)) {
      throw new TypeError("Expected a valid CALL response");
    }
  } catch {
    emit(state, { type: "handler-error", messageId, action });
    if (type === 2) await write(state, [4, messageId, "InternalError", "", {}]);
    return;
  }
  await write(state, reply, rawReply);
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
  states.set(session, {
    handlers: new Map(),
    listeners: new Set(),
    pending: new Map(),
    version,
    binding,
    role,
    offer: offer as unknown as OfferInternals,
    ids,
    identity,
    transport,
  });
  const state = stateFor(session);
  transport.subscribe({
    message(raw) {
      void receive(session, raw).catch(() => emit(state, { type: "receive-error" }));
    },
    closed() {},
  });
  return session;
}

/** Not async: what a validator throws reaches the caller at once. */
function exchange(
  state: State,
  frame: readonly [2, string, string, unknown],
): Promise<Result<Payload, CallFailure>> {
  const [, messageId, action] = frame;
  if (refusalOf(state, "call", action, state.role) !== undefined) {
    return Promise.resolve({ ok: false, error: { kind: "unsupported-action" } });
  }
  const prepared = prepare(state, frame);
  if (!prepared.ok) return Promise.resolve(prepared);
  const { raw, payload } = prepared.value;
  return new Promise((resolve) => {
    state.pending.set(messageId, { action, context: responseContext(action, payload), resolve });
    void write(state, frame, raw).catch((cause: unknown) => {
      state.pending.delete(messageId);
      resolve({ ok: false, error: { kind: "transport", cause } });
    });
  });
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
  const outcome = exchange(state, [2, messageId, action, request]);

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
  const frame = [6, messageId, action, request] as const;
  const prepared = prepare(state, frame);
  if (!prepared.ok) return prepared;
  try {
    await write(state, frame, prepared.value.raw);
    return { ok: true, value: { messageId, written: true } };
  } catch (cause) {
    return { ok: false, error: { kind: "transport", cause } };
  }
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
