import { prototypeActions } from "../model/index.js";
import type {
  Binding,
  BindingFor,
  BootNotification16Request,
  BootNotification16Response,
  BootNotification2xRequest,
  BootNotification2xResponse,
  JsonProfile,
  NotifyPeriodicEventStream,
  ProtocolProfile,
  Reset16Request,
  Reset16Response,
  Reset2xRequest,
  Reset2xResponse,
  Result,
  Role,
  Version,
} from "../model/index.js";
import { isObject, versionRules } from "../wire/frames.js";
import { decodeFrame, encodeFrame } from "../wire/index.js";
import type { EncodableFrame, OcppFrame, Payload } from "../wire/index.js";

declare class SessionIdentity {
  private readonly identity: never;
}

type SessionFor<P extends ProtocolProfile, R extends Role> = P extends ProtocolProfile
  ? R extends Role
    ? P & SessionIdentity & { readonly role: R }
    : never
  : never;

export type Session<V extends Version, B extends BindingFor<V>, R extends Role> = SessionFor<
  Extract<ProtocolProfile, { version: V; binding: B }>,
  R
>;

export type NegotiatedSession = Session<Version, Binding, Role>;

type CallAction<R extends Role> = (typeof prototypeActions)[R]["CALL"];
type SendAction = (typeof prototypeActions)["station"]["SEND"];

type Peer<R extends Role> = R extends "station" ? "csms" : "station";

// Every version is named: one without a session has no payload here. Exported
// for the type tests only, the entry points do not re-export them.
export type CallRequest<
  V extends Version,
  A extends CallAction<Role>,
> = A extends "BootNotification"
  ? V extends "1.6"
    ? BootNotification16Request
    : V extends "2.0.1" | "2.1"
      ? BootNotification2xRequest
      : never
  : V extends "1.6"
    ? Reset16Request
    : V extends "2.0.1" | "2.1"
      ? Reset2xRequest<V>
      : never;

export type CallResponse<
  V extends Version,
  A extends CallAction<Role>,
> = A extends "BootNotification"
  ? V extends "1.6"
    ? BootNotification16Response
    : V extends "2.0.1" | "2.1"
      ? BootNotification2xResponse
      : never
  : V extends "1.6"
    ? Reset16Response
    : V extends "2.0.1" | "2.1"
      ? Reset2xResponse
      : never;

type HasUnion<T, Member = T> = T extends unknown ? ([Member] extends [T] ? false : true) : never;
type Narrowed<S extends NegotiatedSession> = true extends HasUnion<S> ? never : S;

export type SendFailure =
  | { readonly kind: "unsupported-action" }
  | { readonly kind: "transport"; readonly cause: unknown };

export type CallFailure =
  | SendFailure
  | { readonly kind: "invalid-response"; readonly message: string }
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

interface State {
  readonly handlers: Map<string, Handler>;
  readonly listeners: Set<Listener>;
  readonly pending: Map<string, (result: Result<Payload, CallFailure>) => void>;
  readonly write: (raw: string) => void | Promise<void>;
  readonly version: Version;
  nextId: number;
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

async function write(
  state: State,
  frame: OutgoingFrame,
  raw = encode(state, frame),
): Promise<void> {
  await state.write(raw);
  emit(state, {
    type: "frame",
    direction: "outgoing",
    messageType: frame[0],
    messageId: frame[1],
  });
}

function supports(session: NegotiatedSession, role: Role, type: "CALL" | "SEND", action: string) {
  if (type === "CALL") return prototypeActions[role].CALL === action;
  return (
    session.version === "2.1" &&
    session.binding === "json" &&
    role === "station" &&
    prototypeActions.station.SEND === action
  );
}

function peer(role: Role): Role {
  return role === "station" ? "csms" : "station";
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
  const resolve = state.pending.get(messageId);
  if (!resolve) return;
  state.pending.delete(messageId);
  resolve(result);
}

function invalidResponse(message: string): Result<Payload, CallFailure> {
  return { ok: false, error: { kind: "invalid-response", message } };
}

type PayloadRefusal = Omit<Extract<SessionEvent, { type: "invalid-payload" }>, "type">;

// An unsigned CALL or SEND refused only for its payload (an array or a
// scalar), with the action the decoder checked before the payload (row 7).
function refusedPayload(
  decoded: Extract<ReturnType<typeof decodeFrame>, { ok: false }>,
): PayloadRefusal | undefined {
  const { reason, messageType, messageId } = decoded.diagnostic;
  if (reason !== "invalid-payload" || messageId === undefined) return undefined;
  if (messageType !== 2 && messageType !== 6) return undefined;
  const frame: unknown[] = JSON.parse(decoded.raw);
  // A signed CALL (P4 §7.1) refused for its extension or payload stays ignored.
  if (frame.length !== 4 || typeof frame[2] !== "string") return undefined;
  return { messageType, messageId, action: frame[2] };
}

// Typed handlers only ever see an object payload: a CALL or SEND carrying
// anything else is reported, and a CALL is answered with its payload code.
async function refusePayload(
  state: State,
  refused: PayloadRefusal,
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
      const code = response.kind === "call-error" ? response.code : undefined;
      await refusePayload(stateFor(session), refused, code);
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
    const payload = frame[2];
    settle(
      state,
      messageId,
      isObject(payload)
        ? { ok: true, value: payload as Payload }
        : invalidResponse("CALLRESULT payload is not a JSON object"),
    );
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
  // `decodeFrame` accepts a null payload (J16 Table 4, P4 §4.1.5); handlers do not.
  if (!isObject(payload)) {
    await refusePayload(
      state,
      { messageType: frame[0], messageId, action },
      versionRules[session.version].payloadCode,
    );
    return;
  }
  const handler = state.handlers.get(action);
  if (!handler || !supports(session, peer(session.role), type === 2 ? "CALL" : "SEND", action)) {
    if (type === 2) await write(state, [4, messageId, "NotImplemented", "", {}]);
    return;
  }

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
  } catch {
    emit(state, { type: "handler-error", messageId, action });
    if (type === 2) await write(state, [4, messageId, "InternalError", "", {}]);
    return;
  }
  await write(state, reply, rawReply);
}

export function bindSession<V extends JsonProfile["version"], R extends Role>(
  version: V,
  role: R,
  writeRaw: State["write"],
  subscribe: (receiver: (raw: string) => void) => void,
): Session<V, "json", R> {
  const session = Object.freeze({ version, binding: "json", role }) as Session<V, "json", R>;
  const state: State = {
    handlers: new Map(),
    listeners: new Set(),
    pending: new Map(),
    write: writeRaw,
    version,
    nextId: 0,
  };
  states.set(session, state);
  subscribe((raw) => {
    void receive(session, raw).catch(() => emit(state, { type: "receive-error" }));
  });
  return session;
}

export function submit<
  const S extends NegotiatedSession,
  const A extends CallAction<NoInfer<S>["role"]>,
>(
  session: S & Narrowed<S>,
  action: A,
  request: NoInfer<CallRequest<S["version"], A>>,
): Operation<CallResponse<S["version"], A>> {
  const state = stateFor(session);
  const messageId = String(++state.nextId);
  const outcome = new Promise<Result<Payload, CallFailure>>((resolve) => {
    if (!supports(session, session.role, "CALL", action)) {
      resolve({ ok: false, error: { kind: "unsupported-action" } });
      return;
    }

    state.pending.set(messageId, resolve);
    void write(state, [2, messageId, action, request]).catch((cause: unknown) => {
      state.pending.delete(messageId);
      resolve({ ok: false, error: { kind: "transport", cause } });
    });
  });

  // The caller's action selects its response type after OCPP message ID correlation.
  return { messageId, outcome } as Operation<CallResponse<S["version"], A>>;
}

export function call<
  const S extends NegotiatedSession,
  const A extends CallAction<NoInfer<S>["role"]>,
>(
  session: S & Narrowed<S>,
  action: A,
  request: NoInfer<CallRequest<S["version"], A>>,
): Promise<Result<CallResponse<S["version"], A>, CallFailure>> {
  return submit<S, A>(session, action, request).outcome;
}

export async function send(
  session: Session<"2.1", "json", "station">,
  action: SendAction,
  request: NotifyPeriodicEventStream,
): Promise<Result<WriteReceipt, SendFailure>> {
  const state = stateFor(session);
  if (!supports(session, session.role, "SEND", action)) {
    return { ok: false, error: { kind: "unsupported-action" } };
  }
  const messageId = String(++state.nextId);
  try {
    await write(state, [6, messageId, action, request]);
    return { ok: true, value: { messageId, written: true } };
  } catch (cause) {
    return { ok: false, error: { kind: "transport", cause } };
  }
}

function register(
  session: NegotiatedSession,
  type: "CALL" | "SEND",
  action: string,
  handler: Handler,
): () => void {
  const state = stateFor(session);
  if (!supports(session, peer(session.role), type, action)) {
    throw new TypeError("Action cannot be received on this session");
  }
  if (state.handlers.has(action)) throw new Error("An action handler is already registered");
  state.handlers.set(action, handler);
  return () => {
    if (state.handlers.get(action) === handler) state.handlers.delete(action);
  };
}

export function onCall<
  const S extends NegotiatedSession,
  const A extends CallAction<Peer<NoInfer<S>["role"]>>,
>(
  session: S & Narrowed<S>,
  action: A,
  handler: (
    request: NoInfer<CallRequest<S["version"], A>>,
  ) => NoInfer<CallResponse<S["version"], A> | Promise<CallResponse<S["version"], A>>>,
): () => void {
  return register(session, "CALL", action, (raw) =>
    handler(raw as unknown as CallRequest<S["version"], A>),
  );
}

export function onSend<Outcome extends void | Promise<void>>(
  session: Session<"2.1", "json", "csms">,
  action: SendAction,
  handler: (request: NotifyPeriodicEventStream) => Outcome,
): () => void {
  return register(session, "SEND", action, (raw) =>
    handler(raw as unknown as NotifyPeriodicEventStream),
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
