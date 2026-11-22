// Type checks on the ./validation entry point.
import type { RequestOf, ResponseOf, SendPayloadOf, Version } from "../src/model/index.js";
import { ValidationError, createValidator } from "../src/validation/index.js";
import type {
  DiagnosticCategory,
  PayloadKind,
  ValidationDiagnostic,
  ValidationErrorCode,
  ValidationFailure,
  Validator,
  ValidatorOptions,
  VersionSchemas,
} from "../src/validation/index.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type ValueOf<R> = R extends { readonly ok: true; readonly value: infer T } ? T : never;
type ErrorOf<R> = R extends { readonly ok: false; readonly error: infer E } ? E : never;

const validator16: Validator<"1.6"> = createValidator({ version: "1.6", schemas: v16 });
const validator201 = createValidator({ version: "2.0.1", schemas: v201 });
const validator21 = createValidator({
  version: "2.1",
  schemas: v21,
  limits: { maxDepth: 32, maxIssues: 10 },
});
export const options: ValidatorOptions<"2.1"> = { version: "2.1", schemas: v21 };
export const set: VersionSchemas<"2.1"> = v21;

export type Kind16 = Expect<Equal<PayloadKind<"1.6">, "request" | "response">>;
export type Kind201 = Expect<Equal<PayloadKind<"2.0.1">, "request" | "response">>;
export type Kind21 = Expect<Equal<PayloadKind<"2.1">, "request" | "response" | "send">>;
export type Version21 = Expect<Equal<typeof validator21.version, "2.1">>;

const authorize16 = validator16.safeParse("Authorize", "request", {});
export type Authorize16 = Expect<Equal<ValueOf<typeof authorize16>, RequestOf<"1.6", "Authorize">>>;
export type Failure16 = Expect<Equal<ErrorOf<typeof authorize16>, ValidationFailure<"1.6">>>;
const boot201 = validator201.safeParse("BootNotification", "response", {});
export type Boot201 = Expect<
  Equal<ValueOf<typeof boot201>, ResponseOf<"2.0.1", "BootNotification">>
>;
export const reset21: RequestOf<"2.1", "Reset"> = validator21.parse("Reset", "request", {});
export const stream21: SendPayloadOf<"2.1", "NotifyPeriodicEventStream"> = validator21.parse(
  "NotifyPeriodicEventStream",
  "send",
  {},
);
// An action outside the catalog (a future extension) falls back to unknown.
const custom = validator201.safeParse("VendorAction" as string, "request", {});
export type Custom = Expect<Equal<ValueOf<typeof custom>, unknown>>;
export const validated: { readonly ok: boolean } = validator201.validate(
  "Authorize",
  "request",
  {},
);

// @ts-expect-error OCPP 2.0.1 has no SEND frame
validator201.validate("Authorize", "send", {});
// @ts-expect-error OCPP 1.6 has no SEND frame
validator16.safeParse("Authorize", "send", {});
// @ts-expect-error NotifyPeriodicEventStream is a SEND, not a CALL
validator21.safeParse("NotifyPeriodicEventStream", "request", {});
// @ts-expect-error Authorize is a CALL, not a SEND
validator21.parse("Authorize", "send", {});
// @ts-expect-error the kind is request, response or send
validator21.validate("Authorize", "result", {});
// @ts-expect-error a 1.6 schema set does not validate OCPP 2.1
createValidator({ version: "2.1", schemas: v16 });
// @ts-expect-error a 2.1 schema set does not validate OCPP 2.0.1
createValidator({ version: "2.0.1", schemas: v21 });
// @ts-expect-error the 2.1 Reset request is not the 1.6 one
export const reset16: RequestOf<"1.6", "Reset"> = validator21.parse("Reset", "request", {});

// Failure codes follow each version's spelling.
export const formation16: ValidationErrorCode<"1.6"> = "FormationViolation";
export const occurence16: ValidationErrorCode<"1.6"> = "OccurenceConstraintViolation";
export const protocol201: ValidationErrorCode<"2.0.1"> = "ProtocolError";
export const occurrence21: ValidationErrorCode<"2.1"> = "OccurrenceConstraintViolation";
// @ts-expect-error FormationViolation is the 1.6 spelling only
export const formation201: ValidationErrorCode<"2.0.1"> = "FormationViolation";
// @ts-expect-error FormationViolation is the 1.6 spelling only
export const formation21: ValidationErrorCode<"2.1"> = "FormationViolation";
// @ts-expect-error OCPP 1.6 spells it OccurenceConstraintViolation
export const occurrence16: ValidationErrorCode<"1.6"> = "OccurrenceConstraintViolation";
// @ts-expect-error not a validation code
export const security16: ValidationErrorCode<"1.6"> = "SecurityError";

export const category: DiagnosticCategory = "unknown-action";
// @ts-expect-error not a category
export const badCategory: DiagnosticCategory = "syntax";
export const diagnostic: ValidationDiagnostic<"2.1"> = {
  instancePath: "",
  keyword: "action",
  category: "unknown-action",
  code: "NotImplemented",
};
export const failure: ValidationFailure<"2.0.1"> = new ValidationError<"2.0.1">({
  version: "2.0.1",
  action: "Authorize",
  kind: "request",
  code: "ProtocolError",
  diagnostics: [],
}).failure;
// A failure of one version is a failure of some version.
export const anyFailure: ValidationFailure<Version> = {} as ValidationFailure<"1.6">;
// @ts-expect-error a 1.6 failure is not a 2.0.1 failure
export const wrongFailure: ValidationFailure<"2.0.1"> = {} as ValidationFailure<"1.6">;
// @ts-expect-error the failure is read-only
failure.code = "GenericError";
