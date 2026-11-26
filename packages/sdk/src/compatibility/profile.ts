import { deepFreeze } from "../model/deep-freeze.js";
import { actionCatalog } from "../model/index.js";
import type { ActionRole, CallAction, ProtocolProfile, Version } from "../model/index.js";
import { isPropertyName, parsePath } from "./path.js";
import { isProtected } from "./protected.js";

/**
 * What a session does with the rules of its offer, on a payload that strict
 * validation refuses. `strict`, the default, runs none. `audit` reports what each
 * rule would do, and the payload stays refused. `apply` takes what the rules make
 * of the payload in its place, if that is valid.
 */
export type CompatibilityMode = "strict" | "audit" | "apply";

/** Payloads a rule is for: the CALLs this side receives, or the responses to its own. */
export type CompatibilityDirection = "incoming-request" | "incoming-response";

// Object type aliases that this module does not export: the declarations of a
// consumer spell them out. They could name neither an interface nor an alias
// that the entry point does not give.
type RuleScope<Action extends string> = {
  /** Names the rule in events; unique in its profile. */
  readonly id: string;
  /** CALL action of every version of the profile. A SEND payload has no rules. */
  readonly action: Action;
  /** Why the deviation is accepted, such as the document that shows it. */
  readonly reason: string;
};

type PayloadRuleScope<Action extends string> = RuleScope<Action> & {
  readonly direction: CompatibilityDirection;
  /**
   * The property: an RFC 6901 JSON Pointer from the payload, where the token
   * `*` stands for every item of a list. A name matches own properties of
   * objects only. The first and the last token are names. An empty token, a list
   * index (only digits, or `-`), `__proto__` and a pointer to the whole payload
   * are refused. So is a pointer on, above or into signed data: see
   * {@link defineCompatibilityProfile}.
   */
  readonly path: `/${string}`;
};

/**
 * Removes the property when its value is `null` and strict validation reported a
 * diagnostic at it. A `null` that the schema accepts, as in `data` of a 2.0.1
 * `DataTransfer`, stays. The validation that follows refuses the payload when
 * the property is required.
 */
type RemoveNullOptionalPropertyRule<Action extends string = string> = PayloadRuleScope<Action> & {
  readonly behavior: "remove-null-optional-property";
};

/**
 * Renames the property, when no object it would change has a property `to`. It
 * becomes the last one of its object. Only where strict validation reported a
 * diagnostic at or under the property, or a missing property or one too many
 * at its object.
 */
type RenamePropertyRule<Action extends string = string> = PayloadRuleScope<Action> & {
  readonly behavior: "rename-property";
  /**
   * The new name, as it is in the payload: neither a path nor escaped. What no
   * path can name is refused: an empty name, only digits, `-`, `*`, `__proto__`.
   * The new path, like the path, stays off signed data. One that is under the
   * property keeps its content.
   */
  readonly to: string;
};

/**
 * Accepts a CALLERROR whose description is longer than the 255 characters of
 * OCPP-J 2.x, in answer to a CALL of the action. It changes no payload.
 */
type AcceptLongErrorDescriptionRule<Action extends string = string> = RuleScope<Action> & {
  readonly direction: "incoming-response";
  readonly behavior: "accept-long-error-description";
};

type PayloadRule<Action extends string = string> =
  | RemoveNullOptionalPropertyRule<Action>
  | RenamePropertyRule<Action>;

/** A named deviation from the standard, on one action and direction. */
export type CompatibilityRule<Action extends string = string> =
  | PayloadRule<Action>
  | AcceptLongErrorDescriptionRule<Action>;

/**
 * The versions of a profile: those a session has. Rules for OCPP 1.2 and 1.5
 * wait for a session of these versions (M4).
 */
type ProfileVersion = ProtocolProfile["version"];

/**
 * The rules an application accepts for a kind of peer. The application chooses
 * the profile: nothing a peer says of itself selects one.
 */
export interface CompatibilityProfile<
  V extends ProfileVersion = ProfileVersion,
  Rule extends CompatibilityRule = CompatibilityRule,
> {
  readonly id: string;
  readonly appliesTo: { readonly versions: readonly [V, ...V[]] };
  /**
   * At least one rule. They run in this order, each on what the one before
   * left. So the order decides between two rules that meet on one property: the
   * first may remove, rename or add what the second looks for, or free the name
   * it renames to.
   */
  readonly rules: readonly [Rule, ...Rule[]];
}

type LongDescriptionVersion = "2.0.1" | "2.1";

/** CALL actions that every version of the union `V` has. */
type SharedCallAction<V extends Version> = {
  [A in CallAction<V, ActionRole>]: [V] extends [
    { [K in Version]: A extends CallAction<K, ActionRole> ? K : never }[Version],
  ]
    ? A
    : never;
}[CallAction<V, ActionRole>];

type RuleFor<V extends Version> = [V] extends [LongDescriptionVersion]
  ? CompatibilityRule<SharedCallAction<V>>
  : PayloadRule<SharedCallAction<V>>;

type Fields = Readonly<Record<string, unknown>>;

/** Fields of a rule besides those all the rules have, by behaviour. */
const behaviors: Readonly<Record<CompatibilityRule["behavior"], readonly string[]>> = {
  "remove-null-optional-property": ["path"],
  "rename-property": ["path", "to"],
  "accept-long-error-description": [],
};
const profileVersions: readonly unknown[] = ["1.6", "2.0.1", "2.1"] satisfies ProfileVersion[];
const longDescriptionVersions: readonly unknown[] = [
  "2.0.1",
  "2.1",
] satisfies LongDescriptionVersion[];
const directions: readonly unknown[] = [
  "incoming-request",
  "incoming-response",
] satisfies CompatibilityDirection[];

/**
 * The rules of a profile. Implementation policy: a profile names the deviations
 * of a kind of peer, a few at a time, and each rule walks the payload.
 */
const MAX_RULES = 64;

const quote = (value: unknown) => JSON.stringify(value);

function expect(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new TypeError(message);
  }
}

function fieldsOf(label: string, value: unknown): Fields {
  expect(
    typeof value === "object" && value !== null && !Array.isArray(value),
    `${label} must be an object`,
  );
  return value as Fields;
}

function checkText(label: string, value: unknown): asserts value is string {
  expect(typeof value === "string" && value !== "", `${label} must be a non-empty string`);
}

function checkKeys(label: string, fields: Fields, known: readonly string[]): void {
  for (const key of Object.keys(fields)) {
    expect(known.includes(key), `${label} has an unknown property ${quote(key)}`);
  }
}

function checkVersions(label: string, versions: readonly unknown[]): void {
  expect(versions.length > 0, `${label} versions must be a non-empty list of OCPP versions`);
  for (const [index, version] of versions.entries()) {
    expect(
      typeof version === "string" && Object.hasOwn(actionCatalog, version),
      `${label} versions has ${quote(version)}, which is not an OCPP version`,
    );
    expect(
      profileVersions.includes(version),
      `${label} versions has ${quote(version)}: compatibility rules are for OCPP 1.6, 2.0.1 and 2.1`,
    );
    expect(!versions.includes(version, index + 1), `${label} lists ${quote(version)} twice`);
  }
}

function checkAction(label: string, action: unknown, version: Version): void {
  const catalog: Readonly<Record<string, { readonly CALL: readonly unknown[] }>> =
    actionCatalog[version];
  expect(
    typeof action === "string" &&
      Object.hasOwn(catalog, action) &&
      (catalog[action]?.CALL.length ?? 0) > 0,
    `${label} action ${quote(action)} is not an OCPP ${version} CALL action`,
  );
}

function checkRule(rule: Fields, index: number, versions: readonly Version[]): void {
  const { id, action, direction, behavior, path, to, reason } = rule;
  checkText(`Compatibility rule at index ${index} id`, id);
  const label = `Compatibility rule ${quote(id)}`;
  expect(
    typeof behavior === "string" && Object.hasOwn(behaviors, behavior),
    `${label} behavior must be one of ${Object.keys(behaviors).join(", ")}`,
  );
  const extra = behaviors[behavior as CompatibilityRule["behavior"]];
  checkKeys(label, rule, ["id", "action", "direction", "behavior", "reason", ...extra]);
  checkText(`${label} reason`, reason);
  expect(
    directions.includes(direction),
    `${label} direction must be ${directions.map(quote).join(" or ")}`,
  );
  for (const version of versions) {
    checkAction(label, action, version);
  }
  if (behavior === "accept-long-error-description") {
    expect(
      direction === "incoming-response",
      `${label} direction must be "incoming-response": a CALLERROR answers a CALL`,
    );
    expect(
      versions.every((version) => longDescriptionVersions.includes(version)),
      `${label} is for OCPP 2.0.1 and 2.1 only`,
    );
    return;
  }
  const parsed = parsePath(path);
  expect(
    parsed !== undefined,
    `${label} path must be a JSON Pointer that starts and ends with a property name, with * for every item of a list`,
  );
  const renames = behavior === "rename-property";
  // A rename changes the path it leaves and the one it makes.
  const changed = [[...parsed.parents, parsed.property]];
  if (renames && typeof to === "string") changed.push([...parsed.parents, to]);
  expect(
    versions.every((version) =>
      changed.every((steps) => !isProtected(version, action as string, steps)),
    ),
    `${label} must not change signed data or what holds it`,
  );
  if (renames) {
    expect(
      isPropertyName(to) && to !== parsed.property,
      `${label} to must be another property name, neither only digits, "-" nor "*"`,
    );
  }
}

/**
 * Checks a profile and returns a deeply frozen copy of it.
 *
 * @throws TypeError when the profile is not plain data of the shape of
 * {@link CompatibilityProfile}, with no other property, or when it has no
 * version, OCPP 1.2 or 1.5 (no session has them: their rules wait for M4), no
 * rule, a version or a rule id twice, an action that is not a CALL action of
 * each version, a malformed path, a new name that no path can name or that the
 * property already has, or `accept-long-error-description` on a request or
 * before OCPP 2.0.1, or more than 64 rules. Also when a payload rule would
 * change signed data or what holds it, in a version of the profile: a path or a
 * new path on, above or into a signed property of the schemas
 * (`signedMeterValue`, the `signature` and `signingCertificate` of a firmware,
 * `signatureId`, `priceScheduleSignature`) or the `value` or `format` of a 1.6
 * SampledValue, or through any name with `signature`, `signed` or `signing`.
 */
export function defineCompatibilityProfile<const V extends ProfileVersion>(
  profile: CompatibilityProfile<V, RuleFor<NoInfer<V>>>,
): CompatibilityProfile<V, RuleFor<V>> {
  let copy: unknown;
  try {
    // Before the checks: a getter or a proxy is read once, and then never again.
    copy = structuredClone(profile);
  } catch (error) {
    throw new TypeError("Compatibility profile must be plain data", { cause: error });
  }
  const fields = fieldsOf("Compatibility profile", copy);
  const { id } = fields;
  checkText("Compatibility profile id", id);
  const label = `Compatibility profile ${quote(id)}`;
  checkKeys(label, fields, ["id", "appliesTo", "rules"]);
  const appliesTo = fieldsOf(`${label} appliesTo`, fields["appliesTo"]);
  checkKeys(`${label} appliesTo`, appliesTo, ["versions"]);
  // New lists: a clone keeps the holes and the extra properties of its source.
  const versions = listOf(appliesTo["versions"]) as Version[];
  checkVersions(`${label} appliesTo`, versions);
  const rules = listOf(fields["rules"]).map((rule, index) =>
    fieldsOf(`Compatibility rule at index ${index}`, rule),
  );
  expect(rules.length > 0, `${label} rules must be a non-empty list of rules`);
  expect(rules.length <= MAX_RULES, `${label} rules must be a list of at most ${MAX_RULES} rules`);
  const ids = new Set<unknown>();
  for (const [index, rule] of rules.entries()) {
    checkRule(rule, index, versions);
    expect(!ids.has(rule["id"]), `Compatibility rule ${quote(rule["id"])} is defined twice`);
    ids.add(rule["id"]);
  }
  return deepFreeze({
    id,
    appliesTo: { versions },
    rules,
  } as unknown as CompatibilityProfile<V, RuleFor<V>>);
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? Array.from(value) : []);
