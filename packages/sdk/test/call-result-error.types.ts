import { callResultError, submit } from "../src/index.js";
import type {
  NegotiatedSession,
  CallResultErrorFailure,
  CallResultErrorReceipt,
  Result,
  Session,
  WriteReceipt,
} from "../src/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

declare const station21: Session<"2.1", "json", "station">;
declare const csms21: Session<"2.1", "json", "csms">;
declare const station201: Session<"2.0.1", "json", "station">;
declare const csms16: Session<"1.6", "json", "csms">;
declare const soap16: Session<"1.6", "soap", "station">;
declare const negotiated: NegotiatedSession;

export type Outcome = Expect<
  Equal<
    ReturnType<typeof callResultError>,
    Promise<Result<CallResultErrorReceipt, CallResultErrorFailure>>
  >
>;

// Its own failures, and those of a write.
export type Kinds = Expect<
  Equal<
    CallResultErrorFailure["kind"],
    | "unsupported-version"
    | "not-correlated"
    | "queue-full"
    | "canceled"
    | "deadline"
    | "closed"
    | "transport"
    | "outcome-unknown"
  >
>;

export async function refuseResults() {
  const operation = submit(station21, "Heartbeat", {});
  const outcome = await operation.outcome;
  if (outcome.ok) await callResultError(station21, operation.messageId, "FormatViolation");
  await callResultError(csms21, "1", "InternalError", "Tariff not parsed", { at: "/tariff" });
  if (negotiated.version === "2.1") await callResultError(negotiated, "1", "GenericError");

  // @ts-expect-error OCPP 2.0.1 has no CALLRESULTERROR.
  await callResultError(station201, "1", "FormatViolation");
  // @ts-expect-error OCPP 1.6 has no CALLRESULTERROR.
  await callResultError(csms16, "1", "FormationViolation");
  // @ts-expect-error SOAP has no CALLRESULTERROR.
  await callResultError(soap16, "1", "FormationViolation");
  // @ts-expect-error A session of any edition may have none.
  await callResultError(negotiated, "1", "FormatViolation");
  // @ts-expect-error OccurenceConstraintViolation is the spelling of 1.6.
  await callResultError(station21, "1", "OccurenceConstraintViolation");
  // @ts-expect-error The code comes from the RPC Framework Error Codes table.
  await callResultError(station21, "1", "Unparsable");
  // @ts-expect-error The details are an object.
  await callResultError(station21, "1", "FormatViolation", "", []);
  // @ts-expect-error The id is a string.
  await callResultError(station21, 1, "FormatViolation");
}

// The entry point /rpc names the function after the CALLRESULTERROR it writes.
export type PublicCallResultError = Expect<
  Equal<typeof import("../src/rpc/index.js").callResultError, typeof callResultError>
>;
export type PublicFailure = Expect<
  Equal<import("../src/rpc/index.js").CallResultErrorFailure, CallResultErrorFailure>
>;
// @ts-expect-error rejectResult is now callResultError
export type OldRejectResult = typeof import("../src/rpc/index.js").rejectResult;
// @ts-expect-error RejectResultFailure is now CallResultErrorFailure
export type OldRejectResultFailure = import("../src/rpc/index.js").RejectResultFailure;

// The receipt is that of a write, and tells whether InternalError replaced the error.
export type Replaced = Expect<Equal<CallResultErrorReceipt["replaced"], boolean>>;
export type Fields = Expect<Equal<keyof CallResultErrorReceipt, keyof WriteReceipt | "replaced">>;
export type ReceiptFields = Expect<
  Equal<WriteReceipt, { readonly messageId: string; readonly taken: true }>
>;
// @ts-expect-error written is now taken: the transport took the text, and says no more
export type OldWritten = WriteReceipt["written"];
// @ts-expect-error As that of send.
export type OldRefusalWritten = CallResultErrorReceipt["written"];
export type ExtendsWriteReceipt = Expect<
  CallResultErrorReceipt extends WriteReceipt ? true : false
>;
export type PublicReceipt = Expect<
  Equal<import("../src/rpc/index.js").CallResultErrorReceipt, CallResultErrorReceipt>
>;
export async function readReceipt() {
  const result = await callResultError(station21, "1", "FormatViolation");
  if (result.ok) {
    const replaced: boolean = result.value.replaced;
    const receipt: WriteReceipt = result.value;
    // @ts-expect-error The receipt is read-only.
    result.value.replaced = false;
    void [replaced, receipt];
  }
  // @ts-expect-error A write receipt alone does not tell whether it was replaced.
  const bare: CallResultErrorReceipt = { messageId: "1", taken: true };
  void bare;
}
