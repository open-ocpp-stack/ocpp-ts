import type {
  Binding,
  BindingFor,
  ProtocolProfile,
  Result,
  Role,
  Version,
} from "../model/index.js";
import { expect } from "../validation/extensions.js";
import type { ActionDescriptor } from "../validation/index.js";
import { isObject } from "../wire/frames.js";
import type { Payload, RpcErrorCode } from "../wire/index.js";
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
import type { CallHistory, Engine, HandlerEntry } from "./engine.js";
import { endpointEventsOf } from "./endpoint.js";
import type { Endpoint, Offers, SoapOffers } from "./endpoint.js";
import type { EndpointEvents } from "./endpoint-events.js";
import type { EndpointEvent, Initiator, SessionEvent } from "./events.js";
import type { HandlerContext, InvalidCallContext, Middleware } from "./handlers.js";
import type { Handler, Handling, InvalidCallHandler } from "./inbound.js";
import type { Observation } from "./observation.js";
import { createJsonChannel } from "./json-channel.js";
import type { Channel, ReceivedFrame } from "./messages.js";
import type {
  CallFailure,
  Operation,
  CallResultErrorFailure,
  CallResultErrorReceipt,
  SendFailure,
  RawFailure,
  RawReceipt,
  UncheckedOperation,
  WriteReceipt,
} from "./operations.js";
import type { Orphans } from "./orphans.js";
import type { CallOptions, QueueLimits, ResolvedDeadlines, SendOptions } from "./outbound.js";
import type { Clock, IdGenerator, Scheduler, Transport } from "./ports.js";

type SessionVersion = ProtocolProfile["version"];

// Contravariant: a session may forget vendor actions and never gains one.
/**
 * Part of what a {@link Session} is, named so that declarations can spell an
 * inferred session. A type only: it has no value.
 */
export declare class SessionBrand<Vendor> {
  // Not `private`: declarations drop the type of a private member, and the brand with it.
  protected readonly brand: (vendor: Vendor) => void;
}

type SessionFor<P extends ProtocolProfile, R extends Role, Vendor> = P extends ProtocolProfile
  ? R extends Role
    ? P & SessionBrand<Vendor> & { readonly role: R }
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

// The text is what the compiler shows for a session of several versions, roles or bindings.
type Narrowed<S extends NegotiatedSession> =
  true extends HasUnion<S> ? "Narrow this session to one version, binding and role first" : S;

/** The vendor actions that `S` carries, on JSON only. */
type VendorOf<S> = S extends SessionBrand<infer Vendor> & { readonly binding: "json" }
  ? Vendor
  : never;

// The routes of a vendor action are not literal types: both directions take it,
// and `authorizeAction` refuses the wrong one.
/** The CALL actions that session `S` sends, those of {@link call}. */
export type OutgoingAction<S extends NegotiatedSession> =
  | SentAction<S["version"], S["binding"], S["role"], "CALL">
  | VendorName<VendorOf<S>>;
/** The CALL actions that session `S` receives. */
type IncomingCall<S extends NegotiatedSession> =
  | SentAction<S["version"], S["binding"], Peer<S["role"]>, "CALL">
  | VendorName<VendorOf<S>>;
/** The only SEND actions: those of a 2.1 station over JSON. */
type StreamAction = SentAction<"2.1", "json", "station", "SEND">;

/**
 * What {@link call} takes after its session, for a function that wraps it:
 *
 * ```ts
 * const request = <const A extends OutgoingAction<S>>(...args: CallArguments<S, A>) =>
 *   call<S, A>(session, ...args);
 * ```
 */
export type CallArguments<S extends NegotiatedSession, A extends OutgoingAction<S>> = [
  action: A & OneAction<A, OutgoingAction<S>>,
  request: CallRequest<S["version"], A, VendorOf<S>, S["binding"]>,
  options?: CallOptions,
];

/** What {@link call} resolves to, for the action `A` of session `S`. */
export type CallResult<S extends NegotiatedSession, A extends OutgoingAction<S>> = Result<
  CallResponse<S["version"], A, VendorOf<S>, S["binding"]>,
  CallFailure
>;

/**
 * Handlers of CALLs that session `S` receives, those of {@link onCalls}. With
 * `satisfies`, a map written on its own keeps the types of its handlers.
 */
export type CallHandlers<S extends NegotiatedSession> = {
  readonly [A in IncomingCall<S>]?: CallHandler<
    S["version"],
    A,
    VendorOf<S>,
    HandlerContext<S, A>,
    S["binding"]
  >;
};

type KeyOf<T> = T extends unknown ? keyof T : never;

/**
 * Refuses the keys of `Given`, a union or not, that are not in `All`: a literal
 * has no other key by itself, but a variable may. `unknown`, and not an object
 * without keys, lets the compiler refuse what shares no key with the handlers.
 */
type NoOtherKey<Given, All> = [KeyOf<Given>] extends [All]
  ? unknown
  : { readonly [K in Exclude<KeyOf<Given>, All>]: never };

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
export function openSession<V extends SessionVersion, B extends BindingFor<V>, R extends Role>(
  options: {
    readonly offer: OfferInternals<V>;
    readonly binding: B;
    readonly role: R;
    readonly clock: Clock;
    readonly scheduler: Scheduler;
    readonly middleware: readonly Middleware[];
    readonly handlers: Handling["limits"];
    /** Default: no message is observed. */
    readonly observation?: Observation | undefined;
    /** Default: the handlers that outlive the session are not counted. */
    readonly orphans?: Orphans;
    readonly ids: IdGenerator;
    readonly limits: QueueLimits;
    readonly deadlines: ResolvedDeadlines;
    readonly history: CallHistory;
    /** Called once, when the session ends. */
    readonly ended?: () => void;
    /** Called once, after the endpoint was told the end of the session. */
    readonly told?: () => void;
    /**
     * Called with the session before `session-opened` is told, so that a
     * listener of that event can already reach it (a reconnecting connector).
     */
    readonly created?: (session: Session<V, B, R>) => void;
    readonly identity: string;
    /**
     * The endpoint that the session reports to, with the id of its connection,
     * which the transport drew from {@link EndpointEvents.connectionId}, and which
     * side ended the connection, read once when the session ends. Every session
     * has one.
     */
    readonly endpoint: {
      readonly events: EndpointEvents;
      readonly connectionId: string;
      readonly initiator: () => Initiator;
    };
  } & (
    | {
        /** A connection of OCPP-J texts, which the session reads as frames. */
        readonly transport: Transport;
        readonly channel?: never;
      }
    | {
        /** The messages of another binding, which its transport encodes. */
        readonly channel: Channel;
        readonly transport?: never;
      }
  ),
): Session<V, B, R> {
  const { offer, binding, role, clock, scheduler, ids, limits, deadlines, endpoint } = options;
  const { history, identity, middleware, handlers, orphans } = options;
  const { version } = offer;
  const session = Object.freeze({ version, binding, role }) as unknown as Session<V, B, R>;
  const { events, connectionId, initiator } = endpoint;
  options.created?.(session);
  // Before the engine, which may subscribe to a transport that has frames:
  // numbered first, and told once the session is registered.
  const connection = events.open({ connectionId, identity });
  const release = options.ended;
  let over = false;
  // Once: by the engine when the channel closes, or here when the open fails.
  const end = (by: () => Initiator) => {
    if (over) return;
    over = true;
    try {
      release?.();
    } finally {
      // Nothing of the session reaches the endpoint after this, even when the
      // release threw.
      try {
        connection.end(by());
      } finally {
        options.told?.();
      }
    }
  };
  try {
    const ended = () => end(initiator);
    const engine = createEngine({
      scope: { version, binding, role, offer: offer as unknown as OfferInternals },
      channel:
        options.channel === undefined
          ? createJsonChannel(options.transport, version)
          : options.channel,
      ids,
      clock,
      scheduler,
      history,
      ended,
      limits,
      deadlines,
      observation: options.observation,
      handling: {
        session,
        connection: Object.freeze({ identity }),
        // Their contexts are those of this session.
        middleware: middleware as unknown as Handling["middleware"],
        limits: handlers,
        orphans,
      },
      // Called directly, before the listeners of the session: it cannot throw.
      // Set before the engine subscribes, so a frame read at once is held, not lost.
      sink: (event) => connection.forward(event),
    });
    states.set(session, { engine, identity });
  } catch (error) {
    // A session that fails to open is ended at once by this side (#253), after
    // the events held for it: its connection id and its history are released,
    // and the caller gets the error as it was thrown.
    connection.announce();
    try {
      end(() => "local");
    } catch {
      // The error of the open is the one the caller gets, whatever its end threw.
    }
    throw error;
  }
  connection.announce();
  return session;
}

/**
 * Internal, for a transport that closes its connection (#27): see
 * {@link Engine.drain}. Not part of the public API.
 */
export function drainSession(session: NegotiatedSession): Promise<void> {
  return engineOf(session).drain();
}

/**
 * Sends a CALL. Its payload is encoded and checked before this returns: a later
 * change of `request` does not change the message.
 *
 * @throws TypeError when the session was not negotiated, a schema of its offer is
 * malformed or an option is not of its type, and RangeError when a deadline is
 * not a number from 0, or null. Nothing is sent then.
 */
export function submit<
  const S extends NegotiatedSession,
  const A extends OutgoingAction<NoInfer<S>>,
>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingAction<NoInfer<S>>>,
  request: NoInfer<CallRequest<S["version"], A, VendorOf<S>, S["binding"]>>,
  options?: CallOptions,
): Operation<CallResponse<S["version"], A, VendorOf<S>, S["binding"]>> {
  const operation: unknown = engineOf(session).submit(action, request, options);

  // The caller's action selects its response type after OCPP message ID correlation.
  return operation as Operation<CallResponse<S["version"], A, VendorOf<S>, S["binding"]>>;
}

/**
 * Sends a CALL as {@link submit} does, whether its request is valid or not: for a
 * test peer or a simulator, never for a product, whose peer must refuse it. The
 * failure of the validation, if any, is the `failure` of the operation. The action
 * must still be one of the session, and the request one that the binding can carry:
 * a plain object or `null` on JSON. The response is checked as that of any CALL.
 *
 * @throws As {@link submit} does. Nothing is sent then.
 */
export function submitUnchecked<
  const S extends NegotiatedSession,
  const A extends OutgoingAction<NoInfer<S>>,
>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingAction<NoInfer<S>>>,
  request: unknown,
  options?: CallOptions,
): UncheckedOperation<CallResponse<S["version"], A, VendorOf<S>, S["binding"]>> {
  const operation: unknown = engineOf(session).submit(action, request, options, true);
  return operation as UncheckedOperation<CallResponse<S["version"], A, VendorOf<S>, S["binding"]>>;
}

/** The outcome of {@link submit}, which throws the same errors. */
export function call<const S extends NegotiatedSession, const A extends OutgoingAction<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, OutgoingAction<NoInfer<S>>>,
  request: NoInfer<CallRequest<S["version"], A, VendorOf<S>, S["binding"]>>,
  options?: CallOptions,
): Promise<CallResult<S, A>> {
  return submit<S, A>(session, action, request, options).outcome;
}

/**
 * Sends a SEND, which nothing answers: the receipt tells that the transport took
 * it, and nothing of the peer. It waits for the text being written and for the
 * SENDs and replies before it, never for a CALL. Its payload is encoded and
 * checked before this returns.
 *
 * Rejects as {@link submit} throws. Nothing is sent then.
 */
export async function send<const A extends StreamAction>(
  session: Session<"2.1", "json", "station">,
  action: A & OneAction<A, StreamAction>,
  request: NoInfer<SendPayload<"2.1", A>>,
  options?: SendOptions,
): Promise<Result<WriteReceipt, SendFailure>> {
  return engineOf(session).send(action, request, options);
}

/**
 * Answers with a CALLRESULTERROR a CALLRESULT that the application cannot process,
 * valid as it may be (P2-21 I08 Error Handling): `messageId` is that of a CALL of
 * this session, once its CALLRESULT gave the value (P4-21 §4.1.4, "MUST be
 * equal"). Once by CALL. The receipt tells that the transport took it, as that
 * of {@link send}, which writes it in its turn among the replies.
 *
 * An error that the codec refuses (a description beyond 255 characters, P4-21
 * §4.2.3) or larger than the queue takes is replaced by InternalError, without
 * description or details, as the reply of a handler is. Its receipt then says
 * `replaced`.
 *
 * Rejects as {@link send} does: on a session that no negotiation gave, and on a
 * port that throws.
 *
 * @param code From the RPC Framework Error Codes table (P4-21 §4.2.3, "MUST").
 * @param description Empty by default.
 * @param details Empty by default.
 */
export async function callResultError(
  session: Session<"2.1", "json", Role>,
  messageId: string,
  code: RpcErrorCode<"2.1">,
  description = "",
  details: Payload = {},
): Promise<Result<CallResultErrorReceipt, CallResultErrorFailure>> {
  return engineOf(session).callResultError(messageId, code, description, details);
}

/**
 * A handler, whose function tells this registration from any other.
 *
 * @throws TypeError when the handler is not a function.
 */
function entry(action: string, handler: unknown): HandlerEntry {
  expect(typeof handler === "function", "An action handler must be a function");
  const untyped = handler as Handler;
  return [action, (raw, context) => untyped(raw, context)];
}

/**
 * Registers the handler of an action the peer may call.
 *
 * @returns Removes this handler, and no other.
 * @throws TypeError when the session was not negotiated, the handler is not a
 * function or the peer may not send the action, and an Error when it has a
 * handler.
 */
export function onCall<const S extends NegotiatedSession, const A extends IncomingCall<NoInfer<S>>>(
  session: S & Narrowed<S>,
  action: A & OneAction<A, IncomingCall<NoInfer<S>>>,
  handler: NoInfer<CallHandler<S["version"], A, VendorOf<S>, HandlerContext<S, A>, S["binding"]>>,
): () => void {
  return engineOf(session).register("call", [entry(action, handler)]);
}

/**
 * Registers the handler of the CALLs that validation refuses, of every action the
 * peer may call. Without it, and by default, the session refuses them itself.
 *
 * `request` is what the peer sent, of any shape: `null`, or an object that breaks
 * the schema as `context.failure` says. The handler gives a response, which is
 * checked as any other, a call error, or `undefined` to leave the CALL to the
 * session, which refuses it as it does without this handler. A handler of
 * {@link onCall} never gets such a request.
 *
 * It gets no CALL that the codec refuses, a payload that is an array or a scalar
 * included, that the session refuses for its action or its id, or that the
 * compatibility rules of the offer make valid; and no SEND.
 *
 * @returns Removes this handler, and no other.
 * @throws TypeError when the session was not negotiated or the handler is not a
 * function, and an Error when the session has such a handler.
 */
export function onInvalidCall<const S extends NegotiatedSession>(
  session: S,
  handler: (request: unknown, context: InvalidCallContext<S>) => unknown,
): () => void {
  const engine = engineOf(session);
  expect(typeof handler === "function", "The handler of the invalid calls must be a function");
  // The context is that of this session, with a failure: see `receiveInvalid`.
  const untyped = handler as unknown as InvalidCallHandler;
  return engine.onInvalidCall((request, context) => untyped(request, context));
}

/** A session whose connection carries OCPP-J texts. */
type JsonSession = NegotiatedSession & { readonly binding: "json" };

/**
 * Writes `text` on the connection of a session as it is: a truncated JSON, an unknown
 * message type, any CALL. For a test peer or a simulator, never for a product, whose
 * peer may close the connection for it.
 *
 * It waits its turn with the messages of the session, ahead of the CALLs that wait,
 * within the same limits, counted apart. The session does not read it: it checks
 * nothing, and correlates no reply to it. {@link claimFrames} takes that reply, which
 * is a `late-response` otherwise. The id of a raw CALL is the application's to choose,
 * apart from those of the session.
 *
 * Rejects as {@link send} does, and with a TypeError when `text` is not a string or the
 * session is not a JSON one.
 */
export async function sendRaw(
  session: JsonSession,
  text: string,
  options?: SendOptions,
): Promise<Result<RawReceipt, RawFailure>> {
  const engine = engineOf(session);
  expect(typeof text === "string", "A raw frame must be a string");
  return engine.sendRaw(text, options);
}

/**
 * Has `claim` asked first of each frame that a session receives. When it returns `true`,
 * and nothing else, a promise included, the frame is its own: the session neither
 * answers nor handles it, matches it with no CALL, and tells it as `raw-frame` alone.
 * Every other frame, and one on which `claim` throws, goes on as without it.
 *
 * `claim` runs for every frame, on the stack of the session: keep it short. A claimed
 * reply to a CALL of the session leaves that CALL waiting until its deadline.
 *
 * @returns Removes this function, and no other.
 * @throws TypeError when the session was not negotiated, is not a JSON one or `claim` is
 * not a function, and an Error when the session has such a function.
 */
export function claimFrames(
  session: JsonSession,
  claim: (frame: ReceivedFrame) => boolean,
): () => void {
  const engine = engineOf(session);
  expect(typeof claim === "function", "What claims the frames must be a function");
  return engine.claimFrames((frame) => claim(frame));
}

/** Whether no method of `value` is inherited from a class. */
function isPlainObject(value: unknown): boolean {
  if (!isObject(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Registers a handler for each action of a map, or none of them. The map is read
 * once, before anything is registered.
 *
 * @returns Removes these handlers, and no other.
 * @throws TypeError when the session was not negotiated, the map is not a
 * plain object, a handler is not a function or the peer may not send an action,
 * and an Error when one has a handler.
 */
export function onCalls<const S extends NegotiatedSession, Given extends CallHandlers<S>>(
  session: S & Narrowed<S>,
  handlers: Given & NoOtherKey<Given, IncomingCall<NoInfer<S>>>,
): () => void {
  const engine = engineOf(session);
  expect(isPlainObject(handlers), "Expected a plain object of action handlers");
  return engine.register(
    "call",
    Object.entries(handlers).map(([action, handler]) => entry(action, handler)),
  );
}

/**
 * Registers the handler of a SEND action.
 *
 * @returns Removes this handler, and no other.
 * @throws TypeError when the session was not negotiated, the handler is not a
 * function or the peer may not send the action, and an Error when it has a
 * handler.
 */
export function onSend<const A extends StreamAction, Outcome extends void | Promise<void>>(
  session: Session<"2.1", "json", "csms">,
  action: A & OneAction<A, StreamAction>,
  handler: (
    request: NoInfer<SendPayload<"2.1", A>>,
    context: NoInfer<HandlerContext<Session<"2.1", "json", "csms">, A>>,
  ) => Outcome,
): () => void {
  return engineOf(session).register("send", [entry(action, handler)]);
}

/**
 * Listens to the events of type `type` of a session.
 *
 * @returns Removes this listener, and no other.
 * @throws TypeError when the session was not negotiated.
 */
export function onEvent<E extends SessionEvent["type"]>(
  session: NegotiatedSession,
  type: E,
  handler: (event: Extract<SessionEvent, { type: E }>) => void,
): () => void;
/**
 * Listens to the events of type `type` of an endpoint: the start and the end of
 * its sessions, and every event of its sessions with the connection it came
 * from. It may be called before any connection.
 *
 * @returns Removes this listener, and no other.
 */
export function onEvent<E extends EndpointEvent["type"]>(
  endpoint: Endpoint<Role, Offers | SoapOffers>,
  type: E,
  handler: (event: Extract<EndpointEvent, { type: E }>) => void,
): () => void;
export function onEvent(
  session: NegotiatedSession | Endpoint<Role, Offers | SoapOffers>,
  type: string,
  handler: (event: never) => void,
): () => void {
  const listener = (event: SessionEvent | EndpointEvent) => {
    if (event.type === type) return handler(event as never);
  };
  // Only an endpoint has these: a session is none.
  const events = endpointEventsOf(session);
  if (events !== undefined) return events.on(listener);
  // A session keeps its path, and anything else its error.
  return engineOf(session as NegotiatedSession).onEvent(listener);
}
