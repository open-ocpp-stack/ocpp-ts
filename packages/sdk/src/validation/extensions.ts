// Extension registries: vendor actions, DataTransfer data and CustomData schemas.
import type { SchemaCompiler, SchemaIssue, SchemaValidator } from "../json-schema/index.js";
import { deepFreeze } from "../model/deep-freeze.js";
import { actionCatalog } from "../model/index.js";
import type { ActionRole, Role, Version } from "../model/index.js";
import type { JsonSchemaDocument } from "./schemas.js";

/** A direction an extension action may travel in, as a CALL. */
export interface ExtensionRoute {
  readonly sender: ActionRole;
  readonly receiver: ActionRole;
}

/**
 * An action outside the version's catalog, carried by CALL frames. `~types`
 * exists in the type only: it carries the payload types `safeParse` returns.
 */
export interface ActionDescriptor<Name extends string = string, Req = unknown, Res = unknown> {
  readonly action: Name;
  readonly request: JsonSchemaDocument;
  readonly response: JsonSchemaDocument;
  /** At least one route: an action with none could never travel. */
  readonly routes: readonly [ExtensionRoute, ...ExtensionRoute[]];
  readonly "~types"?: { readonly request: Req; readonly response: Res };
}

/**
 * Schemas of the `data` of the DataTransfer messages with this `vendorId` and
 * `messageId` (an absent `messageId` matches an absent one only).
 */
export interface DataTransferDescriptor<Data = unknown, ResponseData = unknown> {
  readonly vendorId: string;
  readonly messageId?: string;
  readonly request?: JsonSchemaDocument;
  readonly response?: JsonSchemaDocument;
  /**
   * Whether a message of a kind with a registered schema must carry `data`:
   * its absence then fails like a missing required property. `true` stands for
   * both kinds, the object form selects them. A response must carry it only
   * with the status `Accepted` or `Rejected`: OCPP 1.6 core §4.3 says the data
   * element SHALL not be present with `UnknownVendor`, and leaves it to the
   * vendor agreement with `Accepted` or `Rejected` only. A 1.6 `UnknownVendorId`
   * response that carries `data` fails whatever this says.
   */
  readonly required?: boolean | { readonly request?: boolean; readonly response?: boolean };
  readonly "~types"?: { readonly request: Data; readonly response: ResponseData };
}

/**
 * A DataTransfer registration whose `data` is a JSON text, OCPP 1.6 only. The
 * schemas apply to the decoded value, which a success returns as `decodedData`;
 * the payload keeps the text. `data` that is not JSON fails with the keyword
 * `dataEncoding`.
 */
export interface EncodedDataTransferDescriptor<
  Data = unknown,
  ResponseData = unknown,
> extends DataTransferDescriptor<Data, ResponseData> {
  readonly dataEncoding: "json";
}

/** Schema of every `customData` object whose `vendorId` is this one (OCPP 2.x). */
export interface CustomDataDescriptor<T = unknown> {
  readonly vendorId: string;
  readonly schema: JsonSchemaDocument;
  readonly "~types"?: { readonly customData: T };
}

// A list, never "not 1.x": a version absent from it has no CustomData.
const customDataVersions = Object.freeze(["2.0.1", "2.1"] as const satisfies readonly Version[]);
type CustomDataVersion = (typeof customDataVersions)[number];

// The versions without `dataEncoding`: a list, like the one above, never "not 1.6".
type PlainDataVersion = "1.2" | "1.5" | "2.0.1" | "2.1";
/** A registration that does not opt in to decoding. */
type PlainDataTransferDescriptor = DataTransferDescriptor & { readonly dataEncoding?: undefined };

// Refuses exactly 1.2, and `dataEncoding` where V cannot be 1.6. The inner conditional,
// with its tuples, is load-bearing: without it, a generic V does not take the list and an
// `any` V is refused; without its tuples, the registries of no known version, or of
// several, do not go to one version's validator.
type DataTransferRegistry<V extends Version> = ([unknown] extends [V] ? Version : V) extends "1.2"
  ? never
  : ([unknown] extends [V] ? Version : V) extends PlainDataVersion
    ? readonly PlainDataTransferDescriptor[]
    : readonly (DataTransferDescriptor | EncodedDataTransferDescriptor)[];
type AnyDataTransferDescriptor = PlainDataTransferDescriptor | EncodedDataTransferDescriptor;

/**
 * Extension registries of one validator. Every schema must declare `$schema`
 * and stay inside the subset the vendored schemas use. `createValidator`
 * refuses a registry the version has no use for, even an empty one: OCPP 1.2
 * has no DataTransfer, and no version before 2.0.1 has CustomData.
 */
export interface ValidationExtensions<
  V extends Version = Version,
  A extends ActionDescriptor = ActionDescriptor,
> {
  readonly actions?: readonly A[];
  /**
   * Refused when the version is exactly 1.2. The type takes it when the version
   * is not known, generic or one of several: `createValidator` then throws on 1.2.
   * An {@link EncodedDataTransferDescriptor} is refused likewise on every version but 1.6.
   */
  readonly dataTransfer?: DataTransferRegistry<V>;
  readonly customData?: V extends CustomDataVersion ? readonly CustomDataDescriptor[] : never;
}

/** Keys of the DataTransfer response being validated, which carries none itself. */
export interface ValidationContext {
  readonly dataTransfer?: { readonly vendorId: string; readonly messageId?: string };
}

type Descriptor = Readonly<Record<string, unknown>>;

/** Every {@link ActionRole}, typed so that any value can be looked up. */
export const roles: readonly unknown[] = [
  "station",
  "csms",
  "local-controller",
] satisfies ActionRole[];
const isObject = (value: unknown): value is Descriptor =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const name = (value: unknown) => JSON.stringify(value);

/** Throws a `TypeError` when `condition` does not hold. */
export function expect(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new TypeError(message);
  }
}

/** Checks the shape of `fields` in `descriptor`, which it neither copies nor freezes. */
export function checkFields(
  label: string,
  descriptor: unknown,
  fields: Record<string, string>,
): void {
  expect(isObject(descriptor), `${label} must be an object`);
  for (const [field, kind] of Object.entries(fields)) {
    const value = descriptor[field];
    const optional = kind.endsWith("?");
    const type = kind.replace("?", "");
    const ok =
      (optional && value === undefined) ||
      (type === "schema" ? isObject(value) : typeof value === type);
    expect(ok, `${label} ${field} must be ${type === "schema" ? "a schema" : `a ${type}`}`);
  }
}

/** A frozen deep copy of `descriptor`, which must be checked already. */
function freezeCopy<T>(label: string, descriptor: unknown): T {
  try {
    return deepFreeze(structuredClone(descriptor)) as T;
  } catch (error) {
    throw new TypeError(`${label} must be plain JSON data`, { cause: error });
  }
}

/** A frozen deep copy of `descriptor`, after checking the shape of `fields`. */
function snapshot<T>(label: string, descriptor: unknown, fields: Record<string, string>): T {
  checkFields(label, descriptor, fields);
  return freezeCopy(label, descriptor);
}

/**
 * Checks the shape of an extension action and returns it as is: no copy, no
 * freeze. The authorization path, which reads only names and routes, uses it.
 */
export function checkAction(descriptor: unknown): ActionDescriptor {
  const { routes } = descriptor as { routes?: unknown };
  expect(
    Array.isArray(routes) &&
      routes.length > 0 &&
      routes.every(
        (route: unknown) =>
          isObject(route) && roles.includes(route["sender"]) && roles.includes(route["receiver"]),
      ),
    `Extension action ${name((descriptor as Descriptor).action)} routes must be a non-empty list of sender/receiver role pairs`,
  );
  checkFields("Extension action", descriptor, {
    action: "string",
    request: "schema",
    response: "schema",
  });
  return descriptor as ActionDescriptor;
}

/** Checks and freezes an extension action. */
export function defineAction<const Name extends string, Req = unknown, Res = unknown>(
  descriptor: Omit<ActionDescriptor<Name, Req, Res>, "~types">,
): ActionDescriptor<Name, Req, Res> {
  return freezeCopy("Extension action", checkAction(descriptor));
}

/**
 * Checks and freezes a DataTransfer registration. `dataEncoding: "json"` makes
 * a validator decode `data` before its schema applies, on OCPP 1.6 only.
 */
export function defineDataTransfer<Data = unknown, ResponseData = unknown>(
  descriptor: Omit<EncodedDataTransferDescriptor<Data, ResponseData>, "~types">,
): EncodedDataTransferDescriptor<Data, ResponseData>;
export function defineDataTransfer<Data = unknown, ResponseData = unknown>(
  descriptor: Omit<DataTransferDescriptor<Data, ResponseData>, "~types"> & {
    readonly dataEncoding?: undefined;
  },
): DataTransferDescriptor<Data, ResponseData>;
export function defineDataTransfer(
  descriptor: Omit<AnyDataTransferDescriptor, "~types">,
): AnyDataTransferDescriptor {
  const label = "DataTransfer registration";
  checkFields(label, descriptor, {
    vendorId: "string",
    messageId: "string?",
    request: "schema?",
    response: "schema?",
  });
  // Checked on the frozen copy, which read each getter once: the value checked is the one kept.
  const registration = freezeCopy<AnyDataTransferDescriptor>(label, descriptor);
  const { required, dataEncoding } = registration;
  expect(
    required === undefined ||
      typeof required === "boolean" ||
      (isObject(required) &&
        // A Boolean, Map or Date object has no own key and would require nothing.
        Object.getPrototypeOf(required) === Object.prototype &&
        Object.entries(required).every(
          ([kind, flag]) =>
            (kind === "request" || kind === "response") &&
            (flag === undefined || typeof flag === "boolean"),
        )),
    `${label} required must be a boolean or an object of request and response booleans`,
  );
  expect(
    dataEncoding === undefined || dataEncoding === "json",
    'DataTransfer registration dataEncoding must be "json"',
  );
  return registration;
}

/** Checks and freezes a CustomData registration; OCPP 2.x validators only. */
export function defineCustomData<T = unknown>(
  descriptor: Omit<CustomDataDescriptor<T>, "~types">,
): CustomDataDescriptor<T> {
  return snapshot("CustomData registration", descriptor, { vendorId: "string", schema: "schema" });
}

function listOf<T>(registries: object | undefined, key: string, define: (x: never) => T): T[] {
  const list: unknown = registries === undefined ? undefined : (registries as Descriptor)[key];
  if (list === undefined) {
    return [];
  }
  expect(Array.isArray(list), `Extension registry ${key} must be an array`);
  return list.map((descriptor) => define(descriptor as never));
}

const hasDataTransfer = (version: Version) => Object.hasOwn(actionCatalog[version], "DataTransfer");
const hasCustomData = (version: Version) =>
  (customDataVersions as readonly Version[]).includes(version);

/**
 * Registered actions of `version` by name: catalog names and duplicates are
 * refused. `define` checks each descriptor: {@link defineAction} snapshots it,
 * {@link checkAction} returns it as is.
 */
export function registeredActions(
  version: Version,
  extensions: object | undefined,
  define: (descriptor: never) => ActionDescriptor,
): ReadonlyMap<string, ActionDescriptor> {
  const actions = new Map<string, ActionDescriptor>();
  for (const descriptor of listOf(extensions, "actions", define)) {
    const { action } = descriptor;
    expect(
      !Object.hasOwn(actionCatalog[version], action),
      `Extension action ${name(action)} is an OCPP ${version} action`,
    );
    expect(!actions.has(action), `Extension action ${name(action)} is registered twice`);
    actions.set(action, descriptor);
  }
  return actions;
}

/** Map key of a DataTransfer registration. */
export const dataTransferKey = (vendorId: string, messageId: string | undefined) =>
  JSON.stringify([vendorId, messageId ?? null]);

type Validators = { readonly request?: SchemaValidator; readonly response?: SchemaValidator };
/**
 * A DataTransfer registration compiled; `required` lists the kinds whose `data`
 * must be present, `json` is there only when `data` is decoded.
 */
type DataTransferValidators = Validators & {
  readonly required?: { readonly request?: true; readonly response?: true };
  readonly json?: true;
};

/** The kinds whose `data` a registration's `required` asks for, if any. */
function requiredKinds(required: DataTransferDescriptor["required"]) {
  const request = required === true || (typeof required === "object" && required.request === true);
  const response =
    required === true || (typeof required === "object" && required.response === true);
  return request || response
    ? { ...(request && { request: true as const }), ...(response && { response: true as const }) }
    : undefined;
}

/** Registries of one validator, every schema compiled. */
export interface CompiledExtensions {
  readonly actions: ReadonlyMap<string, Validators>;
  readonly dataTransfer: ReadonlyMap<string, DataTransferValidators>;
  readonly customData: ReadonlyMap<string, SchemaValidator>;
}

/**
 * Snapshots, checks and compiles the registries of a `version` validator.
 *
 * @throws TypeError on a malformed or duplicate registration, a catalog
 * action name, a registry the version has no use for (DataTransfer in OCPP
 * 1.2, CustomData before 2.0.1), `dataEncoding` on another version than 1.6,
 * or a schema the engine refuses.
 */
export function compileExtensions(
  version: Version,
  compiler: SchemaCompiler,
  extensions: object | undefined,
): CompiledExtensions {
  const compile = (label: string, schema: JsonSchemaDocument | undefined) => {
    try {
      return schema === undefined ? undefined : compiler.compile(schema);
    } catch (error) {
      throw new TypeError(`${label} schema: ${(error as Error).message}`, { cause: error });
    }
  };
  const both = (
    label: string,
    descriptor: { request?: JsonSchemaDocument; response?: JsonSchemaDocument },
  ) => {
    const request = compile(`${label} request`, descriptor.request);
    const response = compile(`${label} response`, descriptor.response);
    return { ...(request && { request }), ...(response && { response }) };
  };

  // Even an empty registry is refused where the version has no use for it.
  const given = (key: keyof ValidationExtensions) =>
    (extensions as Descriptor | undefined)?.[key] !== undefined;

  const actions = new Map<string, Validators>();
  for (const [action, descriptor] of registeredActions(version, extensions, defineAction)) {
    actions.set(action, both(`Extension action ${name(action)}`, descriptor));
  }

  const dataTransfer = new Map<string, DataTransferValidators>();
  expect(!given("dataTransfer") || hasDataTransfer(version), `OCPP ${version} has no DataTransfer`);
  const define: (descriptor: never) => AnyDataTransferDescriptor = defineDataTransfer;
  for (const descriptor of listOf(extensions, "dataTransfer", define)) {
    const { vendorId, messageId } = descriptor;
    const json = descriptor.dataEncoding === "json";
    const label =
      `DataTransfer vendorId ${name(vendorId)}` +
      (messageId === undefined ? " without messageId" : ` messageId ${name(messageId)}`);
    const key = dataTransferKey(vendorId, messageId);
    expect(!dataTransfer.has(key), `${label} is registered twice`);
    expect(
      !json || version === "1.6",
      `${label} dataEncoding is for OCPP 1.6, not OCPP ${version}`,
    );
    const required = requiredKinds(descriptor.required);
    dataTransfer.set(key, {
      ...both(label, descriptor),
      ...(required && { required }),
      ...(json && { json: true as const }),
    });
  }

  const customData = new Map<string, SchemaValidator>();
  expect(!given("customData") || hasCustomData(version), `OCPP ${version} has no CustomData`);
  for (const { vendorId, schema } of listOf(extensions, "customData", defineCustomData)) {
    const label = `CustomData vendorId ${name(vendorId)}`;
    expect(!customData.has(vendorId), `${label} is registered twice`);
    customData.set(vendorId, compile(label, schema) as SchemaValidator);
  }

  return Object.freeze({ actions, dataTransfer, customData });
}

/** Where and which rule; of the engine's params, only the name below is copied. */
export interface ExtensionIssue {
  readonly instancePath: string;
  readonly keyword: string;
  /**
   * The property a `required` issue misses or an `additionalProperties` one has
   * too many. The diagnostic has the first as `missingProperty`; the peer chooses
   * the second, and no diagnostic shows it.
   */
  readonly property?: string;
  /** The schema's type name of a `type` issue, or format name of a `format` one. */
  readonly expected?: string;
  /** The schema's bound of a size or range issue, or the step of a `multipleOf` one. */
  readonly limit?: number;
  /** Given by a binding check; else the category of `keyword`. */
  readonly category?: BindingDiagnostic["category"];
}

/** The name of the property a structural issue of the engine is about. */
const propertyOf = ({ keyword, params }: SchemaIssue): string | undefined => {
  const name =
    keyword === "required"
      ? params["missingProperty"]
      : keyword === "additionalProperties"
        ? params["additionalProperty"]
        : undefined;
  return typeof name === "string" ? name : undefined;
};

/** The keywords whose issue gives the schema's value as `limit`. */
const LIMIT_KEYWORDS: readonly string[] = [
  "maxLength",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
];

/**
 * The schema's value an issue of the engine names, as `expected` or `limit`: the
 * schema writes it, never the peer, so it reveals nothing of the payload.
 */
const constraintOf = ({ keyword, params }: SchemaIssue): { expected?: string; limit?: number } => {
  const value =
    keyword === "type"
      ? params["type"]
      : keyword === "format"
        ? params["format"]
        : keyword === "multipleOf"
          ? params["multipleOf"]
          : LIMIT_KEYWORDS.includes(keyword)
            ? params["limit"]
            : undefined;
  return typeof value === "string"
    ? { expected: value }
    : typeof value === "number"
      ? { limit: value }
      : {};
};

const escapePointer = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");

/** Issues of `validator` on `instance`, located under `prefix`. */
export function issuesAt(
  validator: SchemaValidator,
  instance: unknown,
  prefix: string,
): ExtensionIssue[] {
  const result = validator(instance);
  return result.ok
    ? []
    : result.error.map((issue) => {
        const property = propertyOf(issue);
        return {
          instancePath: prefix + issue.instancePath,
          keyword: issue.keyword,
          ...(property !== undefined && { property }),
          ...constraintOf(issue),
        };
      });
}

/**
 * Pointer under `path` of the first object or array of `value` nested deeper
 * than `maxDepth`, the value being level 0. A loop, not a recursion: no depth
 * exhausts the call stack.
 */
function pointerBeyond(value: unknown, path: string, maxDepth: number): string | undefined {
  const isNested = (node: unknown): node is object => typeof node === "object" && node !== null;
  const queue = isNested(value) ? [{ node: value, path, depth: 0 }] : [];
  // Entries pushed during the loop are visited too.
  for (const { node, path: at, depth } of queue) {
    if (depth > maxDepth) {
      return at;
    }
    for (const [key, child] of Object.entries(node) as [string, unknown][]) {
      if (isNested(child)) {
        queue.push({ node: child, path: `${at}/${escapePointer(key)}`, depth: depth + 1 });
      }
    }
  }
  return undefined;
}

/** Member of the result of a DataTransfer whose `data` was decoded. */
export interface DecodedData {
  readonly decodedData: unknown;
}

/** Outcome of checking one `data`; `decoded` only for a valid one that was decoded. */
export interface CheckedData {
  readonly issues: readonly ExtensionIssue[];
  readonly decoded?: DecodedData;
}

/**
 * Decodes the JSON text `data` like the codec does, then validates the decoded
 * value: its schema, then the bound `maxDepth` on the areas the schema does not
 * describe. The issues are located under `prefix`; none carries a value.
 */
export function decodeJsonData(
  validator: SchemaValidator,
  data: unknown,
  prefix: string,
  maxDepth: number,
): CheckedData {
  let value: unknown;
  try {
    value = JSON.parse(data as string);
  } catch {
    return { issues: [{ instancePath: prefix, keyword: "dataEncoding" }] };
  }
  const issues = issuesAt(validator, value, prefix);
  if (issues.length > 0) {
    return { issues };
  }
  const beyond = pointerBeyond(value, prefix, maxDepth);
  return beyond === undefined
    ? { issues, decoded: { decodedData: value } }
    : { issues: [{ instancePath: beyond, keyword: "maxDepth" }] };
}

/**
 * The {@link ExtensionIssue.property} of a diagnostic of one validator, which
 * keeps it off the diagnostic itself. Undefined for a copy of a diagnostic.
 */
export type PropertyLookup = (diagnostic: object) => string | undefined;

/**
 * Key of an internal option of `createValidator`, not in its public type: a
 * function that receives the {@link PropertyLookup} of the validator. The
 * validator itself carries no lookup, so no holder of it and of an event finds
 * the name a peer chose.
 */
export const PROPERTY_LOOKUP = Symbol("propertyLookup");

/**
 * Internal option of `createValidator`: the structural check of a binding that
 * has no JSON schemas (ADR 0020), which takes the place of the schema engine.
 */
export const STRUCTURAL_CHECK = Symbol("structuralCheck");

/** The message a payload is checked as: of `action`, its CALL sent by `requester`. */
export interface PayloadTarget {
  readonly action: string;
  readonly kind: "request" | "response";
  /** The role that sent the CALL: for a response, the original requester. */
  readonly requester: Role;
}

/** What a binding check refuses: where and which constraint, never a value. */
export interface BindingDiagnostic {
  /** RFC 6901 JSON Pointer into the payload, `""` for the root. */
  readonly instancePath: string;
  /** The binding's own name of the broken constraint, as `minOccurs`. */
  readonly keyword: string;
  readonly category: "structure" | "occurrence" | "type" | "value" | "unknown-action";
}

/**
 * The structural check of a binding: `undefined` when `payload` is valid, else
 * the first constraint it breaks. Must not throw.
 */
export type BindingCheck = (
  target: PayloadTarget,
  payload: unknown,
) => BindingDiagnostic | undefined;

/**
 * The internal option {@link STRUCTURAL_CHECK} names. A validator created with
 * it takes the requester of the CALL as a fifth argument of `validate`, which
 * only the engine passes.
 */
export interface StructuralOptions {
  readonly [STRUCTURAL_CHECK]?: BindingCheck;
}

/** The internal option that {@link PROPERTY_LOOKUP} names. */
export interface PropertyLookupSink {
  readonly [PROPERTY_LOOKUP]?: (lookup: PropertyLookup) => void;
}

/**
 * `options` with a {@link PROPERTY_LOOKUP} sink, and the lookup of the
 * validator `createValidator` then creates from them; until then, it finds none.
 */
export function withPropertyLookup<O extends object>(
  options: O,
): readonly [O & PropertyLookupSink, PropertyLookup] {
  let received: PropertyLookup = () => undefined;
  const sink = (lookup: PropertyLookup) => {
    received = lookup;
  };
  return [{ ...options, [PROPERTY_LOOKUP]: sink }, (diagnostic) => received(diagnostic)];
}

/**
 * Copies of `diagnostics`, each with the property `lookup` finds for it, if any:
 * the one a `required` diagnostic misses or an `additionalProperties` one has
 * too many.
 */
export const withNamedProperties = <T extends object>(
  lookup: PropertyLookup,
  diagnostics: readonly T[],
) =>
  diagnostics.map((diagnostic): T & { readonly property?: string } => {
    const property = lookup(diagnostic);
    return { ...diagnostic, ...(property !== undefined && { property }) };
  });

/** The engine's issue for dropped issues: one `maxIssues` issue at the root. */
export const MAX_ISSUES_ISSUE: ExtensionIssue = Object.freeze({
  instancePath: "",
  keyword: "maxIssues",
});

/**
 * Appends `found` to `issues` while `issues` holds fewer than `budget`. A
 * validator's own `maxIssues` issue is dropped too: the caller ends the list
 * with one {@link MAX_ISSUES_ISSUE} instead. Returns whether anything was dropped.
 */
export function appendWithin<T extends ExtensionIssue>(
  issues: T[],
  found: readonly T[],
  budget: number,
): boolean {
  let dropped = false;
  for (const issue of found) {
    if (issue.keyword === "maxIssues" || issues.length >= budget) {
      dropped = true;
    } else {
      issues.push(issue);
    }
  }
  return dropped;
}

/**
 * Validates every object under a `customData` property whose `vendorId` is
 * registered. The walk stops at `maxDepth` like the engine: a deeper object or
 * array is reported, not descended into.
 *
 * At most `budget` issues are kept, the remainder of the validator's
 * `maxIssues` shared by all registries. Once an issue is dropped, the walk
 * stops, runs no further validator, and the list ends with one
 * {@link MAX_ISSUES_ISSUE}.
 */
export function customDataIssues(
  payload: unknown,
  registry: ReadonlyMap<string, SchemaValidator>,
  maxDepth: number,
  budget: number,
): ExtensionIssue[] {
  const issues: ExtensionIssue[] = [];
  let dropped = false;
  const visit = (node: unknown, path: string, depth: number): void => {
    if (dropped || typeof node !== "object" || node === null) {
      return;
    }
    if (depth > maxDepth) {
      dropped ||= appendWithin(issues, [{ instancePath: path, keyword: "maxDepth" }], budget);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (dropped) {
        return;
      }
      const at = `${path}/${escapePointer(key)}`;
      const validator =
        key === "customData" && !Array.isArray(node) && isObject(child)
          ? registry.get(child["vendorId"] as string)
          : undefined;
      if (validator !== undefined) {
        dropped ||= appendWithin(issues, issuesAt(validator, child, at), budget);
      }
      visit(child, at, depth + 1);
    }
  };
  visit(payload, "", 0);
  return dropped ? [...issues, MAX_ISSUES_ISSUE] : issues;
}
