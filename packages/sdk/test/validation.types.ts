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
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type ValueOf<R> = R extends { readonly ok: true; readonly value: infer T } ? T : never;
type ErrorOf<R> = R extends { readonly ok: false; readonly error: infer E } ? E : never;

const validator12: Validator<"1.2"> = createValidator({ version: "1.2", schemas: v12 });
const validator15: Validator<"1.5"> = createValidator({ version: "1.5", schemas: v15 });
const validator16: Validator<"1.6"> = createValidator({ version: "1.6", schemas: v16 });
const validator201 = createValidator({ version: "2.0.1", schemas: v201 });
const validator21 = createValidator({
  version: "2.1",
  schemas: v21,
  limits: { maxDepth: 32, maxIssues: 10 },
});
export const options: ValidatorOptions<"2.1"> = { version: "2.1", schemas: v21 };
export const set: VersionSchemas<"2.1"> = v21;

export type Kind12 = Expect<Equal<PayloadKind<"1.2">, "request" | "response">>;
export type Kind15 = Expect<Equal<PayloadKind<"1.5">, "request" | "response">>;
export type Kind16 = Expect<Equal<PayloadKind<"1.6">, "request" | "response">>;
export type Kind201 = Expect<Equal<PayloadKind<"2.0.1">, "request" | "response">>;
export type Kind21 = Expect<Equal<PayloadKind<"2.1">, "request" | "response" | "send">>;
export type Version21 = Expect<Equal<typeof validator21.version, "2.1">>;

const boot12 = validator12.safeParse("BootNotification", "response", {});
export type Boot12 = Expect<Equal<ValueOf<typeof boot12>, ResponseOf<"1.2", "BootNotification">>>;
export type Failure12 = Expect<Equal<ErrorOf<typeof boot12>, ValidationFailure<"1.2">>>;
const boot15 = validator15.safeParse("BootNotification", "response", {});
export type Boot15 = Expect<Equal<ValueOf<typeof boot15>, ResponseOf<"1.5", "BootNotification">>>;
export type Failure15 = Expect<Equal<ErrorOf<typeof boot15>, ValidationFailure<"1.5">>>;
// Only 1.6 names the heartbeat interval `interval`.
export const interval12: number | undefined = validator12.parse(
  "BootNotification",
  "response",
  {},
).heartbeatInterval;
export const interval15: number = validator15.parse(
  "BootNotification",
  "response",
  {},
).heartbeatInterval;
// @ts-expect-error the 1.2 BootNotification response has no interval
export const noInterval12 = validator12.parse("BootNotification", "response", {}).interval;
// @ts-expect-error the 1.5 BootNotification response has no interval
export const noInterval15 = validator15.parse("BootNotification", "response", {}).interval;
// An action of a later version is unknown, not typed by that version.
const getConfiguration12 = validator12.safeParse("GetConfiguration", "request", {});
export type GetConfiguration12 = Expect<Equal<ValueOf<typeof getConfiguration12>, unknown>>;
const trigger15 = validator15.safeParse("TriggerMessage", "request", {});
export type Trigger15 = Expect<Equal<ValueOf<typeof trigger15>, unknown>>;
const dataTransfer12 = validator12.parse("DataTransfer", "request", {});
export type DataTransfer12 = Expect<Equal<typeof dataTransfer12, unknown>>;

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
// @ts-expect-error OCPP 1.2 has no SEND frame
validator12.safeParse("Authorize", "send", {});
// @ts-expect-error OCPP 1.2 has no SEND frame
validator12.validate("Authorize", "send", {});
// @ts-expect-error OCPP 1.5 has no SEND frame
validator15.safeParse("Authorize", "send", {});
// @ts-expect-error OCPP 1.5 has no SEND frame
validator15.parse("Authorize", "send", {});
// @ts-expect-error a 1.5 schema set does not validate OCPP 1.2
createValidator({ version: "1.2", schemas: v15 });
// @ts-expect-error a 1.6 schema set does not validate OCPP 1.5
createValidator({ version: "1.5", schemas: v16 });
// @ts-expect-error a 1.5 schema set does not validate OCPP 1.6
createValidator({ version: "1.6", schemas: v15 });
// @ts-expect-error a 1.2 validator is not a 1.5 validator
export const validatorMix: Validator<"1.5"> = validator12;
// @ts-expect-error the 1.2 MeterValues request is not the 1.5 one
export const meterValues15: RequestOf<"1.5", "MeterValues"> = validator12.parse(
  "MeterValues",
  "request",
  {},
);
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
export const formation12: ValidationErrorCode<"1.2"> = "FormationViolation";
export const formation15: ValidationErrorCode<"1.5"> = "FormationViolation";
export const occurence12: ValidationErrorCode<"1.2"> = "OccurenceConstraintViolation";
export const occurence15: ValidationErrorCode<"1.5"> = "OccurenceConstraintViolation";
// @ts-expect-error OCPP 1.2 follows the 1.6 spelling
export const occurrence12: ValidationErrorCode<"1.2"> = "OccurrenceConstraintViolation";
// @ts-expect-error OCPP 1.5 follows the 1.6 spelling
export const occurrence15: ValidationErrorCode<"1.5"> = "OccurrenceConstraintViolation";
// @ts-expect-error ProtocolError is a 2.x validation code
export const protocol12: ValidationErrorCode<"1.2"> = "ProtocolError";
// @ts-expect-error ProtocolError is a 2.x validation code
export const protocol15: ValidationErrorCode<"1.5"> = "ProtocolError";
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
export const anyFailure12: ValidationFailure<Version> = {} as ValidationFailure<"1.2">;
export const anyFailure15: ValidationFailure<Version> = {} as ValidationFailure<"1.5">;
// @ts-expect-error a 1.5 failure is not a 1.6 failure, though the codes are the same
export const failure16: ValidationFailure<"1.6"> = {} as ValidationFailure<"1.5">;
// @ts-expect-error a 1.6 failure is not a 2.0.1 failure
export const wrongFailure: ValidationFailure<"2.0.1"> = {} as ValidationFailure<"1.6">;
// @ts-expect-error the failure is read-only
failure.code = "GenericError";

// The name of a missing property comes from the schema: a string, for no other keyword.
declare const boot16: ReturnType<Validator<"1.6">["validate"]>;
if (!boot16.ok) {
  for (const diagnostic of boot16.error.diagnostics) {
    const missing: string | undefined = diagnostic.missingProperty;
    // @ts-expect-error only a required diagnostic has one
    const named: string = diagnostic.missingProperty;
    // @ts-expect-error the peer chooses the name of a property too many
    const extra: unknown = diagnostic.additionalProperty;
    void [extra, missing, named];
  }
}
