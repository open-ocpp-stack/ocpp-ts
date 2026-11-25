// Internal: selects the payload rules of a message and runs them.
import type { Version } from "../model/index.js";
import { parsePath } from "./path.js";
import type { RulePath } from "./path.js";
import { defineCompatibilityProfile } from "./profile.js";
import type {
  CompatibilityDirection,
  CompatibilityMode,
  CompatibilityProfile,
  PayloadRule,
} from "./profile.js";

/** A payload rule ready to run. `to` is absent when it removes a `null`. */
export interface CompiledRule {
  readonly id: string;
  readonly path: RulePath;
  readonly to: string | undefined;
  /** Another rule of the same action and direction reads or writes its path. */
  readonly conflicting: boolean;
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
      readonly reason: "conflicting-rules" | "target-exists";
    };

export interface Normalization {
  /** The payload as received, never changed. */
  readonly original: unknown;
  /**
   * The payload after the rules: `original` itself when none was applied, or
   * else an object that shares with it all that no rule changed.
   */
  readonly normalized: unknown;
  /** One per rule, in their order. */
  readonly outcomes: readonly RuleOutcome[];
}

type RuleSelector = (action: string, direction: CompatibilityDirection) => readonly CompiledRule[];

const NO_RULES: readonly CompiledRule[] = Object.freeze([]);

/** The paths a rule reads or writes, each as one comparable text. */
const touched = ({ path, to }: Pick<CompiledRule, "path" | "to">) =>
  [path.property, ...(to === undefined ? [] : [to])].map((name) =>
    JSON.stringify([...path.parents, name]),
  );

function compileGroup(rules: readonly PayloadRule[]): readonly CompiledRule[] {
  const compiled = rules.map((rule) => ({
    id: rule.id,
    // The profile was checked: the path parses.
    path: parsePath(rule.path) as RulePath,
    to: rule.behavior === "rename-property" ? rule.to : undefined,
  }));
  const uses = new Map<string, number>();
  for (const path of compiled.flatMap(touched)) {
    uses.set(path, (uses.get(path) ?? 0) + 1);
  }
  return compiled.map((rule) => ({
    ...rule,
    conflicting: touched(rule).some((path) => (uses.get(path) ?? 0) > 1),
  }));
}

/**
 * Compiles the payload rules of `profile` for a session of `version`, and
 * returns the function that gives those of one message. It works on a checked
 * copy of the profile. The frame-level rules are not part of it.
 *
 * @throws TypeError when the profile is malformed or does not list `version`.
 */
export function compileRules(profile: CompatibilityProfile, version: Version): RuleSelector {
  const { id, appliesTo, rules } = defineCompatibilityProfile(profile as never) as typeof profile;
  if (!appliesTo.versions.includes(version)) {
    throw new TypeError(
      `Compatibility profile ${JSON.stringify(id)} does not apply to OCPP ${version}`,
    );
  }
  const key = (action: string, direction: CompatibilityDirection) => `${direction} ${action}`;
  const groups = new Map<string, PayloadRule[]>();
  for (const rule of rules) {
    if (rule.behavior !== "accept-long-error-description") {
      const name = key(rule.action, rule.direction);
      groups.set(name, [...(groups.get(name) ?? []), rule]);
    }
  }
  const compiled = new Map([...groups].map(([name, group]) => [name, compileGroup(group)]));
  return (action, direction) => compiled.get(key(action, direction)) ?? NO_RULES;
}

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

/** Runs one rule on `payload`, which it does not change. */
function run(rule: CompiledRule, payload: unknown): { payload: unknown; outcome: RuleOutcome } {
  const { id, path, to, conflicting } = rule;
  const { property } = path;
  if (conflicting) {
    return { payload, outcome: { rule: id, status: "rejected", reason: "conflicting-rules" } };
  }
  const root: Site = { value: payload, parent: undefined, key: "" };
  const matching = sitesOf(root, path).filter(
    ({ value }) =>
      isObject(value) &&
      Object.hasOwn(value, property) &&
      (to !== undefined || value[property] === null),
  );
  if (matching.length === 0) {
    return { payload, outcome: { rule: id, status: "skipped", reason: "no-match" } };
  }
  if (to !== undefined && matching.some(({ value }) => Object.hasOwn(value as Container, to))) {
    return { payload, outcome: { rule: id, status: "rejected", reason: "target-exists" } };
  }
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
 * matches, or none. Audit runs the same rules, records `would-apply` for those
 * that would change the payload, and gives the payload back as it is.
 */
export function applyRules(
  rules: readonly CompiledRule[],
  payload: unknown,
  mode: Exclude<CompatibilityMode, "strict">,
): Normalization {
  let normalized = payload;
  const outcomes = rules.map((rule): RuleOutcome => {
    const result = run(rule, normalized);
    normalized = result.payload;
    return mode === "audit" && result.outcome.status === "applied"
      ? { ...result.outcome, status: "would-apply" }
      : result.outcome;
  });
  return { original: payload, normalized: mode === "audit" ? payload : normalized, outcomes };
}
