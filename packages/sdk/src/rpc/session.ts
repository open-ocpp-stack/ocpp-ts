import type {
  Binding,
  BindingFor,
  ProtocolProfile,
  Result,
  Role,
  Version,
} from "../model/index.js";
import type { ActionDescriptor } from "../validation/index.js";
import type {
  CallHandler,
  CallRequest,
  CallResponse,
  HasUnion,
  OfferInternals,
  OneAction,
  Peer,
  SendPayload,
  SentAction,
  VendorActions,
  VendorName,
} from "./actions.js";
import { createEngine } from "./engine.js";
import type { Engine } from "./engine.js";
import type { SessionEvent } from "./events.js";
import { createHistory } from "./history.js";
import type { Handler } from "./inbound.js";
import { createJsonChannel } from "./json-channel.js";
import type { CallFailure, Operation, SendFailure, WriteReceipt } from "./operations.js";
import type { CallOptions, QueueLimits, ResolvedDeadlines } from "./outbound.js";
import type { Clock, IdGenerator, Scheduler, Transport } from "./ports.js";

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

interface State {
  readonly engine: Engine;
  /** The station of the connection, on both sides of it. */
  readonly identity: string;
}

const states = new WeakMap<NegotiatedSession, State>();

function engineOf(session: NegotiatedSession): Engine {
  const state = states.get(session);
  if (!state) throw new TypeError("Expected an SDK-negotiated session");
  return state.engine;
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
  readonly scheduler: Scheduler;
  readonly ids: IdGenerator;
  readonly limits: QueueLimits;
  readonly deadlines: ResolvedDeadlines;
  readonly identity: string;
  readonly transport: Transport;
}): Session<V, B, R> {
  const { offer, binding, role, clock, scheduler, ids, limits, deadlines } = options;
  const { identity, transport } = options;
  const { version } = offer;
  const session = Object.freeze({ version, binding, role }) as unknown as Session<V, B, R>;
  const engine = createEngine({
    scope: { version, binding, role, offer: offer as unknown as OfferInternals },
    channel: createJsonChannel(transport, version),
    ids,
    clock,
    scheduler,
    history: createHistory(),
    limits,
    deadlines,
  });
  states.set(session, { engine, identity });
  return session;
}

/**
 * Sends a CALL. Its payload is encoded and checked before this returns: a later
 * change of `request` does not change the message.
 *
 * @throws TypeError when the session was not negotiated, a schema of its offer is
 * malformed or an option is not of its type, and RangeError when a deadline is
 * not a number from 0, or null. Nothing is sent then.
 */
export function submit<const S extends NegotiatedSession, const A extends OutgoingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingCall<NoInfer<S>>>,
  request: NoInfer<CallRequest<S["version"], A, VendorOf<S>>>,
  options?: CallOptions,
): Operation<CallResponse<S["version"], A, VendorOf<S>>> {
  const operation: unknown = engineOf(session).submit(action, request, options);

  // The caller's action selects its response type after OCPP message ID correlation.
  return operation as Operation<CallResponse<S["version"], A, VendorOf<S>>>;
}

/** The outcome of {@link submit}, which throws the same errors. */
export function call<const S extends NegotiatedSession, const A extends OutgoingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingCall<NoInfer<S>>>,
  request: NoInfer<CallRequest<S["version"], A, VendorOf<S>>>,
  options?: CallOptions,
): Promise<Result<CallResponse<S["version"], A, VendorOf<S>>, CallFailure>> {
  return submit<S, A>(session, action, request, options).outcome;
}

export async function send<const A extends StreamAction>(
  session: Session<"2.1", "json", "station">,
  action: A & OneAction<A, StreamAction>,
  request: NoInfer<SendPayload<"2.1", A>>,
): Promise<Result<WriteReceipt, SendFailure>> {
  return engineOf(session).send(action, request);
}

export function onCall<const S extends NegotiatedSession, const A extends IncomingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, IncomingCall<NoInfer<S>>>,
  handler: NoInfer<CallHandler<S["version"], A, VendorOf<S>>>,
): () => void {
  return engineOf(session).register("call", action, (raw) => (handler as unknown as Handler)(raw));
}

export function onSend<const A extends StreamAction, Outcome extends void | Promise<void>>(
  session: Session<"2.1", "json", "csms">,
  action: A & OneAction<A, StreamAction>,
  handler: (request: NoInfer<SendPayload<"2.1", A>>) => Outcome,
): () => void {
  return engineOf(session).register("send", action, (raw) =>
    handler(raw as unknown as SendPayload<"2.1", A>),
  );
}

export function onEvent<E extends SessionEvent["type"]>(
  session: NegotiatedSession,
  type: E,
  handler: (event: Extract<SessionEvent, { type: E }>) => void,
): () => void {
  return engineOf(session).onEvent((event) => {
    if (event.type === type) return handler(event as Extract<SessionEvent, { type: E }>);
  });
}
