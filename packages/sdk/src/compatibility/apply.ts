// Internal: selects the payload rules of a message and runs them.
import type { Version } from "../model/index.js";
import { parsePath } from "./path.js";
import type { RulePath } from "./path.js";
import { defineCompatibilityProfile } from "./profile.js";
import { holdsSignedName } from "./protected.js";
import type {
  CompatibilityDirection,
  CompatibilityMode,
  CompatibilityProfile,
  CompatibilityRule,
} from "./profile.js";

type PayloadRule = Exclude<CompatibilityRule, { behavior: "accept-long-error-description" }>;

/** A payload rule ready to run. `to` is absent when it removes a `null`. */
export interface CompiledRule {
  readonly id: string;
  readonly path: RulePath;
  readonly to: string | undefined;
}

/**
 * What became of a rule on one payload. It names no value and no property of
 * the payload. `matches` counts the objects changed, or to change in audit.
 */
type RuleOutcome =
  | {
      readonly rule: string;
      readonly status: "applied" | "would-apply";
      readonly matches: number;
    }
  | { readonly rule: string; readonly status: "skipped"; readonly reason: "no-match" }
  | {
      readonly rule: string;
      readonly status: "rejected";
      readonly reason: "signed-data" | "target-exists";
    };

export interface Normalization {
  /**
   * The payload as received. No rule changes it, but whoever changes in place
   * what `normalized` shares with it changes both.
   */
  readonly original: unknown;
  /**
   * The payload after the rules, in audit too: `original` itself when none changes
   * it, or else an object that shares with it all that no rule changed.
   */
  readonly normalized: unknown;
  /** One per rule, in their order. None when there are too many matches. */
  readonly outcomes: readonly RuleOutcome[];
  /**
   * The rules would change more than 256 objects: none is applied, `normalized`
   * is `original`.
   */
  readonly tooManyMatches?: true;
}

/**
 * The objects that the rules of a message may change, in apply and in audit.
 * Implementation policy: each one costs a copy of the objects above it.
 */
const MAX_MATCHES = 256;

type RuleSelector = (action: string, direction: CompatibilityDirection) => readonly CompiledRule[];

const NO_RULES: readonly CompiledRule[] = Object.freeze([]);

const compileRule = (rule: PayloadRule): CompiledRule => ({
  id: rule.id,
  // The profile was checked: the path parses.
  path: parsePath(rule.path) as RulePath,
  to: rule.behavior === "rename-property" ? rule.to : undefined,
});

/**
 * Compiles the payload rules of `profile` for a session of `version`, and
 * returns the function that gives those of one message. It works on a checked
 * copy of the profile. The frame-level rules are not part of it.
 *
 * @throws TypeError when the profile is malformed or does not list `version`.
 */
export function compileRules(profile: CompatibilityProfile, version: Version): RuleSelector {
  const { id, appliesTo, rules } = defineCompatibilityProfile(profile as never) as typeof profile;
  // No profile lists OCPP 1.2 or 1.5, which have sessions: they throw here.
  if (!(appliesTo.versions as readonly Version[]).includes(version)) {
    throw new TypeError(
      `Compatibility profile ${JSON.stringify(id)} does not apply to OCPP ${version}`,
    );
  }
  const key = (action: string, direction: CompatibilityDirection) => `${direction} ${action}`;
  const groups = new Map<string, CompiledRule[]>();
  for (const rule of rules) {
    if (rule.behavior !== "accept-long-error-description") {
      const name = key(rule.action, rule.direction);
      groups.set(name, [...(groups.get(name) ?? []), compileRule(rule)]);
    }
  }
  return (action, direction) => groups.get(key(action, direction)) ?? NO_RULES;
}

/** Where strict validation found the payload wrong: one of its diagnostics. */
export interface Diagnostic {
  /** RFC 6901 JSON Pointer to the node. */
  readonly instancePath: string;
  readonly keyword: string;
  /**
   * The property a `required` diagnostic misses, or an `additionalProperties`
   * one has too many. The public diagnostic does not carry it.
   */
  readonly property?: string;
}

/**
 * The diagnostics of a payload, indexed: the nodes at or above a diagnostic, and,
 * as `pointer/name`, the properties an object misses or has too many.
 */
interface Flags {
  readonly reached: ReadonlySet<string>;
  readonly missing: ReadonlySet<string>;
  readonly extra: ReadonlySet<string>;
}

function flagsOf(diagnostics: readonly Diagnostic[]): Flags {
  const reached = new Set<string>();
  const missing = new Set<string>();
  const extra = new Set<string>();
  for (const { instancePath, keyword, property } of diagnostics) {
    // The engine reports these at the object: the name says which property.
    if (property !== undefined) {
      const named = `${instancePath}/${escape(property)}`;
      if (keyword === "required") missing.add(named);
      if (keyword === "additionalProperties") extra.add(named);
    }
    for (let end = instancePath.length; end > 0; end = instancePath.lastIndexOf("/", end - 1)) {
      reached.add(instancePath.slice(0, end));
    }
  }
  return { reached, missing, extra };
}

/** RFC 6901 §3: `~` and `/` are escaped in a token, `~` first. */
const escape = (key: string | number) => String(key).replaceAll("~", "~0").replaceAll("/", "~1");

type Container = Record<string | number, unknown>;

/** A value on the way to a property, and the copy that replaces it once it changes. */
interface Site {
  readonly value: unknown;
  readonly parent: Site | undefined;
  readonly key: string | number;
  copy?: Container;
}

const isObject = (value: unknown): value is Container =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The sites `path` leads to, level by level: the depth of the payload does not matter. */
function sitesOf(root: Site, path: RulePath): readonly Site[] {
  let sites = [root];
  for (const step of path.parents) {
    const next: Site[] = [];
    for (const parent of sites) {
      const { value } = parent;
      if (step === null && Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
          next.push({ value: value[index], parent, key: index });
        }
      } else if (step !== null && isObject(value) && Object.hasOwn(value, step)) {
        next.push({ value: value[step], parent, key: step });
      }
    }
    sites = next;
  }
  return sites;
}

const shallowCopy = (value: unknown) =>
  (Array.isArray(value) ? value.slice() : { ...(value as Container) }) as Container;

/** Puts `value` in place of the site's one, copying each container above it once. */
function replace(site: Site, value: Container): void {
  site.copy = value;
  for (let child = site; child.parent !== undefined; child = child.parent) {
    const { parent } = child;
    const copied = parent.copy !== undefined;
    parent.copy ??= shallowCopy(parent.value);
    // The key is an own property already, and never `__proto__`.
    parent.copy[child.key] = child.copy;
    if (copied) {
      return;
    }
  }
}

const pointerOf = (site: Site): string =>
  site.parent === undefined ? "" : `${pointerOf(site.parent)}/${escape(site.key)}`;

/**
 * Whether strict validation found the property of this object wrong: a
 * diagnostic at or under it, or, for a rename, the property too many in the
 * object or the new name missing from it.
 */
function isFlagged(site: Site, rule: CompiledRule, flags: Flags): boolean {
  const holder = pointerOf(site);
  const at = `${holder}/${escape(rule.path.property)}`;
  return (
    flags.reached.has(at) ||
    (rule.to !== undefined &&
      (flags.extra.has(at) || flags.missing.has(`${holder}/${escape(rule.to)}`)))
  );
}

/**
 * Runs one rule on `payload`, which it does not change. Undefined when it
 * would change more than `left` objects.
 */
function run(
  rule: CompiledRule,
  payload: unknown,
  flags: Flags,
  left: number,
): { payload: unknown; outcome: RuleOutcome } | undefined {
  const { id, path, to } = rule;
  const { property } = path;
  const root: Site = { value: payload, parent: undefined, key: "" };
  const matching = sitesOf(root, path).filter(
    (site) =>
      isObject(site.value) &&
      Object.hasOwn(site.value, property) &&
      (to !== undefined || site.value[property] === null) &&
      isFlagged(site, rule, flags),
  );
  if (matching.length === 0) {
    return { payload, outcome: { rule: id, status: "skipped", reason: "no-match" } };
  }
  if (
    to !== undefined &&
    matching.some(({ value }) => holdsSignedName((value as Container)[property]))
  ) {
    return { payload, outcome: { rule: id, status: "rejected", reason: "signed-data" } };
  }
  if (to !== undefined && matching.some(({ value }) => Object.hasOwn(value as Container, to))) {
    return { payload, outcome: { rule: id, status: "rejected", reason: "target-exists" } };
  }
  if (matching.length > left) return undefined;
  for (const site of matching) {
    // A rest and a spread keep an own `__proto__` as the property it is.
    const { [property]: moved, ...rest } = site.value as Container;
    replace(site, to === undefined ? rest : { ...rest, [to]: moved });
  }
  return {
    payload: root.copy,
    outcome: { rule: id, status: "applied", matches: matching.length },
  };
}

/**
 * Runs `rules` on a payload decoded from JSON, in order, each on what the one
 * before left. Nothing is changed in place. A rule changes all the objects it
 * matches, or none. Audit runs the same rules, and records `would-apply` for those
 * that change the payload: its caller must not use `normalized` as the payload.
 *
 * A rule matches only where `diagnostics`, those of the strict validation of
 * `payload`, find it wrong: at or under the property, or, for a rename, at its
 * object when the property is the one too many or the new name the one missing.
 * A structural diagnostic that names no property matches no rename. A rule that
 * follows a rename finds no diagnostic in what it renamed, since they name the
 * payload as received, except a new name still missing.
 *
 * A rename is rejected, in audit too, when a value it would move holds a property
 * with `signature`, `signed` or `signing` in its name (`signed-data`), or when an
 * object it matches has the new name already (`target-exists`), in that order.
 *
 * The rules change 256 objects at most, counted before each rule changes any: a
 * rule that would go beyond stops them all, and none is applied. A rejected rule
 * changes none.
 */
export function applyRules(
  rules: readonly CompiledRule[],
  payload: unknown,
  mode: Exclude<CompatibilityMode, "strict">,
  diagnostics: readonly Diagnostic[],
): Normalization {
  const flags = flagsOf(diagnostics);
  let normalized = payload;
  let left = MAX_MATCHES;
  const outcomes: RuleOutcome[] = [];
  for (const rule of rules) {
    const result = run(rule, normalized, flags, left);
    if (result === undefined) {
      return { original: payload, normalized: payload, outcomes: [], tooManyMatches: true };
    }
    const { outcome } = result;
    normalized = result.payload;
    if (outcome.status === "applied") left -= outcome.matches;
    outcomes.push(
      mode === "audit" && outcome.status === "applied"
        ? { ...outcome, status: "would-apply" }
        : outcome,
    );
  }
  return { original: payload, normalized, outcomes };
}
