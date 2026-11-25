import type { CallAction, ResponseOf, Version } from "../src/model/index.js";
import { isRejection, rejectCall } from "../src/rpc/rejection.js";
import type { Rejection } from "../src/rpc/rejection.js";
import type { Payload, RpcErrorCode } from "../src/wire/index.js";

// What a handler of each edition may answer.
const legacy: Rejection<RpcErrorCode<"1.6">> = rejectCall("FormationViolation");
const modern: Rejection<RpcErrorCode<"2.1">> = rejectCall("FormatViolation", "no", { field: "a" });
const shared = rejectCall("SecurityError");
const sharedLegacy: Rejection<RpcErrorCode<"1.6">> = shared;
const sharedModern: Rejection<RpcErrorCode<"2.0.1">> = shared;
const literal: "SecurityError" = shared.code;
const kind: "rejection" = shared.kind;
const description: string = shared.description;
const details: Payload = shared.details;
// A code is inferred as narrowly as it is given.
declare const code: "NotSupported" | "SecurityError";
const either: Rejection<"NotSupported" | "SecurityError"> = rejectCall(code);
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const narrow: Equal<typeof shared, Rejection<"SecurityError">> = true;
const inferred = rejectCall(code);
const narrowEither: Equal<typeof inferred, Rejection<"NotSupported" | "SecurityError">> = true;
// Of any code of an edition, in a variable and from a function.
declare const modernCode: RpcErrorCode<"2.1">;
const anyModern: Rejection<RpcErrorCode<"2.1">> = rejectCall(modernCode);
const helper = (): Rejection<RpcErrorCode<"1.6">> => rejectCall("FormationViolation");
const helped: Rejection<RpcErrorCode<"1.6">> = helper();
// In a generic function, as a value, and with its code given.
const generic = <Code extends RpcErrorCode<"1.6">>(one: Code): Rejection<Code> => rejectCall(one);
const passed: Rejection<"GenericError"> = generic("GenericError");
const widened = <Code extends RpcErrorCode<"1.6">>(one: Code): Rejection<RpcErrorCode<"1.6">> =>
  rejectCall(one);
const value: (one: "GenericError") => Rejection<"GenericError"> = rejectCall;
const apply = <In, Out>(build: (one: In) => Out, one: In): Out => build(one);
const applied: Rejection<RpcErrorCode<Version>> = apply(rejectCall, "GenericError" as const);
const given: Rejection<"GenericError"> = rejectCall<"GenericError">("GenericError");
// @ts-expect-error a code of 2.x for a generic function of 1.6
generic("FormatViolation");
// @ts-expect-error the code of the variable is not always of 1.6
const modernVariable: Rejection<RpcErrorCode<"1.6">> = rejectCall(modernCode);
// @ts-expect-error a code of 2.x, where a code of 1.6 or an empty object is expected
const branch: () => Rejection<RpcErrorCode<"1.6">> | ResponseOf<"1.6", "StatusNotification"> = () => literal ? rejectCall("FormatViolation") : {}; // prettier-ignore

// @ts-expect-error a code of 2.x in an answer of 1.6
const modernInLegacy: Rejection<RpcErrorCode<"1.6">> = rejectCall("FormatViolation");
// @ts-expect-error a code of 1.6 in an answer of 2.1
const legacyInModern: Rejection<RpcErrorCode<"2.1">> = rejectCall("FormationViolation");
// @ts-expect-error OCPP 1.6 spells it OccurenceConstraintViolation
const misspelt: Rejection<RpcErrorCode<"1.6">> = rejectCall("OccurrenceConstraintViolation");
// @ts-expect-error no edition has this code
rejectCall("NotSuported");
// @ts-expect-error a code is required
rejectCall();
// @ts-expect-error a description is a text
rejectCall("GenericError", 1);
// @ts-expect-error details are an object
rejectCall("GenericError", "", "details");

// @ts-expect-error an object of the same shape is not a rejection
const forged: Rejection<"GenericError"> = {
  kind: "rejection",
  code: "GenericError",
  description: "",
  details: {},
};
// @ts-expect-error nor is a copy
const copy: Rejection<"GenericError"> = { ...rejectCall("GenericError") };
// @ts-expect-error a rejection is read-only
shared.code = "SecurityError";
// @ts-expect-error a value of the guard still has any code
const guarded: Rejection<"GenericError"> | undefined = isRejection(details) ? details : undefined;

// A rejection is the response of no action, of any edition: not of those whose
// response is empty, nor of those whose properties are all optional.
type Any = Rejection<RpcErrorCode<Version>>;
type Accepting<V extends Version> = V extends Version
  ? {
      [A in CallAction<V, "station" | "csms">]: Any extends ResponseOf<V, A> ? [V, A] : never;
    }[CallAction<V, "station" | "csms">]
  : never;
const none: [Accepting<Version>] extends [never] ? true : false = true;
const payload: Payload = {};
// @ts-expect-error the empty response of 1.6 is no rejection
const empty: ResponseOf<"1.6", "StatusNotification"> = rejectCall("GenericError");
// @ts-expect-error nor is one of 2.x, whose only property is optional
const weak: ResponseOf<"2.1", "StatusNotification"> = rejectCall("GenericError");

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
