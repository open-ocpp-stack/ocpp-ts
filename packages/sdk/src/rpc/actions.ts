// The actions a session exchanges with its peer: their types, and the guard
// behind these types.
import type { actionCatalog } from "../model/generated/actions.js";
import type {
  ActionName,
  ActionRole,
  Binding,
  BindingFor,
  CallAction,
  ProtocolProfile,
  RequestOf,
  ResponseOf,
  Role,
  SendAction,
  SendPayloadOf,
  Version,
} from "../model/index.js";
import { authorizeAction } from "../validation/index.js";
import type {
  ActionDescriptor,
  AuthorizationErrorCode,
  ValidationExtensions,
  Validator,
} from "../validation/index.js";
import type { PropertyLookup } from "../validation/extensions.js";
import type { RpcErrorCode } from "../wire/index.js";
import type { NoReply, UncheckedReply } from "./unchecked-reply.js";
import type { OfferCompatibility } from "./compatibility.js";
import type { CapturedContent } from "./events.js";
import type { CallError } from "./call-error.js";

type SessionVersion = ProtocolProfile["version"];

export type Peer<R extends Role> = R extends "station" ? "csms" : "station";

export function peer(role: Role): Role {
  return role === "station" ? "csms" : "station";
}

type Catalog = typeof actionCatalog;
type RouteTo<R extends Role> = { readonly sender: R; readonly receiver: Peer<R> };
type RoutesOf<V extends Version, A, Kind extends "CALL" | "SEND"> = A extends keyof Catalog[V]
  ? Catalog[V][A] extends { readonly [K in Kind]: readonly (infer Route)[] }
    ? Route
    : never
  : never;

/**
 * Actions that `R` sends to its peer in version `V` on binding `B`. Those it
 * only sends to a Local Controller, such as PublishFirmware, are left out.
 */
export type SentAction<
  V extends Version,
  B extends Binding,
  R extends Role,
  Kind extends "CALL" | "SEND",
> = V extends Version
  ? B extends BindingFor<V>
    ? R extends Role
      ? {
          [A in ActionName<V, B>]: [RouteTo<R>] extends [RoutesOf<V, A, Kind>] ? A : never;
        }[ActionName<V, B>]
      : never
    : never
  : never;

export type HasUnion<T, Member = T> = T extends unknown
  ? [Member] extends [T]
    ? false
    : true
  : never;

/**
 * Refuses an action that is a union, whose payloads could be mixed. The whole
 * set `All` passes here, so that the error on any other action lists the set:
 * it is what `A` falls back to. Its payloads are `never`.
 */
export type OneAction<A, All> =
  true extends HasUnion<A> ? ([All] extends [A] ? unknown : never) : unknown;

type Single<A, T> = true extends HasUnion<A> ? never : T;

/**
 * A vendor action as a session types it: its payload types are invariant. Public,
 * with {@link VendorActions}, so that declarations can spell an inferred offer,
 * endpoint or session.
 */
export interface VendorAction<Name extends string, Req, Res> {
  readonly action: Name;
  readonly payloads: (payloads: { request: Req; response: Res }) => {
    request: Req;
    response: Res;
  };
}

// A name the type does not settle (a string, a template, a union) could be any
// of its values, and a catalog action of the version is never a vendor one.
type IsVendorName<V extends Version, Name extends string> = true extends
  | HasUnion<Name>
  | ({} extends Record<Name, 1> ? true : false)
  | (Name extends ActionName<V> ? true : false)
  ? false
  : true;

type NamedVendor<V extends Version, X extends ActionDescriptor, All extends ActionDescriptor = X> =
  X extends ActionDescriptor<infer Name, infer Req, infer Res>
    ? IsVendorName<V, Name> extends true
      ? // Two types for one name: only one of them can be registered.
        true extends HasUnion<Extract<All, ActionDescriptor<Name>>>
        ? never
        : VendorAction<Name, Req, Res>
      : never
    : never;

// `never` once `X` is known. The compiler reads a conditional type it cannot
// resolve as its constraint: `never` for a generic `NamedVendor`, which would let
// a session gain any generic registry, but `unknown` here, which no session
// accepts. The tuple prevents the distribution, whose constraint would be `never`
// again; the function keeps apart two generic registries of which one extends the
// other, which the comparison of conditional types would otherwise relate.
type Unsettled<X extends ActionDescriptor> = [X, (registered: X) => void] extends [
  ActionDescriptor,
  unknown,
]
  ? never
  : unknown;

/** The vendor actions that descriptors `X` add to a session of version `V`. */
export type VendorActions<V extends Version, X extends ActionDescriptor> =
  | NamedVendor<V, X>
  | Unsettled<X>;

/** The names of vendor actions `Vendor`. */
export type VendorName<Vendor> = Vendor extends VendorAction<infer Name, any, any> ? Name : never;

/**
 * Request of the CALL `A` of version `V` on binding `B`, or of `Vendor`; `never`
 * for a union of actions.
 */
export type CallRequest<V extends Version, A, Vendor = never, B extends Binding = "json"> = Single<
  A,
  B extends BindingFor<V>
    ? A extends CallAction<V, ActionRole, B>
      ? RequestOf<V, A, B>
      : Vendor extends VendorAction<A & string, infer Req, any>
        ? Req
        : never
    : never
>;

/**
 * Response of the CALL `A` of version `V` on binding `B`, or of `Vendor`;
 * `never` for a union of actions.
 */
export type CallResponse<V extends Version, A, Vendor = never, B extends Binding = "json"> = Single<
  A,
  B extends BindingFor<V>
    ? A extends CallAction<V, ActionRole, B>
      ? ResponseOf<V, A, B>
      : Vendor extends VendorAction<A & string, any, infer Res>
        ? Res
        : never
    : never
>;

/** What a handler of version `V` settles with. */
type Settled<V extends Version, Res> =
  | Res
  | CallError<RpcErrorCode<V & SessionVersion>>
  | UncheckedReply
  | NoReply;

/**
 * What a handler of version `V` answers: a response, a call error of its edition, or
 * a reply that is not checked, or none, which only functions of their own give.
 */
type Answer<V extends Version, Res> = Settled<V, Res> | Promise<Settled<V, Res>>;

/**
 * Handler of the CALL `A` of version `V` on binding `B`, or of `Vendor`, which also gets a
 * `Context`. A conditional type as a whole: its payloads are then known when the
 * compiler checks the function it is given.
 */
export type CallHandler<V extends Version, A, Vendor, Context, B extends Binding = "json"> = Single<
  A,
  B extends BindingFor<V>
    ? A extends CallAction<V, ActionRole, B>
      ? (request: RequestOf<V, A, B>, context: Context) => Answer<V, ResponseOf<V, A, B>>
      : Vendor extends VendorAction<A & string, infer Req, infer Res>
        ? (request: Req, context: Context) => Answer<V, Res>
        : never
    : never
>;

/** Payload of the SEND `A` of version `V`; `never` for a union of actions. */
export type SendPayload<V extends Version, A> = Single<
  A,
  A extends SendAction<V> ? SendPayloadOf<V, A> : never
>;

/** What an offer holds: validation and authorization share its registries. */
export interface OfferInternals<V extends SessionVersion = SessionVersion> {
  readonly version: V;
  readonly binding: Binding;
  readonly validator: Validator<V>;
  /** The property each structural diagnostic of `validator` names; never public. */
  readonly propertyOf: PropertyLookup;
  /** Deeply frozen. */
  readonly extensions: ValidationExtensions<V>;
  /** Absent in strict. */
  readonly compatibility?: OfferCompatibility;
  /** Absent when nothing is captured. */
  readonly capture?: (content: CapturedContent) => void;
}

/** What decides of the actions of a session. */
export interface ActionScope {
  readonly version: SessionVersion;
  readonly binding: Binding;
  readonly offer: { readonly extensions: ValidationExtensions<SessionVersion> };
}

/** What an engine works for. */
export interface EngineScope extends ActionScope {
  readonly role: Role;
  readonly offer: OfferInternals;
}

/**
 * The OCPP error code that refuses `action` from `sender` to its peer, or
 * `undefined` when the session may exchange it. Never throws, whatever a plain
 * JavaScript caller gives.
 */
export function refusalOf(
  { version, binding, offer }: ActionScope,
  frame: "call" | "send",
  action: unknown,
  sender: Role,
): AuthorizationErrorCode<SessionVersion> | undefined {
  // `authorizeAction` throws for what can only come from a programmer.
  if (
    typeof action !== "string" ||
    (binding !== "json" && version !== "1.2" && version !== "1.5" && version !== "1.6") ||
    (frame === "send" && version !== "2.1")
  ) {
    return "NotSupported";
  }
  const authorized = authorizeAction<SessionVersion>(
    { version, binding, action, frame, sender, receiver: peer(sender) },
    { extensions: offer.extensions },
  );
  return authorized.ok ? undefined : authorized.error.code;
}
