// Type checks on authorizeAction, exported from the ./validation entry point.
import type { Result } from "../src/model/index.js";
import { authorizeAction } from "../src/validation/index.js";
import type {
  AuthorizationErrorCode,
  AuthorizationFailure,
  AuthorizationInput,
  AuthorizationReason,
  DiagnosticCategory,
  ValidationErrorCode,
} from "../src/validation/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export const boot = authorizeAction({
  version: "1.6",
  action: "BootNotification",
  frame: "call",
  sender: "station",
  receiver: "csms",
});
export type Boot = Expect<Equal<typeof boot, Result<void, AuthorizationFailure<"1.6">>>>;
export const stream = authorizeAction({
  version: "2.1",
  action: "NotifyPeriodicEventStream",
  frame: "send",
  sender: "station",
  receiver: "csms",
});
export type Stream = Expect<Equal<typeof stream, Result<void, AuthorizationFailure<"2.1">>>>;
// Any string is an action: an unknown one is a failure, not a type error.
export const vendor = authorizeAction({
  version: "2.0.1",
  action: "VendorAction" as string,
  frame: "call",
  sender: "local-controller",
  receiver: "csms",
});
export const input: AuthorizationInput = {
  version: "2.1",
  action: "Reset",
  frame: "call",
  sender: "csms",
  receiver: "station",
};

export type Reasons = Expect<
  Equal<
    AuthorizationReason,
    "unknown-action" | "binding-not-supported" | "wrong-frame" | "direction-not-allowed"
  >
>;
export type Codes16 = Expect<
  Equal<AuthorizationErrorCode<"1.6">, "NotImplemented" | "NotSupported">
>;
export type Codes12 = Expect<
  Equal<AuthorizationErrorCode<"1.2">, "NotImplemented" | "NotSupported">
>;
export type Codes15 = Expect<
  Equal<AuthorizationErrorCode<"1.5">, "NotImplemented" | "NotSupported">
>;
// Authorization codes do not widen the validation codes or categories.
export type Validation16 = Expect<
  Equal<
    ValidationErrorCode<"1.6">,
    | "FormationViolation"
    | "OccurenceConstraintViolation"
    | "TypeConstraintViolation"
    | "PropertyConstraintViolation"
    | "GenericError"
    | "NotImplemented"
  >
>;
export type Categories = Expect<
  Equal<
    DiagnosticCategory,
    "structure" | "occurrence" | "type" | "value" | "limit" | "unknown-action"
  >
>;

export const boot12 = authorizeAction({
  version: "1.2",
  action: "BootNotification",
  frame: "call",
  sender: "station",
  receiver: "csms",
});
export type Boot12 = Expect<Equal<typeof boot12, Result<void, AuthorizationFailure<"1.2">>>>;
export const transfer15 = authorizeAction({
  version: "1.5",
  action: "DataTransfer",
  frame: "call",
  sender: "csms",
  receiver: "station",
});
export type Transfer15 = Expect<
  Equal<typeof transfer15, Result<void, AuthorizationFailure<"1.5">>>
>;
authorizeAction({
  version: "1.2",
  action: "Reset",
  // @ts-expect-error OCPP 1.2 has no SEND frame
  frame: "send",
  sender: "csms",
  receiver: "station",
});
authorizeAction({
  version: "1.5",
  action: "Reset",
  // @ts-expect-error OCPP 1.5 has no SEND frame
  frame: "send",
  sender: "csms",
  receiver: "station",
});
authorizeAction({
  version: "1.6",
  action: "Reset",
  // @ts-expect-error OCPP 1.6 has no SEND frame
  frame: "send",
  sender: "csms",
  receiver: "station",
});
authorizeAction({
  version: "2.0.1",
  action: "Reset",
  // @ts-expect-error OCPP 2.0.1 has no SEND frame
  frame: "send",
  sender: "csms",
  receiver: "station",
});
authorizeAction({
  version: "2.1",
  action: "Reset",
  // @ts-expect-error the frame is call or send
  frame: "result",
  sender: "csms",
  receiver: "station",
});
authorizeAction({
  version: "2.1",
  action: "Reset",
  frame: "call",
  // @ts-expect-error the sender is an ActionRole
  sender: "cs",
  receiver: "station",
});
authorizeAction({
  version: "2.1",
  action: "Reset",
  frame: "call",
  sender: "csms",
  // @ts-expect-error the receiver is an ActionRole
  receiver: "evse",
});
authorizeAction({
  // @ts-expect-error OCPP 2.2 is not a supported version
  version: "2.2",
  action: "Reset",
  frame: "call",
  sender: "csms",
  receiver: "station",
});
// @ts-expect-error the reason is one of four
export const badReason: AuthorizationReason = "not-allowed";
// @ts-expect-error NotSupported is no schema validation code
export const notSupported: ValidationErrorCode<"2.0.1"> = "NotSupported";
// @ts-expect-error SecurityError is no authorization code
export const security: AuthorizationErrorCode<"2.1"> = "SecurityError";
declare const failure: AuthorizationFailure<"2.0.1">;
// @ts-expect-error the failure is read-only
failure.reason = "wrong-frame";

// The binding defaults to JSON, and only the versions before 2.0 have a SOAP one.
export const soap16 = authorizeAction({
  version: "1.6",
  binding: "soap",
  action: "BootNotification",
  frame: "call",
  sender: "station",
  receiver: "csms",
});
export type Soap16 = Expect<Equal<typeof soap16, Result<void, AuthorizationFailure<"1.6">>>>;
export const json21: AuthorizationInput<"2.1"> = {
  version: "2.1",
  binding: "json",
  action: "Reset",
  frame: "call",
  sender: "csms",
  receiver: "station",
};
export const soap201: AuthorizationInput<"2.0.1"> = {
  version: "2.0.1",
  // @ts-expect-error OCPP 2.0.1 has no SOAP binding
  binding: "soap",
  action: "Reset",
  frame: "call",
  sender: "csms",
  receiver: "station",
};
authorizeAction({
  version: "2.1",
  // @ts-expect-error OCPP 2.1 has no SOAP binding
  binding: "soap",
  action: "Reset",
  frame: "call",
  sender: "csms",
  receiver: "station",
});
authorizeAction({
  version: "1.6",
  // @ts-expect-error the binding is json or soap
  binding: "xml",
  action: "Reset",
  frame: "call",
  sender: "csms",
  receiver: "station",
});
