// Type checks on the specification divergences of the ./validation entry point.
import type { RequestOf, ResponseOf, Result, SendPayloadOf, Version } from "../src/model/index.js";
import { createValidator, defineAction } from "../src/validation/index.js";
import type {
  SpecificationDivergenceLevel,
  SpecificationDivergenceWarning,
  ValidationDiagnostic,
  ValidationFailure,
  Validator,
  ValidatorOptions,
} from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type Warnings = readonly SpecificationDivergenceWarning[] | undefined;
type Success<R> = Extract<R, { readonly ok: true }>;
type Failure<R> = Extract<R, { readonly ok: false }>;
type DiagnosticOf<R> = R extends {
  readonly error: { readonly diagnostics: readonly (infer D)[] };
}
  ? D
  : never;

interface PlusRequest {
  readonly seq: number;
}
interface PlusResponse {
  readonly ack: boolean;
}
const schema = { $schema: "http://json-schema.org/draft-04/schema#" };
const plus = defineAction<"HeartbeatPlus", PlusRequest, PlusResponse>({
  action: "HeartbeatPlus",
  request: schema,
  response: schema,
  routes: [{ sender: "station", receiver: "csms" }],
});
const extensions = { actions: [plus] };

// The option: three levels on 1.2 and 1.5, none elsewhere.
export type Levels = Expect<Equal<SpecificationDivergenceLevel, "ignore" | "warn" | "block">>;
type OptionOf<V extends Version> = NonNullable<ValidatorOptions<V>["specificationDivergences"]>;
export type Option12 = Expect<Equal<OptionOf<"1.2">, SpecificationDivergenceLevel>>;
export type Option15 = Expect<Equal<OptionOf<"1.5">, SpecificationDivergenceLevel>>;
export type Option16 = Expect<Equal<OptionOf<"1.6">, never>>;
export type Option201 = Expect<Equal<OptionOf<"2.0.1">, never>>;
export type Option21 = Expect<Equal<OptionOf<"2.1">, never>>;
// Not distributive: a union of versions takes a level only when each of them has divergences.
export type Option12or15 = Expect<Equal<OptionOf<"1.2" | "1.5">, SpecificationDivergenceLevel>>;
export type Option15or16 = Expect<Equal<OptionOf<"1.5" | "1.6">, never>>;
export type Option12or21 = Expect<Equal<OptionOf<"1.2" | "2.1">, never>>;
export type OptionAny = Expect<Equal<OptionOf<Version>, never>>;

createValidator({ version: "1.2", schemas: v12, specificationDivergences: "ignore" });
createValidator({ version: "1.2", schemas: v12, specificationDivergences: "warn" });
createValidator({ version: "1.2", schemas: v12, specificationDivergences: "block" });
createValidator({ version: "1.5", schemas: v15, specificationDivergences: "ignore" });
createValidator({ version: "1.5", schemas: v15, specificationDivergences: "warn" });
createValidator({ version: "1.5", schemas: v15, specificationDivergences: "block" });

// @ts-expect-error not a level
createValidator({ version: "1.2", schemas: v12, specificationDivergences: "strict" });
// @ts-expect-error not a level
createValidator({ version: "1.5", schemas: v15, specificationDivergences: "off" });
// @ts-expect-error a level is a string
createValidator({ version: "1.2", schemas: v12, specificationDivergences: false });
// @ts-expect-error null is not a level
createValidator({ version: "1.5", schemas: v15, specificationDivergences: null });
// @ts-expect-error OCPP 1.6 has no specification divergences
createValidator({ version: "1.6", schemas: v16, specificationDivergences: "ignore" });
// @ts-expect-error OCPP 1.6 has no specification divergences
createValidator({ version: "1.6", schemas: v16, specificationDivergences: "warn" });
// @ts-expect-error OCPP 1.6 has no specification divergences
createValidator({ version: "1.6", schemas: v16, specificationDivergences: "block" });
// @ts-expect-error OCPP 2.0.1 has no specification divergences
createValidator({ version: "2.0.1", schemas: v201, specificationDivergences: "ignore" });
// @ts-expect-error OCPP 2.0.1 has no specification divergences
createValidator({ version: "2.0.1", schemas: v201, specificationDivergences: "warn" });
// @ts-expect-error OCPP 2.0.1 has no specification divergences
createValidator({ version: "2.0.1", schemas: v201, specificationDivergences: "block" });
// @ts-expect-error OCPP 2.1 has no specification divergences
createValidator({ version: "2.1", schemas: v21, specificationDivergences: "ignore" });
// @ts-expect-error OCPP 2.1 has no specification divergences
createValidator({ version: "2.1", schemas: v21, specificationDivergences: "warn" });
// @ts-expect-error OCPP 2.1 has no specification divergences
createValidator({ version: "2.1", schemas: v21, specificationDivergences: "block" });

// A version read from a configuration may be one without divergences: no level then.
declare const version15or16: "1.5" | "1.6";
declare const schemas15or16: ValidatorOptions<"1.5" | "1.6">["schemas"];
declare const version12or15: "1.2" | "1.5";
declare const schemas12or15: ValidatorOptions<"1.2" | "1.5">["schemas"];
createValidator({ version: version15or16, schemas: schemas15or16 });
createValidator({
  version: version15or16,
  schemas: schemas15or16,
  // @ts-expect-error OCPP 1.6 has no specification divergences
  specificationDivergences: "warn",
});
createValidator({
  version: version12or15,
  schemas: schemas12or15,
  specificationDivergences: "block",
});

const options12: ValidatorOptions<"1.2"> = { version: "1.2", schemas: v12 };
// @ts-expect-error the options are read-only
options12.specificationDivergences = "block";

const validator12 = createValidator({ version: "1.2", schemas: v12, extensions });
const validator15 = createValidator({ version: "1.5", schemas: v15, extensions });
const validator16 = createValidator({ version: "1.6", schemas: v16, extensions });
const validator201 = createValidator({ version: "2.0.1", schemas: v201, extensions });
const validator21 = createValidator({ version: "2.1", schemas: v21, extensions });

// The 1.2 and 1.5 results: warnings on a success of `validate` and of every `safeParse`.
const validated12 = validator12.validate("Authorize", "request", {});
const validated15 = validator15.validate("Authorize", "request", {});
const request12 = validator12.safeParse("Authorize", "request", {});
const request15 = validator15.safeParse("Authorize", "request", {});
const response12 = validator12.safeParse("Authorize", "response", {});
const response15 = validator15.safeParse("Authorize", "response", {});
const registered12 = validator12.safeParse("HeartbeatPlus", "request", {});
const registered15 = validator15.safeParse("HeartbeatPlus", "response", {});
const unknown12 = validator12.safeParse("DataTransfer", "request", {});
const unknown15 = validator15.safeParse("TriggerMessage", "request", {});

export const warnings: readonly Warnings[] = [
  validated12.ok ? validated12.warnings : undefined,
  validated15.ok ? validated15.warnings : undefined,
  request12.ok ? request12.warnings : undefined,
  request15.ok ? request15.warnings : undefined,
  response12.ok ? response12.warnings : undefined,
  response15.ok ? response15.warnings : undefined,
  registered12.ok ? registered12.warnings : undefined,
  registered15.ok ? registered15.warnings : undefined,
  unknown12.ok ? unknown12.warnings : undefined,
  unknown15.ok ? unknown15.warnings : undefined,
];
export type Validated12 = Expect<Equal<Success<typeof validated12>["warnings"], Warnings>>;
export type Validated15 = Expect<Equal<Success<typeof validated15>["warnings"], Warnings>>;
export type Request12 = Expect<Equal<Success<typeof request12>["warnings"], Warnings>>;
export type Request15 = Expect<Equal<Success<typeof request15>["warnings"], Warnings>>;
export type Response12 = Expect<Equal<Success<typeof response12>["warnings"], Warnings>>;
export type Response15 = Expect<Equal<Success<typeof response15>["warnings"], Warnings>>;
export type Registered12 = Expect<Equal<Success<typeof registered12>["warnings"], Warnings>>;
export type Registered15 = Expect<Equal<Success<typeof registered15>["warnings"], Warnings>>;
export type Unknown12 = Expect<Equal<Success<typeof unknown12>["warnings"], Warnings>>;
export type Unknown15 = Expect<Equal<Success<typeof unknown15>["warnings"], Warnings>>;

// The payload is still typed.
export type RequestValue12 = Expect<
  Equal<Success<typeof request12>["value"], RequestOf<"1.2", "Authorize">>
>;
export type ResponseValue15 = Expect<
  Equal<Success<typeof response15>["value"], ResponseOf<"1.5", "Authorize">>
>;
export type RegisteredValue15 = Expect<Equal<Success<typeof registered15>["value"], PlusResponse>>;
export type UnknownValue12 = Expect<Equal<Success<typeof unknown12>["value"], unknown>>;

// A failure has no warnings, and a result must be narrowed first.
export type FailureKeys12 = Expect<Equal<keyof Failure<typeof validated12>, "ok" | "error">>;
export type FailureKeys15 = Expect<Equal<keyof Failure<typeof request15>, "ok" | "error">>;
export const failed = [
  // @ts-expect-error a failure has no warnings
  validated12.ok ? undefined : validated12.warnings,
  // @ts-expect-error a failure has no warnings
  request15.ok ? undefined : request15.warnings,
  // @ts-expect-error a failure has no warnings
  registered12.ok ? undefined : registered12.warnings,
  // @ts-expect-error a failure has no warnings
  unknown15.ok ? undefined : unknown15.warnings,
];
// @ts-expect-error only a success has warnings
export const unchecked = request12.warnings;

// Warnings are read-only, down to their source.
if (request15.ok && request15.warnings !== undefined) {
  const [first] = request15.warnings;
  // @ts-expect-error the warnings of a result are read-only
  request15.warnings = [];
  // @ts-expect-error the list of warnings is read-only
  request15.warnings.push(first!);
  // @ts-expect-error a warning is read-only
  first!.rule = "1.5-data-transfer-request-vendor-id";
  // @ts-expect-error the source of a warning is read-only
  first!.source.section = "6.13";
}
export type WarningKeys = Expect<
  Equal<
    keyof SpecificationDivergenceWarning,
    "rule" | "instancePath" | "keyword" | "category" | "source"
  >
>;

// `rule` on the diagnostics of the 1.2 and 1.5 failures only.
type FailureDiagnostic<V extends Version> = ValidationFailure<V>["diagnostics"][number];
export type Rule12 = Expect<Equal<FailureDiagnostic<"1.2">["rule"], string | undefined>>;
export type Rule15 = Expect<Equal<FailureDiagnostic<"1.5">["rule"], string | undefined>>;
export type FailureRule15 = Expect<
  Equal<DiagnosticOf<Failure<typeof request15>>["rule"], string | undefined>
>;
export const withoutRule: ValidationDiagnostic<"1.5"> = {
  instancePath: "",
  keyword: "required",
  category: "occurrence",
  code: "OccurenceConstraintViolation",
};
export const withRule: FailureDiagnostic<"1.5"> = {
  ...withoutRule,
  rule: "1.5-data-transfer-request-vendor-id",
};
// @ts-expect-error a diagnostic is read-only
withRule.rule = "1.5-data-transfer-request-message-id";
type DiagnosticKeys =
  | "instancePath"
  | "keyword"
  | "missingProperty"
  | "expected"
  | "limit"
  | "category"
  | "code";
export type Keys12 = Expect<Equal<keyof FailureDiagnostic<"1.2">, DiagnosticKeys | "rule">>;
export type Keys15 = Expect<Equal<keyof FailureDiagnostic<"1.5">, DiagnosticKeys | "rule">>;
export type Keys16 = Expect<Equal<keyof FailureDiagnostic<"1.6">, DiagnosticKeys>>;
export type Keys201 = Expect<Equal<keyof FailureDiagnostic<"2.0.1">, DiagnosticKeys>>;
export type Keys21 = Expect<Equal<keyof FailureDiagnostic<"2.1">, DiagnosticKeys>>;
// @ts-expect-error a 1.6 diagnostic has no rule
export const rule16 = (diagnostic: FailureDiagnostic<"1.6">) => diagnostic.rule;
// @ts-expect-error a 2.0.1 diagnostic has no rule
export const rule201 = (diagnostic: FailureDiagnostic<"2.0.1">) => diagnostic.rule;
// @ts-expect-error a 2.1 diagnostic has no rule
export const rule21 = (diagnostic: FailureDiagnostic<"2.1">) => diagnostic.rule;

// The diagnostics of a 1.6, 2.0.1 or 2.1 failure are the plain ones.
type PlainDiagnostics<V extends Version> = readonly ValidationDiagnostic<V>[];
type DiagnosticsOf<V extends Version> = ValidationFailure<V>["diagnostics"];
export type Diagnostics16 = Expect<Equal<DiagnosticsOf<"1.6">, PlainDiagnostics<"1.6">>>;
export type Diagnostics201 = Expect<Equal<DiagnosticsOf<"2.0.1">, PlainDiagnostics<"2.0.1">>>;
export type Diagnostics21 = Expect<Equal<DiagnosticsOf<"2.1">, PlainDiagnostics<"2.1">>>;
export type PlainKeys15 = Expect<Equal<keyof ValidationDiagnostic<"1.5">, DiagnosticKeys>>;

// Both are interfaces that code generic over the version can extend, and plain
// diagnostics still make a failure, whatever the version.
interface TimedDiagnostic<V extends Version> extends ValidationDiagnostic<V> {
  readonly at: string;
}
interface TimedFailure<V extends Version> extends ValidationFailure<V> {
  readonly at: string;
}
interface TimedDiagnosticsFailure<V extends Version> extends ValidationFailure<V> {
  readonly diagnostics: readonly TimedDiagnostic<V>[];
}
export const timed12: TimedDiagnosticsFailure<"1.2">["diagnostics"] = [
  { ...withoutRule, code: "GenericError", at: "now" },
];
export const plainDiagnostics15: DiagnosticsOf<"1.5"> = [
  withoutRule,
] as readonly ValidationDiagnostic<"1.5">[];
export const codesOf = <V extends Version>(failure: TimedFailure<V>) =>
  failure.diagnostics.map(({ code }): ValidationDiagnostic<V>["code"] => code);
export const plainOf = <V extends Version>(failure: ValidationFailure<V>): PlainDiagnostics<V> =>
  failure.diagnostics;
export const failureWith = <V extends Version>(
  failure: ValidationFailure<V>,
  diagnostics: PlainDiagnostics<V>,
): ValidationFailure<V> => ({ ...failure, diagnostics });
export const widened = (
  failure: ValidationFailure<"1.5"> | ValidationFailure<"1.6">,
): ValidationFailure<Version> => failure;

// The 1.6, 2.0.1 and 2.1 results are the plain Result. On 1.6, `validate` takes any
// action, DataTransfer included, hence the `decodedData` of its success.
type Plain<V extends Version, T> = Result<T, ValidationFailure<V>>;
const validated16 = validator16.validate("Authorize", "request", {});
const validated201 = validator201.validate("Authorize", "request", {});
const validated21 = validator21.validate("Authorize", "request", {});
const request16 = validator16.safeParse("Authorize", "request", {});
const request201 = validator201.safeParse("Authorize", "request", {});
const request21 = validator21.safeParse("Authorize", "request", {});
const response16 = validator16.safeParse("Authorize", "response", {});
const response201 = validator201.safeParse("Authorize", "response", {});
const response21 = validator21.safeParse("Authorize", "response", {});
const send21 = validator21.safeParse("NotifyPeriodicEventStream", "send", {});
const registered16 = validator16.safeParse("HeartbeatPlus", "request", {});
const registered201 = validator201.safeParse("HeartbeatPlus", "request", {});
const registered21 = validator21.safeParse("HeartbeatPlus", "response", {});
const unknown16 = validator16.safeParse("VendorAction", "request", {});
const unknown201 = validator201.safeParse("VendorAction", "request", {});
const unknown21 = validator21.safeParse("VendorAction", "send", {});

type Decoded16 = { readonly ok: true; readonly decodedData?: unknown } | { readonly ok: false };
export type PlainValidated16 = Expect<Equal<typeof validated16, Plain<"1.6", void> & Decoded16>>;
export type PlainValidated201 = Expect<Equal<typeof validated201, Plain<"2.0.1", void>>>;
export type PlainValidated21 = Expect<Equal<typeof validated21, Plain<"2.1", void>>>;
export type PlainRequest16 = Expect<
  Equal<typeof request16, Plain<"1.6", RequestOf<"1.6", "Authorize">>>
>;
export type PlainRequest201 = Expect<
  Equal<typeof request201, Plain<"2.0.1", RequestOf<"2.0.1", "Authorize">>>
>;
export type PlainRequest21 = Expect<
  Equal<typeof request21, Plain<"2.1", RequestOf<"2.1", "Authorize">>>
>;
export type PlainResponse16 = Expect<
  Equal<typeof response16, Plain<"1.6", ResponseOf<"1.6", "Authorize">>>
>;
export type PlainResponse201 = Expect<
  Equal<typeof response201, Plain<"2.0.1", ResponseOf<"2.0.1", "Authorize">>>
>;
export type PlainResponse21 = Expect<
  Equal<typeof response21, Plain<"2.1", ResponseOf<"2.1", "Authorize">>>
>;
export type PlainSend21 = Expect<
  Equal<typeof send21, Plain<"2.1", SendPayloadOf<"2.1", "NotifyPeriodicEventStream">>>
>;
export type PlainRegistered16 = Expect<Equal<typeof registered16, Plain<"1.6", PlusRequest>>>;
export type PlainRegistered201 = Expect<Equal<typeof registered201, Plain<"2.0.1", PlusRequest>>>;
export type PlainRegistered21 = Expect<Equal<typeof registered21, Plain<"2.1", PlusResponse>>>;
export type PlainUnknown16 = Expect<Equal<typeof unknown16, Plain<"1.6", unknown>>>;
export type PlainUnknown201 = Expect<Equal<typeof unknown201, Plain<"2.0.1", unknown>>>;
export type PlainUnknown21 = Expect<Equal<typeof unknown21, Plain<"2.1", unknown>>>;
export const noWarnings = [
  // @ts-expect-error a 1.6 result has no warnings
  validated16.ok ? validated16.warnings : undefined,
  // @ts-expect-error a 1.6 result has no warnings
  request16.ok ? request16.warnings : undefined,
  // @ts-expect-error a 2.0.1 result has no warnings
  validated201.ok ? validated201.warnings : undefined,
  // @ts-expect-error a 2.0.1 result has no warnings
  registered201.ok ? registered201.warnings : undefined,
  // @ts-expect-error a 2.1 result has no warnings
  request21.ok ? request21.warnings : undefined,
  // @ts-expect-error a 2.1 result has no warnings
  send21.ok ? send21.warnings : undefined,
];

// `parse` returns the payload alone.
const parsed12 = validator12.parse("Authorize", "request", {});
const parsed15 = validator15.parse("Authorize", "response", {});
const parsedPlus15 = validator15.parse("HeartbeatPlus", "request", {});
const parsedUnknown15 = validator15.parse("TriggerMessage", "request", {});
export type Parsed12 = Expect<Equal<typeof parsed12, RequestOf<"1.2", "Authorize">>>;
export type Parsed15 = Expect<Equal<typeof parsed15, ResponseOf<"1.5", "Authorize">>>;
export type ParsedPlus15 = Expect<Equal<typeof parsedPlus15, PlusRequest>>;
export type ParsedUnknown15 = Expect<Equal<typeof parsedUnknown15, unknown>>;
// @ts-expect-error parse returns the payload, which has no warnings
export const parsedWarnings = parsed12.warnings;

// A validator of a union of versions shows no warnings; a union of validators does.
export function ofUnion(validator: Validator<"1.5" | "1.6">) {
  const result = validator.validate("Authorize", "request", {});
  type UnionResult = Expect<Equal<typeof result, Plain<"1.5" | "1.6", void>>>;
  const isPlain: UnionResult = true;
  // @ts-expect-error the 1.6 side has no warnings
  return result.ok && isPlain ? result.warnings : undefined;
}
export function ofUnions(validator: Validator<"1.5"> | Validator<"1.6">) {
  if (validator.version === "1.5") {
    const result = validator.validate("Authorize", "request", {});
    const list: Warnings = result.ok ? result.warnings : undefined;
    return list;
  }
  const result = validator.validate("Authorize", "request", {});
  // @ts-expect-error the 1.6 side has no warnings
  return result.ok ? result.warnings : undefined;
}

// The sample of docs/validation.md, « Specification divergences ».
export function documented(log: (...fields: readonly string[]) => void) {
  const payload = { vendorId: "v".repeat(256) };

  const warning = createValidator({ version: "1.5", schemas: v15 });
  const accepted = warning.safeParse("DataTransfer", "request", payload);
  if (accepted.ok) {
    for (const { rule, instancePath, source } of accepted.warnings ?? []) {
      log(rule, instancePath, source.section);
    }
  }

  const blocking = createValidator({
    version: "1.5",
    schemas: v15,
    specificationDivergences: "block",
  });
  const refused = blocking.safeParse("DataTransfer", "request", payload);
  if (!refused.ok) {
    for (const { code, instancePath, rule } of refused.error.diagnostics) {
      log(code, instancePath, rule ?? "not a divergence");
    }
  }
}
