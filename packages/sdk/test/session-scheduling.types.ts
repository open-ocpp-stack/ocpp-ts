// The options of CALLs and of endpoints, and what becomes of an operation.
import { call, createCsms, createStation, send, submit } from "../src/index.js";
import type {
  CallFailure,
  CallOptions,
  Deadlines,
  NegotiatedSession,
  Offer,
  Operation,
  OperationState,
  QueueLimits,
  SendPayloadOf,
  Session,
} from "../src/index.js";
import type * as rpc from "../src/rpc/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

interface Profiles {
  readonly station16J: Session<"1.6", "json", "station">;
  readonly station16S: Session<"1.6", "soap", "station">;
  readonly station201J: Session<"2.0.1", "json", "station">;
  readonly station21J: Session<"2.1", "json", "station">;
  readonly csms16J: Session<"1.6", "json", "csms">;
  readonly csms16S: Session<"1.6", "soap", "csms">;
  readonly csms201J: Session<"2.0.1", "json", "csms">;
  readonly csms21J: Session<"2.1", "json", "csms">;
}
type Same<T> = { readonly [N in keyof Profiles]: T };
type Fourth<F extends (...values: never[]) => unknown> = Parameters<F>[3];

/** The options are the same on every version, binding and role. */
export type Called = Expect<
  Equal<
    {
      readonly station16J: Fourth<typeof call<Profiles["station16J"], "DataTransfer">>;
      readonly station16S: Fourth<typeof call<Profiles["station16S"], "DataTransfer">>;
      readonly station201J: Fourth<typeof call<Profiles["station201J"], "DataTransfer">>;
      readonly station21J: Fourth<typeof call<Profiles["station21J"], "DataTransfer">>;
      readonly csms16J: Fourth<typeof call<Profiles["csms16J"], "DataTransfer">>;
      readonly csms16S: Fourth<typeof call<Profiles["csms16S"], "DataTransfer">>;
      readonly csms201J: Fourth<typeof call<Profiles["csms201J"], "DataTransfer">>;
      readonly csms21J: Fourth<typeof call<Profiles["csms21J"], "DataTransfer">>;
    },
    Same<CallOptions | undefined>
  >
>;
export type Submitted = Expect<
  Equal<
    {
      readonly station16J: Fourth<typeof submit<Profiles["station16J"], "DataTransfer">>;
      readonly station16S: Fourth<typeof submit<Profiles["station16S"], "DataTransfer">>;
      readonly station201J: Fourth<typeof submit<Profiles["station201J"], "DataTransfer">>;
      readonly station21J: Fourth<typeof submit<Profiles["station21J"], "DataTransfer">>;
      readonly csms16J: Fourth<typeof submit<Profiles["csms16J"], "DataTransfer">>;
      readonly csms16S: Fourth<typeof submit<Profiles["csms16S"], "DataTransfer">>;
      readonly csms201J: Fourth<typeof submit<Profiles["csms201J"], "DataTransfer">>;
      readonly csms21J: Fourth<typeof submit<Profiles["csms21J"], "DataTransfer">>;
    },
    Same<CallOptions | undefined>
  >
>;
/** None of the sessions is missing. */
export type AllProfiles = Expect<Equal<Profiles[keyof Profiles], NegotiatedSession>>;
export type SendHasNone = Expect<Equal<Parameters<typeof send>["length"], 3>>;
/** The root and `/rpc` export the same types. */
export type SameTypes = Expect<
  Equal<
    [rpc.CallOptions, rpc.Deadlines, rpc.QueueLimits, rpc.OperationState],
    [CallOptions, Deadlines, QueueLimits, OperationState]
  >
>;

declare const station16J: Profiles["station16J"];
declare const station21J: Profiles["station21J"];
declare const csms201J: Profiles["csms201J"];
declare const session: NegotiatedSession;
declare const signal: AbortSignal;
declare const deadlines: Deadlines;
declare const stream: SendPayloadOf<"2.1", "NotifyPeriodicEventStream">;
declare const operation: Operation<string>;
declare const offer: Offer<"1.6">;
const offers = [offer] as const;

function options() {
  void call(station16J, "Heartbeat", {}, {});
  void call(station16J, "Heartbeat", {}, undefined);
  void call(station21J, "Heartbeat", {}, { signal, deadlines });
  submit(csms201J, "Reset", { type: "Immediate" }, { signal: undefined, deadlines: undefined });
  submit(csms201J, "Reset", { type: "Immediate" }, { deadlines: { queueMs: 1, responseMs: null } });
  submit(station16J, "Heartbeat", {}, { deadlines: { writeMs: undefined, totalMs: Infinity } });
  // @ts-expect-error There is no such option.
  void call(station16J, "Heartbeat", {}, { timeoutMs: 1 });
  // @ts-expect-error There is no such option of an operation either.
  submit(station16J, "Heartbeat", {}, { retries: 1 });
  // @ts-expect-error There is no such deadline.
  void call(station16J, "Heartbeat", {}, { deadlines: { response: 1 } });
  // @ts-expect-error A deadline is a number of milliseconds.
  void call(station16J, "Heartbeat", {}, { deadlines: { responseMs: "1" } });
  // @ts-expect-error Deadlines are not null as a whole.
  submit(station16J, "Heartbeat", {}, { deadlines: null });
  // @ts-expect-error The signal of a controller, not the controller.
  submit(station16J, "Heartbeat", {}, { signal: new AbortController() });
  // @ts-expect-error A signal is not null.
  void call(station16J, "Heartbeat", {}, { signal: null });
  // @ts-expect-error The options are not null.
  void call(station16J, "Heartbeat", {}, null);
  // @ts-expect-error The payload comes before the options.
  void call(station16J, "Heartbeat", { signal });
  // @ts-expect-error The options do not narrow the session.
  void call(session, "Heartbeat", {}, { signal });
  if (session.version === "1.6" && session.role === "station" && session.binding === "json") {
    void call(session, "Heartbeat", {}, { signal });
  }
  // @ts-expect-error The options do not let a session send what it does not.
  submit(station16J, "Reset", { type: "Soft" }, { signal });
  // @ts-expect-error A SEND takes no options.
  void send(station21J, "NotifyPeriodicEventStream", stream, { signal });
}

function endpoints(limits: QueueLimits, some: Partial<QueueLimits>) {
  createStation({ offers, limits, deadlines });
  createCsms({ offers, limits: some, deadlines: {} });
  createCsms({ offers, limits: { maxMessages: 1 }, deadlines: { totalMs: null } });
  // @ts-expect-error There is no such limit.
  createStation({ offers, limits: { maxCalls: 1 } });
  // @ts-expect-error A limit is a number: nothing waits without a bound.
  createStation({ offers, limits: { maxBytes: null } });
  // @ts-expect-error There is no such deadline.
  createCsms({ offers, deadlines: { connectMs: 1 } });
  // @ts-expect-error A deadline is a number of milliseconds.
  createCsms({ offers, deadlines: { queueMs: 1n } });
  // @ts-expect-error The bounds of an endpoint are read only.
  limits.maxMessages = 1;
  // @ts-expect-error The deadlines are read only.
  deadlines.totalMs = 1;
}

function operations() {
  const state: OperationState = operation.state;
  operation.cancel();
  operation.cancel(new Error("why"));
  // @ts-expect-error The state is read only.
  operation.state = "canceled";
  // @ts-expect-error An operation does not say how it was canceled.
  const canceled: boolean = operation.cancel();
  // @ts-expect-error There is no such state.
  const pending: OperationState = "pending";
  return [state, canceled, pending];
}

function stateOf(state: OperationState): string {
  switch (state) {
    case "queued":
    case "writing":
    case "awaiting-response":
      return "live";
    case "completed":
    case "failed":
    case "canceled":
      return "ended";
    case "outcome-unknown":
      return "unknown";
  }
}

/** Not exhaustive: one state is missing. */
// @ts-expect-error A state has no return.
function someStates(state: OperationState): string {
  switch (state) {
    case "queued":
    case "writing":
    case "awaiting-response":
    case "completed":
    case "failed":
    case "canceled":
      return "known";
  }
}

function failureOf(failure: CallFailure): unknown {
  switch (failure.kind) {
    case "unsupported-action":
    case "queue-full":
      return failure.kind;
    case "invalid-request":
      return failure.failure;
    case "canceled":
    case "closed":
    case "transport":
      return failure.cause;
    case "deadline": {
      const deadline: "queue" | "write" | "total" = failure.deadline;
      return deadline;
    }
    case "outcome-unknown":
      switch (failure.reason) {
        case "canceled":
        case "closed":
          return failure.cause;
        case "write-deadline":
        case "response-deadline":
        case "total-deadline":
          // @ts-expect-error A deadline has no cause.
          return failure.cause;
        default:
          return failure satisfies never;
      }
    case "invalid-response":
      return failure.message;
    case "remote":
      return failure.code;
    default:
      return failure satisfies never;
  }
}

void [options, endpoints, operations, stateOf, someStates, failureOf];
