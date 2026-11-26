import type { CallAction, ResponseOf, Version } from "../src/model/index.js";
import { isCallError, callError } from "../src/rpc/call-error.js";
import type { CallError } from "../src/rpc/call-error.js";
import type { Payload, RpcErrorCode } from "../src/wire/index.js";

// What a handler of each edition may answer.
const legacy: CallError<RpcErrorCode<"1.6">> = callError("FormationViolation");
const modern: CallError<RpcErrorCode<"2.1">> = callError("FormatViolation", "no", { field: "a" });
const shared = callError("SecurityError");
const sharedLegacy: CallError<RpcErrorCode<"1.6">> = shared;
const sharedModern: CallError<RpcErrorCode<"2.0.1">> = shared;
const literal: "SecurityError" = shared.code;
const kind: "call-error" = shared.kind;
const description: string = shared.description;
const details: Payload = shared.details;
// A code is inferred as narrowly as it is given.
declare const code: "NotSupported" | "SecurityError";
const either: CallError<"NotSupported" | "SecurityError"> = callError(code);
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const narrow: Equal<typeof shared, CallError<"SecurityError">> = true;
const inferred = callError(code);
const narrowEither: Equal<typeof inferred, CallError<"NotSupported" | "SecurityError">> = true;
// Of any code of an edition, in a variable and from a function.
declare const modernCode: RpcErrorCode<"2.1">;
const anyModern: CallError<RpcErrorCode<"2.1">> = callError(modernCode);
const helper = (): CallError<RpcErrorCode<"1.6">> => callError("FormationViolation");
const helped: CallError<RpcErrorCode<"1.6">> = helper();
// In a generic function, as a value, and with its code given.
const generic = <Code extends RpcErrorCode<"1.6">>(one: Code): CallError<Code> => callError(one);
const passed: CallError<"GenericError"> = generic("GenericError");
const widened = <Code extends RpcErrorCode<"1.6">>(one: Code): CallError<RpcErrorCode<"1.6">> =>
  callError(one);
const value: (one: "GenericError") => CallError<"GenericError"> = callError;
const apply = <In, Out>(build: (one: In) => Out, one: In): Out => build(one);
const applied: CallError<RpcErrorCode<Version>> = apply(callError, "GenericError" as const);
const given: CallError<"GenericError"> = callError<"GenericError">("GenericError");
// @ts-expect-error a code of 2.x for a generic function of 1.6
generic("FormatViolation");
// @ts-expect-error the code of the variable is not always of 1.6
const modernVariable: CallError<RpcErrorCode<"1.6">> = callError(modernCode);
// @ts-expect-error a code of 2.x, where a code of 1.6 or an empty object is expected
const branch: () => CallError<RpcErrorCode<"1.6">> | ResponseOf<"1.6", "StatusNotification"> = () => literal ? callError("FormatViolation") : {}; // prettier-ignore

// @ts-expect-error a code of 2.x in an answer of 1.6
const modernInLegacy: CallError<RpcErrorCode<"1.6">> = callError("FormatViolation");
// @ts-expect-error a code of 1.6 in an answer of 2.1
const legacyInModern: CallError<RpcErrorCode<"2.1">> = callError("FormationViolation");
// @ts-expect-error OCPP 1.6 spells it OccurenceConstraintViolation
const misspelt: CallError<RpcErrorCode<"1.6">> = callError("OccurrenceConstraintViolation");
// @ts-expect-error no edition has this code
callError("NotSuported");
// @ts-expect-error a code is required
callError();
// @ts-expect-error a description is a text
callError("GenericError", 1);
// @ts-expect-error details are an object
callError("GenericError", "", "details");

// @ts-expect-error an object of the same shape is not a call error
const forged: CallError<"GenericError"> = {
  kind: "call-error",
  code: "GenericError",
  description: "",
  details: {},
};
// @ts-expect-error nor is a copy
const copy: CallError<"GenericError"> = { ...callError("GenericError") };
// @ts-expect-error a call error is read-only
shared.code = "SecurityError";
// @ts-expect-error a value of the guard still has any code
const guarded: CallError<"GenericError"> | undefined = isCallError(details) ? details : undefined;

// A call error is the response of no action, of any edition: not of those whose
// response is empty, nor of those whose properties are all optional.
type Any = CallError<RpcErrorCode<Version>>;
type Accepting<V extends Version> = V extends Version
  ? {
      [A in CallAction<V, "station" | "csms">]: Any extends ResponseOf<V, A> ? [V, A] : never;
    }[CallAction<V, "station" | "csms">]
  : never;
const none: [Accepting<Version>] extends [never] ? true : false = true;
const payload: Payload = {};
// @ts-expect-error the empty response of 1.6 is no call error
const empty: ResponseOf<"1.6", "StatusNotification"> = callError("GenericError");
// @ts-expect-error nor is one of 2.x, whose only property is optional
const weak: ResponseOf<"2.1", "StatusNotification"> = callError("GenericError");

void [
  legacy,
  modern,
  sharedLegacy,
  sharedModern,
  literal,
  kind,
  description,
  either,
  none,
  payload,
];
void [
  narrow,
  narrowEither,
  anyModern,
  helped,
  passed,
  widened,
  value,
  applied,
  given,
  modernVariable,
  branch,
  modernInLegacy,
  legacyInModern,
  misspelt,
  forged,
  copy,
  guarded,
  empty,
  weak,
];

// The entry point /rpc names the value after the CALLERROR it answers with.
export type PublicCallError = typeof import("../src/rpc/index.js").callError;
export type PublicCallErrorType = import("../src/rpc/index.js").CallError<"GenericError">;
const publicNamed: Equal<PublicCallErrorType, CallError<"GenericError">> = true;
const publicKind: PublicCallErrorType["kind"] = "call-error";
void [publicNamed, publicKind];
// In OCPP a Rejected status is a CALLRESULT, not the CALLERROR these give.
// @ts-expect-error rejectCall is now callError
export type OldRejectCall = typeof import("../src/rpc/index.js").rejectCall;
// @ts-expect-error Rejection is now CallError
export type OldRejection = import("../src/rpc/index.js").Rejection;
// @ts-expect-error the kind rejection is now call-error
export const oldKind: CallError["kind"] = "rejection";
