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
  SendOptions,
  SendPayloadOf,
  Session,
} from "../src/index.js";
import type * as rpc from "../src/rpc/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

interface Profiles {
  readonly station12J: Session<"1.2", "json", "station">;
  readonly station15J: Session<"1.5", "json", "station">;
  readonly station16J: Session<"1.6", "json", "station">;
  readonly station12S: Session<"1.2", "soap", "station">;
  readonly station15S: Session<"1.5", "soap", "station">;
  readonly station16S: Session<"1.6", "soap", "station">;
  readonly station201J: Session<"2.0.1", "json", "station">;
  readonly station21J: Session<"2.1", "json", "station">;
  readonly csms12J: Session<"1.2", "json", "csms">;
  readonly csms15J: Session<"1.5", "json", "csms">;
  readonly csms16J: Session<"1.6", "json", "csms">;
  readonly csms12S: Session<"1.2", "soap", "csms">;
  readonly csms15S: Session<"1.5", "soap", "csms">;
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
      readonly station12J: Fourth<typeof call<Profiles["station12J"], "Heartbeat">>;
      readonly station15J: Fourth<typeof call<Profiles["station15J"], "DataTransfer">>;
      readonly station16J: Fourth<typeof call<Profiles["station16J"], "DataTransfer">>;
      readonly station12S: Fourth<typeof call<Profiles["station12S"], "Heartbeat">>;
      readonly station15S: Fourth<typeof call<Profiles["station15S"], "DataTransfer">>;
      readonly station16S: Fourth<typeof call<Profiles["station16S"], "DataTransfer">>;
      readonly station201J: Fourth<typeof call<Profiles["station201J"], "DataTransfer">>;
      readonly station21J: Fourth<typeof call<Profiles["station21J"], "DataTransfer">>;
      readonly csms12J: Fourth<typeof call<Profiles["csms12J"], "Reset">>;
      readonly csms15J: Fourth<typeof call<Profiles["csms15J"], "DataTransfer">>;
      readonly csms16J: Fourth<typeof call<Profiles["csms16J"], "DataTransfer">>;
      readonly csms12S: Fourth<typeof call<Profiles["csms12S"], "Reset">>;
      readonly csms15S: Fourth<typeof call<Profiles["csms15S"], "DataTransfer">>;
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
      readonly station12J: Fourth<typeof submit<Profiles["station12J"], "Heartbeat">>;
      readonly station15J: Fourth<typeof submit<Profiles["station15J"], "DataTransfer">>;
      readonly station16J: Fourth<typeof submit<Profiles["station16J"], "DataTransfer">>;
      readonly station12S: Fourth<typeof submit<Profiles["station12S"], "Heartbeat">>;
      readonly station15S: Fourth<typeof submit<Profiles["station15S"], "DataTransfer">>;
      readonly station16S: Fourth<typeof submit<Profiles["station16S"], "DataTransfer">>;
      readonly station201J: Fourth<typeof submit<Profiles["station201J"], "DataTransfer">>;
      readonly station21J: Fourth<typeof submit<Profiles["station21J"], "DataTransfer">>;
      readonly csms12J: Fourth<typeof submit<Profiles["csms12J"], "Reset">>;
      readonly csms15J: Fourth<typeof submit<Profiles["csms15J"], "DataTransfer">>;
      readonly csms16J: Fourth<typeof submit<Profiles["csms16J"], "DataTransfer">>;
      readonly csms12S: Fourth<typeof submit<Profiles["csms12S"], "Reset">>;
      readonly csms15S: Fourth<typeof submit<Profiles["csms15S"], "DataTransfer">>;
      readonly csms16S: Fourth<typeof submit<Profiles["csms16S"], "DataTransfer">>;
      readonly csms201J: Fourth<typeof submit<Profiles["csms201J"], "DataTransfer">>;
      readonly csms21J: Fourth<typeof submit<Profiles["csms21J"], "DataTransfer">>;
    },
    Same<CallOptions | undefined>
  >
>;
/** None of the sessions is missing. */
export type AllProfiles = Expect<Equal<Profiles[keyof Profiles], NegotiatedSession>>;
/** Those of a SEND are its own. */
export type Sent = Expect<
  Equal<
    Fourth<typeof send<"NotifyPeriodicEventStream">>,
    | {
        readonly signal?: AbortSignal | undefined;
        readonly deadlines?: { readonly writeMs?: number | null | undefined } | undefined;
      }
    | undefined
  >
>;
export type SentNamed = Expect<
  Equal<Fourth<typeof send<"NotifyPeriodicEventStream">>, SendOptions | undefined>
>;
/** The root and `/rpc` export the same types. */
export type SameTypes = Expect<
  Equal<
    [rpc.CallOptions, rpc.Deadlines, rpc.QueueLimits, rpc.OperationState, rpc.SendOptions],
    [CallOptions, Deadlines, QueueLimits, OperationState, SendOptions]
  >
>;

declare const station16J: Profiles["station16J"];
declare const station16S: Profiles["station16S"];
declare const station21J: Profiles["station21J"];
declare const station201J: Profiles["station201J"];
declare const csms201J: Profiles["csms201J"];
declare const csms21J: Profiles["csms21J"];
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
}

function sendOptions(given: SendOptions) {
  void send(station21J, "NotifyPeriodicEventStream", stream);
  void send(station21J, "NotifyPeriodicEventStream", stream, undefined);
  void send(station21J, "NotifyPeriodicEventStream", stream, given);
  void send(station21J, "NotifyPeriodicEventStream", stream, { signal, deadlines: undefined });
  void send(station21J, "NotifyPeriodicEventStream", stream, { deadlines: { writeMs: null } });
  // @ts-expect-error A SEND waits for no CALL: it has no queue deadline.
  void send(station21J, "NotifyPeriodicEventStream", stream, { deadlines: { queueMs: 1 } });
  // @ts-expect-error Nothing answers a SEND.
  void send(station21J, "NotifyPeriodicEventStream", stream, { deadlines: { responseMs: 1 } });
  // @ts-expect-error The write deadline of a SEND is its only one.
  void send(station21J, "NotifyPeriodicEventStream", stream, { deadlines: { totalMs: 1 } });
  // @ts-expect-error A deadline is a number of milliseconds.
  void send(station21J, "NotifyPeriodicEventStream", stream, { deadlines: { writeMs: "1" } });
  // @ts-expect-error There is no such option.
  void send(station21J, "NotifyPeriodicEventStream", stream, { writeMs: 1 });
  // @ts-expect-error The signal of a controller, not the controller.
  void send(station21J, "NotifyPeriodicEventStream", stream, { signal: new AbortController() });
  // @ts-expect-error The options are not null.
  void send(station21J, "NotifyPeriodicEventStream", stream, null);
  // @ts-expect-error The options are read only.
  given.signal = signal;
  // @ts-expect-error The options do not let a 1.6 station send a SEND.
  void send(station16J, "NotifyPeriodicEventStream", stream, given);
  // @ts-expect-error Nor a 1.6 station over SOAP.
  void send(station16S, "NotifyPeriodicEventStream", stream, given);
  // @ts-expect-error Nor a 2.0.1 station.
  void send(station201J, "NotifyPeriodicEventStream", stream, given);
  // @ts-expect-error Nor a CSMS.
  void send(csms21J, "NotifyPeriodicEventStream", stream, given);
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
    case "invalid-payload":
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
        case "transport":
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

void [options, sendOptions, endpoints, operations, stateOf, someStates, failureOf];
