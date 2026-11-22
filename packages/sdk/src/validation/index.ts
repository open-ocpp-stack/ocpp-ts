/**
 * Strict OCPP payload validation against a version's vendored JSON schemas.
 *
 * The entry point loads no schema: pass the set of one version, imported
 * from `./validation/v16`, `./validation/v201` or `./validation/v21`. A
 * validator checks payloads of that version only, with no version conversion
 * and no lenient admission.
 *
 * @packageDocumentation
 */
import { createSchemaCompiler } from "../json-schema/index.js";
import type {
  ActionName,
  ActionRole,
  CallAction,
  RequestOf,
  ResponseOf,
  Result,
  SendAction,
  SendPayloadOf,
  Version,
} from "../model/index.js";
import { categoryCodes, categoryOf } from "./codes.js";
import type { DiagnosticCategory, ValidationErrorCode } from "./codes.js";
import type { JsonSchemaDocument, VersionSchemas } from "./schemas.js";

export type { DiagnosticCategory, ValidationErrorCode, VersionSchemas };
export { authorizeAction } from "./authorization.js";
export type {
  AuthorizationFailure,
  AuthorizationFrame,
  AuthorizationInput,
} from "./authorization.js";
export type { AuthorizationErrorCode, AuthorizationReason } from "./codes.js";

/** Payload kinds of version `V`: SEND exists from OCPP 2.1 on. */
export type PayloadKind<V extends Version> = V extends "2.1"
  ? "request" | "response" | "send"
  : "request" | "response";

export interface ValidatorOptions<V extends Version> {
  readonly version: V;
  /** Schema set of the same version; another version's set is a `TypeError`. */
  readonly schemas: VersionSchemas<NoInfer<V>>;
  /** Resource bounds passed to the schema engine; positive integers. */
  readonly limits?: { readonly maxDepth?: number; readonly maxIssues?: number };
}

/** One broken rule. It names where and which rule, never the offending value. */
export interface ValidationDiagnostic<V extends Version> {
  /** RFC 6901 JSON Pointer to the failing payload node, `""` for the root. */
  readonly instancePath: string;
  /** Schema keyword that failed, or `action` when no schema exists for the action and kind. */
  readonly keyword: string;
  readonly category: DiagnosticCategory;
  readonly code: ValidationErrorCode<V>;
}

export interface ValidationFailure<V extends Version> {
  readonly version: V;
  readonly action: string;
  readonly kind: PayloadKind<V>;
  /** Code of the first diagnostic. */
  readonly code: ValidationErrorCode<V>;
  readonly diagnostics: readonly ValidationDiagnostic<V>[];
}

/** Thrown by {@link Validator.parse} for an invalid payload; carries the failure. */
export class ValidationError<V extends Version = Version> extends Error {
  override readonly name = "ValidationError";
  readonly failure: ValidationFailure<V>;

  constructor(failure: ValidationFailure<V>) {
    const count = failure.diagnostics.length;
    const first = failure.diagnostics[0];
    super(
      `OCPP ${failure.version} ${failure.action} ${failure.kind} payload is invalid: ` +
        `${count} diagnostic${count === 1 ? "" : "s"}` +
        (first === undefined
          ? ""
          : `, first ${first.code} at ${JSON.stringify(first.instancePath)}`),
    );
    this.failure = failure;
  }
}

/** A string that is not an action of version `V`, such as an extension action. */
type Unlisted<V extends Version, A extends string> = A extends ActionName<V> ? never : A;
type Failed<V extends Version, T> = Result<T, ValidationFailure<V>>;

/**
 * Validator of one OCPP version's payloads.
 *
 * Throw contract: `validate` and `safeParse` never throw for any payload;
 * `parse` throws only {@link ValidationError}, for an invalid payload. All
 * three throw a `TypeError` for a programmer error: a `kind` the version does
 * not have, or an action that is not a string. An action without a schema for
 * that kind is a failure with one `unknown-action` diagnostic, not a throw.
 */
export interface Validator<V extends Version> {
  readonly version: V;
  /** Checks `payload`; never throws for any payload. */
  validate(action: string, kind: PayloadKind<V>, payload: unknown): Failed<V, void>;
  /** Checks `payload` and returns it, unchanged and typed; never throws for any payload. */
  safeParse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "request",
    payload: unknown,
  ): Failed<V, RequestOf<V, A>>;
  safeParse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "response",
    payload: unknown,
  ): Failed<V, ResponseOf<V, A>>;
  safeParse<A extends SendAction<V>>(
    action: A,
    kind: "send",
    payload: unknown,
  ): Failed<V, SendPayloadOf<V, A>>;
  safeParse<A extends string>(
    action: Unlisted<V, A>,
    kind: PayloadKind<V>,
    payload: unknown,
  ): Failed<V, unknown>;
  /**
   * Checks `payload` and returns it, unchanged and typed.
   *
   * @throws ValidationError when the payload is invalid.
   */
  parse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "request",
    payload: unknown,
  ): RequestOf<V, A>;
  parse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "response",
    payload: unknown,
  ): ResponseOf<V, A>;
  parse<A extends SendAction<V>>(action: A, kind: "send", payload: unknown): SendPayloadOf<V, A>;
  parse<A extends string>(action: Unlisted<V, A>, kind: PayloadKind<V>, payload: unknown): unknown;
}

/**
 * Creates a validator for one version's schema set. Schemas compile lazily on
 * first use and are cached by this validator only: validators share no state.
 *
 * @throws TypeError when the schema set belongs to another version or a limit
 * is not a positive integer.
 */
export function createValidator<V extends Version>(options: ValidatorOptions<V>): Validator<V> {
  const { version, schemas } = options;
  if (schemas.version !== version) {
    throw new TypeError(
      `Schema set is for OCPP ${String(schemas.version)}, not for OCPP ${String(version)}`,
    );
  }
  const compiler = createSchemaCompiler({ ...options.limits });
  const codes = categoryCodes[version] as Readonly<
    Record<DiagnosticCategory, ValidationErrorCode<V>>
  >;

  const diagnostic = (
    instancePath: string,
    keyword: string,
    category: DiagnosticCategory,
  ): ValidationDiagnostic<V> => ({ instancePath, keyword, category, code: codes[category] });

  function diagnose(
    table: Readonly<Record<string, JsonSchemaDocument>>,
    action: string,
    payload: unknown,
  ): readonly ValidationDiagnostic<V>[] {
    // Own keys only: `toString` or `__proto__` is an unknown action, not a schema.
    if (!Object.hasOwn(table, action)) {
      return [diagnostic("", "action", "unknown-action")];
    }
    const result = compiler.compile(table[action])(payload);
    // Field by field: the engine's params may carry payload values.
    return result.ok
      ? []
      : result.error.map((issue) =>
          diagnostic(issue.instancePath, issue.keyword, categoryOf(issue.keyword)),
        );
  }

  function validate(action: string, kind: string, payload: unknown): Failed<V, void> {
    if (typeof action !== "string") {
      throw new TypeError(`Action must be a string, got ${typeof action}`);
    }
    if (!(kind === "request" || kind === "response" || (kind === "send" && version === "2.1"))) {
      throw new TypeError(`OCPP ${version} has no ${JSON.stringify(kind)} payload kind`);
    }
    const diagnostics = diagnose(schemas[kind], action, payload);
    const [first] = diagnostics;
    if (first === undefined) {
      return { ok: true, value: undefined };
    }
    return {
      ok: false,
      error: { version, action, kind: kind as PayloadKind<V>, code: first.code, diagnostics },
    };
  }

  function safeParse(action: string, kind: string, payload: unknown): Failed<V, unknown> {
    const result = validate(action, kind, payload);
    return result.ok ? { ok: true, value: payload } : result;
  }

  function parse(action: string, kind: string, payload: unknown): unknown {
    const result = validate(action, kind, payload);
    if (!result.ok) {
      throw new ValidationError(result.error);
    }
    return payload;
  }

  // The overloads only narrow the payload type; one implementation serves them all.
  return Object.freeze({ version, validate, safeParse, parse }) as Validator<V>;
}
