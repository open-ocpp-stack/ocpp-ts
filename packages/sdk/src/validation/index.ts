/**
 * Strict OCPP payload validation against a version's JSON schemas: the
 * vendored ones from OCPP 1.6 on, those derived by this project for OCPP 1.2
 * and 1.5.
 *
 * The entry point loads no schema: pass the set of one version, imported
 * from `./validation/v12`, `./validation/v15`, `./validation/v16`,
 * `./validation/v201` or `./validation/v21`. A validator checks payloads of
 * that version only, with no version conversion and no lenient admission. It
 * is strict by default: `formats: "ignore"` is an explicit opt-in that leaves
 * `date-time` and `uri` unchecked for a standalone validator, and keeps every
 * other rule. A session's validator, that of its offer, always checks formats.
 *
 * The OCPP 1.2 and 1.5 specifications and WSDLs disagree on some points. The
 * schemas derive from the WSDLs, with one addition from the specification: the
 * `connectorId` of the 1.2 RemoteStartTransaction request. The
 * `specificationDivergences` option decides what a payload that only one of the
 * two sources allows gets.
 *
 * @packageDocumentation
 */
import {
  DEFAULT_MAX_DEPTH,
  DEFAULT_MAX_ISSUES,
  createSchemaCompiler,
} from "../json-schema/index.js";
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
import { deepFreeze } from "../model/deep-freeze.js";
import { ACTION_NAME_LIMIT, cutText } from "../wire/frames.js";
import { categoryCodes, categoryOf } from "./codes.js";
import type { DiagnosticCategory, ValidationErrorCode } from "./codes.js";
import { NO_BROKEN_RULE, createRuleChecker, divergenceLevel } from "./divergences.js";
import type {
  BrokenRule,
  BrokenRules,
  DivergentVersion,
  SpecificationDivergenceLevel,
  SpecificationDivergenceWarning,
} from "./divergences.js";
import {
  MAX_ISSUES_ISSUE,
  appendWithin,
  compileExtensions,
  customDataIssues,
  dataTransferKey,
  decodeJsonData,
  PROPERTY_LOOKUP,
  STRUCTURAL_CHECK,
  issuesAt,
} from "./extensions.js";
import type {
  ActionDescriptor,
  BindingCheck,
  BindingDiagnostic,
  CheckedData,
  DecodedData,
  ExtensionIssue,
  PropertyLookup,
  PayloadTarget,
  PropertyLookupSink,
  StructuralOptions,
  ValidationContext,
  ValidationExtensions,
} from "./extensions.js";
import type { SpecificationDivergence, VersionSchemas } from "./schemas.js";

export type {
  DiagnosticCategory,
  SpecificationDivergence,
  SpecificationDivergenceLevel,
  SpecificationDivergenceWarning,
  ValidationErrorCode,
  VersionSchemas,
};
export { authorizeAction } from "./authorization.js";
export type {
  AuthorizationFailure,
  AuthorizationFrame,
  AuthorizationInput,
  AuthorizationOptions,
} from "./authorization.js";
export type { AuthorizationErrorCode, AuthorizationReason } from "./codes.js";
export { defineAction, defineCustomData, defineDataTransfer } from "./extensions.js";
export type {
  ActionDescriptor,
  CustomDataDescriptor,
  DataTransferDescriptor,
  ExtensionRoute,
  EncodedDataTransferDescriptor,
  ValidationContext,
  ValidationExtensions,
} from "./extensions.js";

/** Payload kinds of version `V`: SEND exists from OCPP 2.1 on. */
export type PayloadKind<V extends Version> = V extends "2.1"
  ? "request" | "response" | "send"
  : "request" | "response";

export interface ValidatorOptions<
  V extends Version,
  A extends ActionDescriptor = ActionDescriptor,
> {
  readonly version: V;
  /** Schema set of the same version; another version's set is a `TypeError`. */
  readonly schemas: VersionSchemas<NoInfer<V>>;
  /**
   * Resource bounds passed to the schema engine; positive integers.
   * `maxIssues` also bounds the extension registries and, when
   * `specificationDivergences` is `"block"`, the divergence rules: the
   * diagnostics of the rules, of the DataTransfer `data` schema and of every
   * CustomData schema share one budget, and the list ends with one `maxIssues`
   * diagnostic when any was dropped. At `"warn"`, a result has at most
   * `maxIssues` warnings: the list is cut there, with nothing that says so,
   * since a warning always names a rule.
   */
  readonly limits?: { readonly maxDepth?: number; readonly maxIssues?: number };
  /**
   * Whether `format` keywords (`date-time`, `uri`) are evaluated, in every schema
   * of this validator: the normative ones and those of the extension registries.
   * `"ignore"` judges a payload on every other rule, with the same diagnostics
   * and codes, for a consumer that observes a peer rather than refusing it. A
   * consumer that needs both creates two validators. An offer's validator always
   * checks them. Default `"check"`.
   */
  readonly formats?: "check" | "ignore";
  /**
   * Extension registries, copied and frozen at creation. An action name of
   * the version's catalog is refused: extensions never override a normative
   * schema.
   */
  readonly extensions?: ValidationExtensions<
    NoInfer<V>,
    A & { readonly action: Unlisted<NoInfer<V>, A["action"]> }
  >;
  /**
   * OCPP 1.2 and 1.5 only: what breaking a {@link SpecificationDivergence} of
   * the schema set does, the same for all of them. The rules apply to payloads
   * the schema accepts, before the extension registries, and never to an
   * extension action. Any other validation is unaffected. Default `"warn"`.
   * A `version` typed as a union takes a level only when each of its versions
   * is 1.2 or 1.5.
   */
  readonly specificationDivergences?: DivergenceOption<NoInfer<V>>;
}

// Not distributive: a union of versions takes a level only when each of them has
// divergences, since `createValidator` throws for the others.
type DivergenceOption<V extends Version> = [V] extends [DivergentVersion]
  ? SpecificationDivergenceLevel
  : never;

/** One broken rule. It names where and which rule, never the offending value. */
export interface ValidationDiagnostic<V extends Version> {
  /**
   * RFC 6901 JSON Pointer to the failing payload node, `""` for the root. Below
   * `/data` it goes on into the value decoded by `dataEncoding`.
   */
  readonly instancePath: string;
  /**
   * Schema keyword that failed, `action` when no schema exists for the action
   * and kind, `dataEncoding` when the DataTransfer `data` cannot be decoded, or
   * `not` at `/data` when an OCPP 1.6 UnknownVendorId DataTransfer response
   * carries `data`.
   */
  readonly keyword: string;
  /**
   * Of a `required` diagnostic: the property that the object at `instancePath`
   * lacks, a name that the schema gives. Absent for any other keyword. A property
   * too many (`additionalProperties`) is not named: the peer chooses that name.
   */
  readonly missingProperty?: string;
  /**
   * Of a `type` diagnostic: the type the schema requires (`integer`, `string`…).
   * Of a `format` one: the format the schema names (`date-time`, `uri`). Absent
   * for any other keyword.
   */
  readonly expected?: string;
  /**
   * Of a `maxLength`, `minItems`, `maxItems`, `minimum` or `maximum` diagnostic:
   * the schema's bound. Of a `multipleOf` one: the step. Absent for any other
   * keyword, `enum` included.
   */
  readonly limit?: number;
  readonly category: DiagnosticCategory;
  readonly code: ValidationErrorCode<V>;
}

/** Members of a failure's diagnostic that only the versions with divergences have. */
interface DivergenceDiagnostic {
  /** Id of the {@link SpecificationDivergence} broken; absent when another rule is. */
  readonly rule?: string;
}

// Not distributive: a plain diagnostic stays assignable while `V` is a type parameter.
type FailureDiagnostic<V extends Version> = [V] extends [DivergentVersion]
  ? ValidationDiagnostic<V> & DivergenceDiagnostic
  : ValidationDiagnostic<V>;

export interface ValidationFailure<V extends Version> {
  readonly version: V;
  readonly action: string;
  readonly kind: PayloadKind<V>;
  /** Code of the first diagnostic. */
  readonly code: ValidationErrorCode<V>;
  readonly diagnostics: readonly FailureDiagnostic<V>[];
}

/** Whether a DataTransfer response `status` lets a registration's `required` apply. */
const isDataAgreed = (status: unknown) => status === "Accepted" || status === "Rejected";

/** The action name quoted on one line, cut by {@link cutText} after {@link ACTION_NAME_LIMIT} code units. */
const quoteAction = (action: string) =>
  JSON.stringify(cutText(action, ACTION_NAME_LIMIT)) +
  (action.length > ACTION_NAME_LIMIT ? "…" : "");

/** Thrown by {@link Validator.parse} for an invalid payload; carries the failure. */
export class ValidationError<V extends Version = Version> extends Error {
  override readonly name = "ValidationError";
  readonly failure: ValidationFailure<V>;

  constructor(failure: ValidationFailure<V>) {
    const count = failure.diagnostics.length;
    const first = failure.diagnostics[0];
    super(
      `OCPP ${failure.version} ${quoteAction(failure.action)} ${failure.kind} payload is invalid: ` +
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
/** Members of a result that only the versions with divergences have. */
type DivergenceResult =
  | {
      readonly ok: true;
      /**
       * Rules the valid payload breaks, in rule order and at most `maxIssues`;
       * absent when there is none, or when the level is not `"warn"`.
       */
      readonly warnings?: readonly SpecificationDivergenceWarning[];
    }
  | { readonly ok: false };
/** Members that only the DataTransfer results of OCPP 1.6 have. */
type DecodedResult =
  | {
      readonly ok: true;
      /**
       * The value of a `data` that its registration decodes
       * (`dataEncoding: "json"`); absent otherwise. The payload keeps the text.
       */
      readonly decodedData?: unknown;
    }
  | { readonly ok: false };
// DecodedResult is not distributive: a union of versions keeps the plain result.
type Failed<V extends Version, T, A extends string = never> = Result<T, ValidationFailure<V>> &
  (V extends DivergentVersion ? DivergenceResult : unknown) &
  ([V, "DataTransfer"] extends ["1.6", A] ? DecodedResult : unknown);
/** {@link Failed} as the implementation builds it, for every version at once. */
type Checked<V extends Version, T> = Result<T, ValidationFailure<V>> &
  DivergenceResult &
  DecodedResult;
type Issue = ExtensionIssue & { readonly rule?: BrokenRule["rule"] };
/** Payload kinds of a CALL action, the only kinds a registered action has. */
type CallKind = "request" | "response";
/** Payload type a registered action declares for `kind`. */
type RegisteredPayload<
  X extends ActionDescriptor,
  A extends string,
  K extends CallKind,
> = NonNullable<Extract<X, { readonly action: A }>["~types"]>[K];

/**
 * Validator of one OCPP version's payloads.
 *
 * Throw contract: `validate` and `safeParse` never throw for any payload;
 * `parse` throws only {@link ValidationError}, for an invalid payload. All
 * three throw a `TypeError` for a programmer error: a `kind` the version does
 * not have, an action that is not a string, or a malformed `context`. An
 * action without a schema for that kind is a failure with one
 * `unknown-action` diagnostic, not a throw.
 */
export interface Validator<V extends Version, X extends ActionDescriptor = never> {
  readonly version: V;
  /**
   * Checks `payload`; never throws for any payload. `context` carries the keys
   * of a DataTransfer response, which has none of its own. A success lists the
   * broken {@link SpecificationDivergence} rules in `warnings`, and holds the
   * `decodedData` of a 1.6 DataTransfer registered with `dataEncoding`.
   */
  validate(
    action: string,
    kind: PayloadKind<V>,
    payload: unknown,
    context?: ValidationContext,
  ): Failed<V, void, string>;
  /**
   * Checks `payload` and returns it, unchanged and typed, with the `warnings`
   * and `decodedData` of `validate`; never throws for any payload.
   */
  safeParse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "request",
    payload: unknown,
    context?: ValidationContext,
  ): Failed<V, RequestOf<V, A>, A>;
  safeParse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "response",
    payload: unknown,
    context?: ValidationContext,
  ): Failed<V, ResponseOf<V, A>, A>;
  safeParse<A extends SendAction<V>>(
    action: A,
    kind: "send",
    payload: unknown,
    context?: ValidationContext,
  ): Failed<V, SendPayloadOf<V, A>>;
  safeParse<A extends X["action"], K extends CallKind>(
    action: A,
    kind: K,
    payload: unknown,
    context?: ValidationContext,
  ): Failed<V, RegisteredPayload<X, A, K>>;
  safeParse<A extends string>(
    action: Unlisted<V, A>,
    kind: PayloadKind<V>,
    payload: unknown,
    context?: ValidationContext,
  ): Failed<V, unknown>;
  /**
   * Checks `payload` and returns it, unchanged and typed. It returns neither
   * warnings nor decoded data: use `safeParse` or `validate` to read them.
   *
   * @throws ValidationError when the payload is invalid.
   */
  parse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "request",
    payload: unknown,
    context?: ValidationContext,
  ): RequestOf<V, A>;
  parse<A extends CallAction<V, ActionRole>>(
    action: A,
    kind: "response",
    payload: unknown,
    context?: ValidationContext,
  ): ResponseOf<V, A>;
  parse<A extends SendAction<V>>(
    action: A,
    kind: "send",
    payload: unknown,
    context?: ValidationContext,
  ): SendPayloadOf<V, A>;
  parse<A extends X["action"], K extends CallKind>(
    action: A,
    kind: K,
    payload: unknown,
    context?: ValidationContext,
  ): RegisteredPayload<X, A, K>;
  parse<A extends string>(
    action: Unlisted<V, A>,
    kind: PayloadKind<V>,
    payload: unknown,
    context?: ValidationContext,
  ): unknown;
}

/**
 * Creates a validator for one version's schema set. Schemas compile lazily on
 * first use and are cached by this validator only: validators share no state.
 * Extension registries are copied, frozen and compiled at creation. The
 * divergence rules are copied then, except their schemas, unless the level is
 * `"ignore"`, which does not read them.
 *
 * @throws TypeError when the schema set belongs to another version, a limit
 * is not a positive integer, `formats` is neither `"check"` nor `"ignore"`,
 * `specificationDivergences` is not a level of OCPP
 * 1.2 or 1.5 or is given to another version, the `divergences` of the set are
 * malformed (not checked at `"ignore"`), or an extension registration is malformed,
 * duplicated, names a catalog action, belongs to a registry the version has no
 * use for (DataTransfer in OCPP 1.2, CustomData before 2.0.1; even an empty
 * list is refused), has a `dataEncoding` on another version than 1.6 or carries
 * a schema the engine refuses.
 */
export function createValidator<V extends Version, X extends ActionDescriptor = never>(
  options: ValidatorOptions<V, X>,
): Validator<V, X> {
  const { version, schemas } = options;
  if (schemas.version !== version) {
    throw new TypeError(
      `Schema set is for OCPP ${String(schemas.version)}, not for OCPP ${String(version)}`,
    );
  }
  const level = divergenceLevel(version, options.specificationDivergences);
  // One policy for every compiler of this validator, the divergence rules' included.
  const compilerOptions = {
    ...options.limits,
    ...(options.formats !== undefined && { formats: options.formats }),
  };
  const compiler = createSchemaCompiler(compilerOptions);
  const maxDepth = options.limits?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxIssues = options.limits?.maxIssues ?? DEFAULT_MAX_ISSUES;
  const extensions = compileExtensions(version, compiler, options.extensions);
  const checkRules =
    level === "ignore"
      ? () => NO_BROKEN_RULE
      : createRuleChecker(schemas.divergences, compilerOptions, maxIssues);
  const codes = categoryCodes[version] as Readonly<
    Record<DiagnosticCategory, ValidationErrorCode<V>>
  >;

  const categorize = (keyword: string, instancePath: string): DiagnosticCategory =>
    keyword === "action"
      ? "unknown-action"
      : // A payload that is no object at all is not the PDU structure: the code is that
        // of `decodeFrame` for an array or a scalar, and of a session for `null`.
        keyword === "type" && instancePath === ""
        ? "structure"
        : // Implementation policy: a frame whose `data` is no JSON text is itself valid JSON.
          keyword === "dataEncoding"
          ? "value"
          : // A data a 1.6 UnknownVendorId DataTransfer response must not carry.
            keyword === "not"
            ? "occurrence"
            : categoryOf(keyword);

  // The property an issue names, for the compatibility rules: the peer chooses
  // an extra one, so the diagnostic carries a missing one only.
  const properties = new WeakMap<object, string>();

  // Field by field: the engine's params may carry payload values.
  const diagnostic = ({
    instancePath,
    keyword,
    rule,
    property,
    expected,
    limit,
    category: given,
  }: Issue): ValidationDiagnostic<V> & DivergenceDiagnostic => {
    const category = given ?? categorize(keyword, instancePath);
    const found = {
      instancePath,
      keyword,
      ...(keyword === "required" && property !== undefined && { missingProperty: property }),
      ...(expected !== undefined && { expected }),
      ...(limit !== undefined && { limit }),
      category,
      code: codes[category],
      ...(rule !== undefined && { rule: rule.id }),
    };
    if (property !== undefined) properties.set(found, property);
    return found;
  };

  const warning = ({ instancePath, keyword, rule }: BrokenRule): SpecificationDivergenceWarning => {
    const { document, section } = rule.source;
    const category = categorize(keyword, instancePath);
    return {
      rule: rule.id,
      instancePath,
      keyword,
      category,
      source: { document, section },
    };
  };

  const structural = (options as StructuralOptions)[STRUCTURAL_CHECK];

  /**
   * Issues of the normative schema, else of a registered action, for `kind`; of
   * the binding check instead, for a binding without schemas (ADR 0020).
   */
  function normativeIssues(
    action: string,
    kind: PayloadKind<V>,
    payload: unknown,
    requester: PayloadTarget["requester"] | undefined,
  ): readonly Issue[] {
    if (structural !== undefined) {
      // A binding offer is of 1.6, whose kinds are a request and a response.
      return bindingIssues(structural, action, kind as PayloadTarget["kind"], payload, requester);
    }
    const table: Readonly<Record<string, object>> = schemas[kind];
    // Own keys only: `toString` or `__proto__` is an unknown action, not a schema.
    const validator = Object.hasOwn(table, action)
      ? compiler.compile(table[action])
      : kind === "send"
        ? undefined
        : extensions.actions.get(action)?.[kind as CallKind];
    return validator === undefined
      ? [{ instancePath: "", keyword: "action" }]
      : issuesAt(validator, payload, "");
  }

  /** Rules the payload breaks, once it is normative; an extension action has none. */
  const brokenRules = (action: string, kind: PayloadKind<V>, payload: unknown): BrokenRules =>
    Object.hasOwn(schemas[kind], action) ? checkRules(action, kind, payload) : NO_BROKEN_RULE;

  /**
   * Issues of the rules that block, then of the DataTransfer and CustomData
   * registries, once the payload is normative. They share one `maxIssues`
   * budget, in that order, DataTransfer data first; the list ends with one
   * `maxIssues` issue when any issue was dropped. `decoded` holds the valid
   * value of a DataTransfer `data` that its registration decodes.
   */
  function strictChecks(
    action: string,
    kind: PayloadKind<V>,
    payload: unknown,
    context: ValidationContext | undefined,
    blocking: BrokenRules,
  ): {
    readonly issues: readonly Issue[];
    readonly decoded?: DecodedData | undefined;
  } {
    let decoded: DecodedData | undefined;
    const issues: Issue[] = [...blocking.issues];
    let { dropped } = blocking;
    const message = payload as {
      vendorId?: string;
      messageId?: string;
      data?: unknown;
      status?: unknown;
    };
    const keys = kind === "request" ? message : context?.dataTransfer;
    if (
      !dropped &&
      version === "1.6" &&
      action === "DataTransfer" &&
      kind === "response" &&
      message.status === "UnknownVendorId" &&
      Object.hasOwn(message, "data")
    ) {
      // OCPP 1.6 core §4.3: with UnknownVendor the data element SHALL not be present.
      // Refused without a registry, and never checked against one nor decoded.
      dropped = appendWithin(issues, [{ instancePath: "/data", keyword: "not" }], maxIssues);
    } else if (
      // No registry: no DataTransfer to check. OCPP 1.2 always takes this way, where
      // the action may be an extension one, whose payload need not be an object.
      !dropped &&
      action === "DataTransfer" &&
      extensions.dataTransfer.size > 0 &&
      keys !== undefined &&
      kind !== "send"
    ) {
      const registered = extensions.dataTransfer.get(
        dataTransferKey(keys.vendorId!, keys.messageId),
      );
      const validator = registered?.[kind as CallKind];
      if (validator !== undefined && Object.hasOwn(message, "data")) {
        const result: CheckedData =
          registered?.json === true
            ? decodeJsonData(validator, message.data, "/data", maxDepth)
            : { issues: issuesAt(validator, message.data, "/data") };
        dropped = appendWithin(issues, result.issues, maxIssues);
        decoded = result.decoded;
      } else if (
        validator !== undefined &&
        registered?.required?.[kind as CallKind] === true &&
        // OCPP 1.6 core §4.3: data SHALL not be present with UnknownVendor, and is
        // a vendor agreement with Accepted or Rejected only. 2.0.1 and 2.1 P01.FR.07
        // and P02.FR.08 (SHALL) keep the agreement and are silent on the other
        // statuses; 1.5 follows 1.6. Both: implementation policy.
        (kind === "request" || isDataAgreed(message.status))
      ) {
        // The engine's `required` diagnostic: at the object missing the property.
        dropped = appendWithin(
          issues,
          [{ instancePath: "", keyword: "required", property: "data" }],
          maxIssues,
        );
      }
    }
    if (!dropped && extensions.customData.size > 0) {
      const remaining = maxIssues - issues.length;
      dropped = appendWithin(
        issues,
        customDataIssues(payload, extensions.customData, maxDepth, remaining),
        maxIssues,
      );
    }
    return {
      issues: dropped ? [...issues, MAX_ISSUES_ISSUE] : issues,
      decoded,
    };
  }

  const isKind = (kind: string): kind is PayloadKind<V> =>
    kind === "request" || kind === "response" || (kind === "send" && version === "2.1");

  function validate(
    action: string,
    kind: string,
    payload: unknown,
    context?: ValidationContext,
    requester?: PayloadTarget["requester"],
  ): Checked<V, void> {
    if (typeof action !== "string") {
      throw new TypeError(`Action must be a string, got ${typeof action}`);
    }
    if (!isKind(kind)) {
      throw new TypeError(`OCPP ${version} has no ${JSON.stringify(kind)} payload kind`);
    }
    checkContext(context);
    const normative = normativeIssues(action, kind, payload, requester);
    const isNormative = normative.length === 0;
    const broken = isNormative ? brokenRules(action, kind, payload) : NO_BROKEN_RULE;
    const blocking = level === "block" ? broken : NO_BROKEN_RULE;
    const { issues, decoded } = isNormative
      ? strictChecks(action, kind, payload, context, blocking)
      : { issues: normative };
    const diagnostics = issues.map(diagnostic);
    const [first] = diagnostics;
    if (first === undefined) {
      const warnings = broken.issues.map(warning);
      return {
        ok: true,
        value: undefined,
        ...(warnings.length > 0 && { warnings }),
        ...decoded,
      };
    }
    return {
      ok: false,
      error: { version, action, kind, code: first.code, diagnostics },
    };
  }

  function safeParse(
    action: string,
    kind: string,
    payload: unknown,
    context?: ValidationContext,
  ): Checked<V, unknown> {
    const result = validate(action, kind, payload, context);
    return result.ok ? { ...result, value: payload } : result;
  }

  function parse(action: string, kind: string, payload: unknown, context?: ValidationContext) {
    const result = validate(action, kind, payload, context);
    if (!result.ok) {
      throw new ValidationError(result.error);
    }
    return payload;
  }

  // Given to the internal sink only: the validator does not carry it.
  const lookup: PropertyLookup = (found) => properties.get(found);
  (options as PropertyLookupSink)[PROPERTY_LOOKUP]?.(lookup);
  // The overloads only narrow the payload type; one implementation serves them all.
  return Object.freeze({ version, validate, safeParse, parse }) as Validator<V, X>;
}

const bindingCategories: readonly unknown[] = [
  "structure",
  "occurrence",
  "type",
  "value",
  "unknown-action",
] satisfies BindingDiagnostic["category"][];

/**
 * The issue of what `check` returns for a payload, none when it is valid. A
 * binding check has no fallback: what it throws is thrown, and a return that is
 * neither `undefined` nor a diagnostic is a `TypeError` (ADR 0020). Only the
 * fields of a diagnostic are kept, so nothing else the check gives reaches an event.
 */
function bindingIssues(
  check: BindingCheck,
  action: string,
  kind: PayloadTarget["kind"],
  payload: unknown,
  requester: PayloadTarget["requester"] | undefined,
): readonly Issue[] {
  if (requester !== "station" && requester !== "csms") {
    throw new TypeError("A binding check needs the role that sent the CALL");
  }
  // The payload is the engine's own, decoded from what the peer reads: frozen, it
  // is the one the check saw.
  const found: unknown = check(deepFreeze({ action, kind, requester }), deepFreeze(payload));
  if (found === undefined) return [];
  const { instancePath, keyword, category } = (found ?? {}) as Partial<BindingDiagnostic>;
  if (
    typeof found !== "object" ||
    typeof instancePath !== "string" ||
    !(instancePath === "" || instancePath.startsWith("/")) ||
    typeof keyword !== "string" ||
    keyword === "" ||
    !bindingCategories.includes(category)
  ) {
    throw new TypeError("A binding check returned a malformed diagnostic");
  }
  return [
    {
      instancePath,
      keyword,
      category: category as BindingDiagnostic["category"],
    },
  ];
}

/** A malformed context is a programmer error, whatever the action. */
function checkContext(context: unknown): void {
  if (context === undefined) {
    return;
  }
  const keys = (context as { dataTransfer?: unknown } | null)?.dataTransfer;
  const { vendorId, messageId } = (keys ?? {}) as Record<string, unknown>;
  if (
    typeof context !== "object" ||
    context === null ||
    (keys !== undefined &&
      (typeof vendorId !== "string" || !(messageId === undefined || typeof messageId === "string")))
  ) {
    throw new TypeError("Validation context dataTransfer needs a string vendorId and messageId");
  }
}
