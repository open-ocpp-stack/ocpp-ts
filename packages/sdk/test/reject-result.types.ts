import { rejectResult, submit } from "../src/index.js";
import type {
  NegotiatedSession,
  RejectResultFailure,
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
  Equal<ReturnType<typeof rejectResult>, Promise<Result<WriteReceipt, RejectResultFailure>>>
>;

// Its own failures, and those of a write.
export type Kinds = Expect<
  Equal<
    RejectResultFailure["kind"],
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
  if (outcome.ok) await rejectResult(station21, operation.messageId, "FormatViolation");
  await rejectResult(csms21, "1", "InternalError", "Tariff not parsed", { at: "/tariff" });
  if (negotiated.version === "2.1") await rejectResult(negotiated, "1", "GenericError");

  // @ts-expect-error OCPP 2.0.1 has no CALLRESULTERROR.
  await rejectResult(station201, "1", "FormatViolation");
  // @ts-expect-error OCPP 1.6 has no CALLRESULTERROR.
  await rejectResult(csms16, "1", "FormationViolation");
  // @ts-expect-error SOAP has no CALLRESULTERROR.
  await rejectResult(soap16, "1", "FormationViolation");
  // @ts-expect-error A session of any edition may have none.
  await rejectResult(negotiated, "1", "FormatViolation");
  // @ts-expect-error OccurenceConstraintViolation is the spelling of 1.6.
  await rejectResult(station21, "1", "OccurenceConstraintViolation");
  // @ts-expect-error The code comes from the RPC Framework Error Codes table.
  await rejectResult(station21, "1", "Unparsable");
  // @ts-expect-error The details are an object.
  await rejectResult(station21, "1", "FormatViolation", "", []);
  // @ts-expect-error The id is a string.
  await rejectResult(station21, 1, "FormatViolation");
}
