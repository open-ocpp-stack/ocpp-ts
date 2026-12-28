// What a handler gets and answers. Compiled by `check`, not run.
import { call, createCsms, onCall, onSend, callError } from "../src/index.js";
import type {
  Binding,
  CallAction,
  ConnectionContext,
  HandlerContext,
  HandlerLimits,
  InboundOutcome,
  Middleware,
  NegotiatedSession,
  ProtocolProfile,
  CallError,
  RequestOf,
  ResponseOf,
  Role,
  RpcErrorCode,
  Session,
} from "../src/index.js";
import type { NoReply, UncheckedReply } from "../src/rpc/testing.js";
import type { CallHandler, Peer, SentAction } from "../src/rpc/actions.js";
import type { HandlerContext as RpcHandlerContext } from "../src/rpc/index.js";
import type { ActionDescriptor } from "../src/validation/index.js";
import { offer16 } from "./session-peer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
/** Compiles when `A` and `B` are the same type. */
function same<A, B>(equal: Equal<A, B>) {
  void equal;
}

declare const station16: Session<"1.6", "json", "station">;
declare const csms16: Session<"1.6", "json", "csms">;
declare const station201: Session<"2.0.1", "json", "station">;
declare const csms201: Session<"2.0.1", "json", "csms">;
declare const station21: Session<"2.1", "json", "station">;
declare const csms21: Session<"2.1", "json", "csms">;

export type Contexts = [
  Expect<
    Equal<
      keyof HandlerContext,
      | "session"
      | "messageId"
      | "action"
      | "connection"
      | "signal"
      | "receivedAt"
      | "failure"
      | "afterReply"
    >
  >,
  Expect<Equal<HandlerContext["session"], NegotiatedSession>>,
  Expect<Equal<HandlerContext["action"], string>>,
  Expect<Equal<HandlerContext, RpcHandlerContext>>,
  Expect<Equal<ConnectionContext, { readonly identity: string }>>,
];

onCall(csms16, "BootNotification", async (_, context) => {
  const action: "BootNotification" = context.action;
  const identity: string = context.connection.identity;
  const texts: readonly string[] = [action, identity, context.messageId, context.receivedAt];
  const signal: AbortSignal = context.signal;
  void [texts, signal];
  await call(context.session, "Reset", { type: "Soft" });
  // @ts-expect-error The session of the context is that of the handler, and its role too.
  await call(context.session, "Heartbeat", {});
  // @ts-expect-error A context is read-only.
  context.action = "BootNotification";
  return { status: "Accepted", currentTime: "", interval: 0 };
});
onSend(csms21, "NotifyPeriodicEventStream", async ({ id }, { action, session }) => {
  const name: "NotifyPeriodicEventStream" = action;
  await call(session, "Reset", { type: "Immediate" });
  void [id, name];
});

onCall(csms16, "Heartbeat", () => callError("SecurityError", "Not booted", { since: 1 }));
onCall(csms16, "Heartbeat", async () => callError("FormationViolation"));
onCall(csms21, "Heartbeat", (_, { action }) =>
  action === "Heartbeat" ? callError("FormatViolation") : { currentTime: "" },
);
// @ts-expect-error A code of 2.x only.
onCall(csms16, "Heartbeat", () => callError("FormatViolation"));
// @ts-expect-error A code of 1.6 only, where every property of the response is optional.
onCall(csms21, "StatusNotification", async () => callError("FormationViolation"));
// @ts-expect-error A SEND has no answer.
onSend(csms21, "NotifyPeriodicEventStream", () => callError("GenericError"));

const guard: Middleware = async ({ action }, next) =>
  action === "BootNotification" ? next() : callError("SecurityError");
const limits: HandlerLimits = { maxInFlight: 1, deadlineMs: null };
createCsms({ offers: [offer16], middleware: [guard], handlers: limits });
createCsms({ offers: [offer16], middleware: [], handlers: { deadlineMs: Infinity } });
// @ts-expect-error A bound has no null.
createCsms({ offers: [offer16], handlers: { maxInFlight: null } });
// @ts-expect-error A middleware gives an outcome.
createCsms({ offers: [offer16], middleware: [async () => {}] });
// @ts-expect-error `next` takes nothing: a middleware does not change the request.
const changing: Middleware = (_, next) => next({});
const outcome: InboundOutcome = { kind: "response", payload: {} };
const refused: InboundOutcome = callError("GenericError") satisfies CallError;
const none: InboundOutcome = { kind: "none" };
// @ts-expect-error An object of the same shape is no call error.
const forged: InboundOutcome = { kind: "call-error", code: "GenericError", description: "", details: {} }; // prettier-ignore
void [changing, outcome, refused, none, forged];

// Every action that each side of each edition receives.
type Edition = "1.6" | "2.0.1" | "2.1";
type Received<V extends Edition, R extends Role> = Extract<
  SentAction<V, "json", Peer<R>, "CALL">,
  CallAction<V, Role, "json">
>;
/** The actions of `V` for which `Check` is not `true`, by side. */
type Failing<Checks> = {
  [R in keyof Checks]: {
    [A in keyof Checks[R]]: Checks[R][A] extends true ? never : A;
  }[keyof Checks[R]];
}[keyof Checks];
type Ctx<V extends Edition, R extends Role, A extends string> = HandlerContext<
  Session<V, "json", R>,
  A
>;
type Answers<V extends Edition, A> = ReturnType<
  Extract<CallHandler<V, A, never, object>, (...given: never) => unknown>
>;
type Signatures<V extends Edition> = {
  [R in Role]: {
    [A in Received<V, R>]: Equal<
      CallHandler<V, A, never, Ctx<V, R, A>>,
      (
        request: RequestOf<V, A>,
        context: Ctx<V, R, A>,
      ) =>
        | ResponseOf<V, A>
        | CallError<RpcErrorCode<V>>
        | UncheckedReply
        | NoReply
        | Promise<ResponseOf<V, A> | CallError<RpcErrorCode<V>> | UncheckedReply | NoReply>
    >;
  };
};
type Foreign<V extends Edition> = Exclude<
  RpcErrorCode<ProtocolProfile["version"]>,
  RpcErrorCode<V>
>;
/** What is the answer of no CALL, each tried alone and as a promise. */
interface Wrong<V extends Edition> {
  readonly foreign: CallError<Foreign<V>>;
  readonly anyCode: CallError;
  readonly literal: {
    kind: "call-error";
    code: "GenericError";
    description: string;
    details: object;
  };
  readonly response: { kind: "response"; payload: object };
  readonly none: { kind: "none" };
  readonly outcome: InboundOutcome;
  readonly nothing: void;
  readonly undefined: undefined;
  readonly null: null;
  readonly text: string;
  readonly list: never[];
  readonly handler: () => object;
  readonly nested: Promise<Promise<CallError<"GenericError">>>;
}
type Refusals<V extends Edition> = {
  [R in Role]: {
    [A in Received<V, R>]: {
      [W in keyof Wrong<V>]: [Wrong<V>[W]] extends [Answers<V, A>]
        ? W
        : [Promise<Wrong<V>[W]>] extends [Answers<V, A>]
          ? W
          : never;
    }[keyof Wrong<V>] extends never
      ? true
      : false;
  };
};
type Rejects<V extends Edition> = {
  [R in Role]: {
    [A in Received<V, R>]: {
      [C in RpcErrorCode<V>]: Promise<CallError<C>> | CallError<C> extends Answers<V, A>
        ? never
        : C;
    }[RpcErrorCode<V>] extends never
      ? true
      : false;
  };
};
export type EveryAction = [
  Expect<Equal<{ [V in Edition]: Failing<Signatures<V>> }, { [V in Edition]: never }>>,
  Expect<Equal<{ [V in Edition]: Failing<Refusals<V>> }, { [V in Edition]: never }>>,
  Expect<Equal<{ [V in Edition]: Failing<Rejects<V>> }, { [V in Edition]: never }>>,
  // The sets are not empty.
  Expect<Equal<[Received<Edition, "csms">] extends [never] ? "empty" : "some", "some">>,
  Expect<Equal<Failing<Record<Role, Record<Received<"1.6", "csms">, false>>>, Received<"1.6", "csms">>>, // prettier-ignore
  Expect<Equal<Extract<RpcErrorCode<"1.6">, `Occur${string}`>, "OccurenceConstraintViolation">>,
  Expect<Equal<Extract<RpcErrorCode<"2.0.1" | "2.1">, `Occur${string}`>, "OccurrenceConstraintViolation">>, // prettier-ignore
];

// The context of each side and edition, whose session sends what its role sends.
onCall(station16, "Reset", async (_, { session, action }) => {
  same<typeof action, "Reset">(true);
  await call(session, "Heartbeat", {});
  // @ts-expect-error A CSMS sends it.
  await call(session, "Reset", { type: "Soft" });
  return { status: "Accepted" };
});
onCall(csms201, "Heartbeat", async (_, { session }) => {
  await call(session, "Reset", { type: "Immediate" });
  // @ts-expect-error A request of 2.1.
  await call(session, "Reset", { type: "ImmediateAndResume" });
  // @ts-expect-error A station sends it.
  await call(session, "Heartbeat", {});
  return { currentTime: "" };
});
onCall(station201, "Reset", (_, { session }) => {
  void call(session, "Heartbeat", {});
  // @ts-expect-error A CSMS sends it.
  void call(session, "Reset", { type: "Immediate" });
  return { status: "Accepted" };
});
onCall(csms21, "Heartbeat", async (_, { session }) => {
  await call(session, "Reset", { type: "ImmediateAndResume" });
  // @ts-expect-error A station sends it.
  await call(session, "Heartbeat", {});
  return { currentTime: "" };
});
onCall(station21, "Reset", (_, { session }) => {
  void call(session, "Heartbeat", {});
  // @ts-expect-error A CSMS sends it.
  void call(session, "Reset", { type: "Immediate" });
  return { status: "Accepted" };
});
type Writable<T> = {
  [K in keyof T]-?: Equal<Pick<T, K>, Readonly<Pick<T, K>>> extends true ? never : K;
}[keyof T];
export type ReadOnly = [
  Expect<Equal<Writable<HandlerContext>, never>>,
  Expect<Equal<Writable<Ctx<"2.1", "csms", "Heartbeat">>, never>>,
  Expect<Equal<Writable<ConnectionContext>, never>>,
  Expect<Equal<Writable<{ a: string }>, "a">>,
  Expect<Equal<HandlerContext["signal"], AbortSignal>>,
  Expect<Equal<HandlerContext["receivedAt" | "messageId"], string>>,
  // A helper takes the context of any handler.
  Expect<Ctx<"1.6", "csms", "Heartbeat"> extends HandlerContext ? true : false>,
  Expect<Ctx<"1.6", "csms", "Heartbeat"> extends Ctx<"1.6", "station", "Heartbeat"> ? false : true>,
  Expect<Ctx<"2.0.1", "csms", "Heartbeat"> extends Ctx<"2.1", "csms", "Heartbeat"> ? false : true>,
];

// Codes: those of the edition, with its spelling.
onCall(csms16, "Heartbeat", () => callError("OccurenceConstraintViolation"));
onCall(station201, "Reset", () => callError("OccurrenceConstraintViolation"));
onCall(station21, "Reset", async () => callError("RpcFrameworkError"));
// @ts-expect-error The spelling of 2.x.
onCall(csms16, "Heartbeat", () => callError("OccurrenceConstraintViolation"));
// @ts-expect-error The spelling of 1.6.
onCall(station21, "Reset", async () => callError("OccurenceConstraintViolation"));
// @ts-expect-error A code of 2.x only.
onCall(station16, "Reset", async () => callError("RpcFrameworkError"));
// @ts-expect-error A code of 1.6 only.
onCall(csms201, "Heartbeat", () => callError("FormationViolation"));
declare const someCode: "GenericError" | "FormatViolation";
// @ts-expect-error One of the two codes is of 2.x only.
onCall(csms16, "Heartbeat", () => callError(someCode));
// @ts-expect-error A text is any code.
onCall(csms16, "Heartbeat", () => callError("GenericError" as string));
// In a branch, beside a response that is empty or whose properties are all
// optional, of which a call error is a subtype.
onCall(csms16, "StatusNotification", (_, { signal }) =>
  signal.aborted ? callError("FormationViolation") : {},
);
onCall(csms21, "StatusNotification", async (_, { signal }) => {
  if (signal.aborted) return callError("FormatViolation", "Too late", { since: 1 });
  return {};
});
// @ts-expect-error A code of 2.x only.
onCall(csms16, "StatusNotification", (_, { signal }) => (signal.aborted ? callError("FormatViolation") : {})); // prettier-ignore
// @ts-expect-error Nor in a promise.
onCall(csms16, "StatusNotification", async (_, { signal }) => (signal.aborted ? callError("FormatViolation") : {})); // prettier-ignore
onCall(csms16, "StatusNotification", (_, { signal }) => {
  // @ts-expect-error Nor in a statement.
  if (signal.aborted) return callError("FormatViolation");
  return {};
});
onCall(csms16, "StatusNotification", async (_, { signal }) => {
  // @ts-expect-error Nor in one of an asynchronous handler.
  if (signal.aborted) return callError("FormatViolation");
  return {};
});
// @ts-expect-error A code of 1.6 only.
onCall(csms21, "StatusNotification", (_, { signal }) => (signal.aborted ? callError("FormationViolation") : {})); // prettier-ignore
// @ts-expect-error Nor in a promise.
onCall(csms21, "StatusNotification", async (_, { signal }) => (signal.aborted ? callError("FormationViolation") : {})); // prettier-ignore
onCall(csms21, "StatusNotification", (_, { signal }) => {
  // @ts-expect-error Nor in a statement.
  if (signal.aborted) return callError("FormationViolation");
  return {};
});
onCall(csms21, "StatusNotification", async (_, { signal }) => {
  // @ts-expect-error Nor in one of an asynchronous handler.
  if (signal.aborted) return callError("FormationViolation");
  return {};
});
onCall(csms16, "StatusNotification", (_, { signal }) => {
  // @ts-expect-error One of the two codes is of 2.x only.
  if (signal.aborted) return callError(someCode);
  return {};
});
declare const codes16: RpcErrorCode<"1.6">;
onCall(csms16, "StatusNotification", (_, { signal }) => (signal.aborted ? callError(codes16) : {}));
const refusal = (): CallError<RpcErrorCode<"1.6">> => callError("GenericError");
onCall(csms16, "StatusNotification", (_, { signal }) => (signal.aborted ? refusal() : {}));
// @ts-expect-error A helper whose codes are of 1.6.
onCall(csms21, "StatusNotification", () => refusal());

// Responses.
onCall(csms16, "Heartbeat", () => ({ currentTime: "" }));
onCall(csms16, "Heartbeat", async () => ({ currentTime: "" }));
onCall(csms16, "Heartbeat", (request: object) => Promise.resolve({ currentTime: String(request) }));
onCall(csms16, "StatusNotification", () => ({}));
onCall(csms21, "StatusNotification", async () => ({ customData: { vendorId: "a" } }));
// Limits of the compiler: it takes more properties than declared from a function,
// and an empty type where none is required. The session checks every response.
onCall(csms16, "Heartbeat", () => ({ currentTime: "", more: 1 }));
onCall(csms21, "StatusNotification", () => ({ customData: { vendorId: "a" }, kind: "none" }));
onCall(csms21, "StatusNotification", () => ({}) as object);
// A copy of a call error passes for one, or for an empty response. Beside an empty
// response so do, in a branch, a call error of another edition that callError did
// not give on the spot, a number and a date. The session checks each as what it
// is, a payload or a call error, and the peer gets InternalError.
const kept = callError("FormationViolation");
onCall(csms16, "StatusNotification", (_, { signal }) => (signal.aborted ? { ...kept } : {}));
onCall(csms21, "StatusNotification", (_, { signal }) => (signal.aborted ? { ...kept } : {}));
onCall(csms16, "StatusNotification", () => structuredClone(kept));
onCall(csms16, "StatusNotification", () => Object.assign({}, kept));
onCall(csms21, "StatusNotification", (_, { signal }) => (signal.aborted ? kept : {}));
onCall(csms16, "StatusNotification", (_, { signal }) => (signal.aborted ? 1 : {}));
onCall(csms21, "StatusNotification", (_, { signal }) => (signal.aborted ? new Date() : {}));
// @ts-expect-error The response of another action.
onCall(csms16, "Heartbeat", () => ({ idTagInfo: { status: "Accepted" } }));
// @ts-expect-error The response of another edition.
onCall(csms16, "Authorize", async () => ({ idTokenInfo: { status: "Accepted" } }));
// @ts-expect-error The status of another edition.
onCall(station16, "Reset", () => ({ status: "Scheduled" }));
// @ts-expect-error A property is missing.
onCall(csms21, "BootNotification", () => ({ status: "Accepted", currentTime: "" }));
// @ts-expect-error An optional property is wrong.
onCall(csms21, "BootNotification", () => ({ status: "Accepted", currentTime: "", interval: 0, customData: 1 })); // prettier-ignore
// @ts-expect-error One of two answers is wrong.
onCall(csms16, "Heartbeat", (_, { signal }) => (signal.aborted ? { currentTime: "" } : {}));
// @ts-expect-error A branch forgets to return.
onCall(csms16, "Heartbeat", (_, { signal }) => {
  if (!signal.aborted) return { currentTime: "" };
});
// @ts-expect-error It forgets to return, where the response is empty.
onCall(csms16, "StatusNotification", async () => {});
// @ts-expect-error Or where each property is optional.
onCall(csms21, "StatusNotification", () => {});
// @ts-expect-error The empty response of 1.6 has no property.
onCall(csms16, "StatusNotification", () => ({ status: "Accepted" }));
// @ts-expect-error A call error that callError did not give.
onCall(csms16, "StatusNotification", () => ({ kind: "call-error", code: "GenericError", description: "", details: {} })); // prettier-ignore
// @ts-expect-error Nor does it pass where each property is optional.
onCall(csms21, "StatusNotification", async () => ({ kind: "call-error", code: "GenericError", description: "", details: {} })); // prettier-ignore
// @ts-expect-error A copy of a call error.
onCall(csms21, "StatusNotification", () => ({ ...callError("GenericError") }));
// @ts-expect-error A code is no answer by itself.
onCall(csms16, "Heartbeat", () => "SecurityError");
// @ts-expect-error The request is read as that of the action.
onCall(csms16, "Heartbeat", ({ idTag }) => ({ currentTime: idTag }));
// @ts-expect-error A handler has two parameters.
onCall(csms16, "Heartbeat", (_, __, next) => next());

// Vendor actions.
declare const vendor: Session<
  "1.6",
  "json",
  "csms",
  | ActionDescriptor<"VendorPing", { at: string }, { status: "Alive" }>
  | ActionDescriptor<"VendorRaw">
>;
onCall(vendor, "VendorPing", ({ at }, { action, session }) => {
  same<typeof action, "VendorPing">(true);
  void call(session, "VendorPing", { at });
  return at === "" ? callError("FormationViolation") : { status: "Alive" };
});
// @ts-expect-error A code of 2.x only.
onCall(vendor, "VendorPing", () => callError("FormatViolation"));
// @ts-expect-error An outcome is no response.
onCall(vendor, "VendorPing", () => outcome);
// @ts-expect-error It forgets to return.
onCall(vendor, "VendorPing", () => {});
// A response that is not declared is `unknown`: it takes anything, which only the
// schema of the action checks.
onCall(vendor, "VendorRaw", () => callError("FormatViolation"));
onCall(vendor, "VendorRaw", () => outcome);
onCall(vendor, "VendorRaw", () => {});

// The handler of a SEND.
onSend(csms21, "NotifyPeriodicEventStream", (request, context) => {
  same<typeof context, Ctx<"2.1", "csms", "NotifyPeriodicEventStream">>(true);
  same<typeof request.id, number>(true);
});
onSend(csms21, "NotifyPeriodicEventStream", () => undefined);
// @ts-expect-error A SEND has no response.
onSend(csms21, "NotifyPeriodicEventStream", () => ({}));
// @ts-expect-error Not even later.
onSend(csms21, "NotifyPeriodicEventStream", async () => ({ status: "Accepted" }));
// @ts-expect-error Nor a call error in a promise.
onSend(csms21, "NotifyPeriodicEventStream", async () => callError("GenericError"));
// @ts-expect-error Nor an outcome.
onSend(csms21, "NotifyPeriodicEventStream", () => none);

// Middleware.
const reading: Middleware = async (context, next) => {
  const { session } = context;
  const given = await next();
  if (given.kind === "call-error") same<typeof given.code, CallError["code"]>(true);
  // @ts-expect-error A response has no code.
  else void given.code;
  // @ts-expect-error An outcome is read-only.
  if (given.kind === "response") given.payload = {};
  // @ts-expect-error The version has not been narrowed.
  void call(session, "Reset", { type: "Soft" });
  if (session.version === "2.1" && session.role === "csms") {
    void call(session, "Reset", { type: "ImmediateAndResume" });
    // @ts-expect-error A station sends it.
    void call(session, "Heartbeat", {});
  }
  same<typeof session.binding, Binding>(true);
  // @ts-expect-error A context is read-only.
  context.receivedAt = "";
  // @ts-expect-error So is its connection.
  context.connection.identity = "";
  // @ts-expect-error It does not have the request.
  void context.request;
  return given;
};
// @ts-expect-error It forgets to return.
const forgetful: Middleware = async (_, next) => {
  await next();
};
// @ts-expect-error A branch forgets to return.
const halfway: Middleware = async ({ action }, next) => {
  if (action === "Heartbeat") return next();
};
// @ts-expect-error Its outcome is a promise.
const synchronous: Middleware = () => callError("SecurityError");
// @ts-expect-error A call error that callError did not give.
const literal: Middleware = async () => ({ kind: "call-error", code: "SecurityError", description: "", details: {} }); // prettier-ignore
// @ts-expect-error A response is not an outcome.
const bare: Middleware = async () => ({ currentTime: "" });
// @ts-expect-error A response has a payload.
const hollow: Middleware = async () => ({ kind: "response" });
// @ts-expect-error The payload is an object.
const listed: Middleware = async () => ({ kind: "response", payload: [] });
// @ts-expect-error The function is not what it gives.
const uncalled: Middleware = async (_, next) => next;
// @ts-expect-error Middleware has two parameters.
const third: Middleware = async (_, next, _more: object) => next();
// @ts-expect-error Not the middleware of one edition.
const narrow: Middleware = async (_: Ctx<"1.6", "csms", "Heartbeat">, next) => next();
void [reading, forgetful, halfway, synchronous, literal, bare, hollow, listed, uncalled];
void [third, narrow];

// Options of endpoints.
const chain: readonly Middleware[] = [guard, reading];
createCsms({ offers: [offer16], middleware: chain, handlers: {} });
createCsms({ offers: [offer16], handlers: { maxInFlight: undefined, deadlineMs: undefined } });
createCsms({ offers: [offer16], handlers: { maxOverdue: 8 } });
createCsms({ offers: [offer16], handlers: { maxOverdue: undefined } });
// @ts-expect-error A bound of overdue handlers is a number.
createCsms({ offers: [offer16], handlers: { maxOverdue: null } });
createCsms({ offers: [offer16], handlers: { maxOrphanedPerIdentity: 8, maxOrphaned: 64 } });
createCsms({ offers: [offer16], handlers: { maxOrphaned: undefined } });
// @ts-expect-error A bound of orphaned handlers is a number.
createCsms({ offers: [offer16], handlers: { maxOrphanedPerIdentity: "8" } });
// @ts-expect-error A bound of orphaned handlers is a number.
createCsms({ offers: [offer16], handlers: { maxOrphaned: null } });
// @ts-expect-error The bound has another name.
createCsms({ offers: [offer16], handlers: { maxOrphanedPerStation: 8 } });
// @ts-expect-error Middleware is a list.
createCsms({ offers: [offer16], middleware: guard });
// @ts-expect-error A list of functions.
createCsms({ offers: [offer16], middleware: [null] });
// @ts-expect-error Middleware is not a map.
createCsms({ offers: [offer16], middleware: { Heartbeat: guard } });
// @ts-expect-error Limits are an object.
createCsms({ offers: [offer16], handlers: 16 });
// @ts-expect-error Handlers are registered on a session.
createCsms({ offers: [offer16], handlers: { Heartbeat: () => ({ currentTime: "" }) } });
// @ts-expect-error The limit has another name.
createCsms({ offers: [offer16], handlers: { deadline: 1 } });
// @ts-expect-error A deadline is a number.
createCsms({ offers: [offer16], handlers: { deadlineMs: "30s" } });
// @ts-expect-error A bound is a number.
createCsms({ offers: [offer16], handlers: { maxInFlight: "16" } });
// @ts-expect-error Limits are read-only.
limits.maxInFlight = 2;
export type Limits = Expect<
  Equal<
    HandlerLimits,
    {
      readonly maxInFlight?: number | undefined;
      readonly maxOverdue?: number | undefined;
      readonly maxOrphanedPerIdentity?: number | undefined;
      readonly maxOrphaned?: number | undefined;
      readonly deadlineMs?: number | null | undefined;
    }
  >
>;
