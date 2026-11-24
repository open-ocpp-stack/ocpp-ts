// Specification divergence rules of OCPP 1.2 and 1.5, checked after the derived schemas.
import { createSchemaCompiler } from "../json-schema/index.js";
import type { SchemaCompilerOptions } from "../json-schema/index.js";
import type { Version } from "../model/index.js";
import type { DiagnosticCategory } from "./codes.js";
import { appendWithin, checkFields, expect, issuesAt } from "./extensions.js";
import type { ExtensionIssue } from "./extensions.js";
import type { SpecificationDivergence } from "./schemas.js";

// A list, never "has `divergences`": a set of another version carries none, whatever it holds.
const divergentVersions = ["1.2", "1.5"] as const satisfies readonly Version[];
/** Versions whose specification and WSDL disagree on some points. */
export type DivergentVersion = (typeof divergentVersions)[number];

const levels = ["ignore", "warn", "block"] as const;

/**
 * What a validator does with a payload that its schema accepts and a
 * {@link SpecificationDivergence} refuses:
 *
 * - `ignore`: the rules are not evaluated;
 * - `warn`: the payload is valid, and the result lists the broken rules;
 * - `block`: the payload is invalid, and each diagnostic names its rule.
 */
export type SpecificationDivergenceLevel = (typeof levels)[number];

/**
 * A {@link SpecificationDivergence} broken by a payload that is valid. It names
 * where and which rule, never the offending value.
 */
export interface SpecificationDivergenceWarning {
  /** Id of the broken rule. */
  readonly rule: string;
  /** RFC 6901 JSON Pointer to the payload node, `""` for the root. */
  readonly instancePath: string;
  /** Schema keyword that failed. */
  readonly keyword: string;
  readonly category: DiagnosticCategory;
  /** Where the specification states the rule, or disagrees with it. */
  readonly source: { readonly document: string; readonly section: string };
}

/**
 * The level of a `version` validator; the versions without divergences ignore.
 *
 * @throws TypeError when `value` is not a level, or not `undefined` on a
 * version without divergences.
 */
export function divergenceLevel(version: Version, value: unknown): SpecificationDivergenceLevel {
  if (!(divergentVersions as readonly Version[]).includes(version)) {
    if (value !== undefined) {
      throw new TypeError(`OCPP ${version} has no specification divergences`);
    }
    return "ignore";
  }
  const level = value === undefined ? "warn" : levels.find((known) => known === value);
  if (level === undefined) {
    throw new TypeError('specificationDivergences must be "ignore", "warn" or "block"');
  }
  return level;
}

/** An issue and the rule it comes from. */
export interface BrokenRule extends ExtensionIssue {
  readonly rule: SpecificationDivergence;
}

/** Broken rules of one payload, in rule order; `dropped` when some did not fit. */
export interface BrokenRules {
  readonly issues: readonly BrokenRule[];
  readonly dropped: boolean;
}

export const NO_BROKEN_RULE: BrokenRules = Object.freeze({
  issues: Object.freeze([]),
  dropped: false,
});

/**
 * A copy of the rule at `index` of a schema set, which may be hand-written. Its
 * schema is not copied: it stays the caller's and compiles on first use, like
 * the normative schemas. Messages name the index, never a value.
 */
function copyRule(rule: unknown, index: number): SpecificationDivergence {
  const label = `Specification divergence ${index}`;
  checkFields(label, rule, { id: "string", action: "string", schema: "schema" });
  const { id, action, kind, source, schema } = rule as SpecificationDivergence;
  expect(
    kind === "request" || kind === "response",
    `${label} kind must be "request" or "response"`,
  );
  checkFields(`${label} source`, source, { document: "string", section: "string" });
  const { document, section } = source;
  return { id, action, kind, source: { document, section }, schema };
}

/** Copies of the rules; a set without `divergences` has none. */
function copyRules(divergences: unknown): readonly SpecificationDivergence[] {
  if (divergences === undefined) {
    return [];
  }
  expect(Array.isArray(divergences), "Specification divergences must be an array");
  // Not `map`, which skips the holes of a sparse array.
  return Array.from(divergences as readonly unknown[], copyRule);
}

/**
 * Returns the check of a payload against the rules of its action and kind,
 * which keeps at most `maxIssues` issues. The rules are checked and copied
 * here. Schemas compile on first use, once per call of this function: the
 * compiler caches them.
 *
 * @throws TypeError when `divergences` is neither `undefined` nor a list of rules.
 */
export function createRuleChecker(
  divergences: unknown,
  limits: SchemaCompilerOptions | undefined,
  maxIssues: number,
): (action: string, kind: string, payload: unknown) => BrokenRules {
  // Not the validator's compiler: a default draft there would accept extension
  // schemas that declare none.
  const compiler = createSchemaCompiler({ ...limits, defaultDraft: "draft-04" });
  // A kind holds no colon, so that keys cannot collide.
  const keyOf = (kind: string, action: string) => `${kind}:${action}`;
  const index = new Map<string, SpecificationDivergence[]>();
  for (const rule of copyRules(divergences)) {
    const key = keyOf(rule.kind, rule.action);
    const rules = index.get(key);
    if (rules === undefined) {
      index.set(key, [rule]);
    } else {
      rules.push(rule);
    }
  }
  return (action, kind, payload) => {
    const issues: BrokenRule[] = [];
    for (const rule of index.get(keyOf(kind, action)) ?? []) {
      const found = issuesAt(compiler.compile(rule.schema), payload, "");
      const broken = found.map((issue) => ({ ...issue, rule }));
      // Nothing else can fit: later rules are not evaluated.
      if (appendWithin(issues, broken, maxIssues)) {
        return { issues, dropped: true };
      }
    }
    return { issues, dropped: false };
  };
}
