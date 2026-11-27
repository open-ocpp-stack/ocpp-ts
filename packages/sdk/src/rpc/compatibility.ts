// The compatibility of an offer: which rules run on a refused payload, and what
// they make of it.
import { applyRules, compileRules } from "../compatibility/apply.js";
import { defineCompatibilityProfile } from "../compatibility/index.js";
import type {
  CompatibilityDirection,
  CompatibilityMode,
  CompatibilityProfile,
} from "../compatibility/index.js";
import { DEFAULT_MAX_DEPTH } from "../json-schema/index.js";
import { deepFreeze } from "../model/deep-freeze.js";
import type { ProtocolProfile } from "../model/index.js";
import { expect, withNamedProperties } from "../validation/extensions.js";
import type { PropertyLookup } from "../validation/extensions.js";
import type { ValidationFailure } from "../validation/index.js";
import { isObject } from "../wire/frames.js";
import type { Payload } from "../wire/index.js";
import type { SessionEvent } from "./events.js";

type SessionVersion = ProtocolProfile["version"];

export interface CompatibilityOptions {
  /** Default: `strict`. */
  readonly mode?: CompatibilityMode;
  /** They run in this order. Each lists the version of the offer, and has its own id. */
  readonly profiles: readonly CompatibilityProfile[];
}

/**
 * What the event of a message says of the rules, and what only the capture gets:
 * the failure with its paths and the payload as received, both absent for a
 * CALLERROR, and what the rules make of it, absent when none changes it. Deeply frozen.
 */
export type CompatibilityReport = Pick<
  Extract<SessionEvent, { type: "compatibility" }>,
  "mode" | "verdict" | "rules"
> & {
  readonly failure?: ValidationFailure<SessionVersion>;
  readonly original?: Payload;
  readonly normalized?: Payload;
};

interface Review {
  readonly report: CompatibilityReport;
  /** A copy of what the rules made valid, which replaces the payload. Absent in audit. */
  readonly accepted?: Payload;
}

export interface OfferCompatibility {
  /**
   * Runs the rules of `action` on an object `payload` decoded from JSON, which
   * strict validation refused with `failure`, and freezes the payload. Undefined
   * when there is no rule, or the payload is too deep or too large to be copied.
   */
  review(
    message: {
      readonly action: string;
      readonly direction: CompatibilityDirection;
      readonly payload: Payload;
      readonly failure: ValidationFailure<SessionVersion>;
      /**
       * The property each structural diagnostic of `failure` names; read only
       * when a rule is selected.
       */
      readonly propertyOf: PropertyLookup;
    },
    /** Whether strict validation accepts this payload. Must not throw. */
    accepts: (payload: unknown) => boolean,
  ): Review | undefined;
  /**
   * What the rules make of a CALLERROR in answer to a CALL of `action`, whose
   * description is too long and which nothing else refuses. Undefined when there
   * is no rule.
   */
  reviewLongError(
    action: string,
  ): { readonly report: CompatibilityReport; readonly accepted: boolean } | undefined;
}

const modes: readonly unknown[] = ["strict", "audit", "apply"] satisfies CompatibilityMode[];

/**
 * The values that a payload may hold to get a review. Implementation policy: the
 * session does not limit the text it receives, and the rules, the freeze and the
 * copies visit every value before anything else is done. With this many, a review
 * takes tens of milliseconds at most.
 */
const MAX_VALUES = 50_000;

/**
 * The rules of all the profiles of an offer, or of one side of a connection.
 * Implementation policy: each rule that a message selects walks its payload, even
 * one that changes nothing. Four profiles of 64 rules, as many as the objects that
 * the rules of a message may change.
 */
const MAX_TOTAL_RULES = 256;

/**
 * The rules selected for a message times the values of its payload. Implementation
 * policy: each rule walks the payload, and a rename walks again each value it would
 * move, for signed data. At this many, the worst rules cost about 10 ms of median
 * time per message (`scripts/measure-compatibility.mjs`, `docs/rpc.md`).
 */
export const MAX_RULE_VALUES = 300_000;

function* valuesOf(container: object): Generator<unknown> {
  if (Array.isArray(container)) yield* container as unknown[];
  else {
    // Lists the names at once, as every loop does, but not the values.
    for (const key in container) {
      if (Object.hasOwn(container, key)) yield (container as Record<string, unknown>)[key];
    }
  }
}

/**
 * The values that `payload` holds: properties, items, and what they hold.
 * Undefined when an object or a list is more than `DEFAULT_MAX_DEPTH` levels
 * below it, or it holds more than `MAX_VALUES` values. Level by level, because the
 * engine does not walk an undeclared property, which may be deep; and no further
 * than either limit.
 */
function valuesWithinLimits(payload: Payload): number | undefined {
  let count = 0;
  let level: readonly object[] = [payload];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > DEFAULT_MAX_DEPTH) return undefined;
    const next: object[] = [];
    for (const container of level) {
      for (const value of valuesOf(container)) {
        count += 1;
        if (count > MAX_VALUES) return undefined;
        if (typeof value === "object" && value !== null) next.push(value);
      }
    }
    level = next;
  }
  return count;
}

/**
 * Whether an object or a list is more than `DEFAULT_MAX_DEPTH` levels below
 * `payload`, or it holds more than `MAX_VALUES` values.
 */
export const isBeyondLimits = (payload: Payload): boolean =>
  valuesWithinLimits(payload) === undefined;

/** Compatibility options read once and checked, for no version yet. */
export interface CheckedCompatibility {
  readonly mode: CompatibilityMode;
  readonly profiles: readonly CompatibilityProfile[];
}

/**
 * Reads `options` once and checks all that does not depend on a version.
 * `owner` names what the options are of, in the messages.
 *
 * @throws TypeError when the options or one of the profiles is malformed, or
 * two profiles have the same id, or the profiles hold more than 256 rules.
 */
export function checkCompatibility(options: unknown, owner = "an offer"): CheckedCompatibility {
  expect(isObject(options), `The compatibility of ${owner} must be an object`);
  const { mode = "strict", profiles } = options as { mode?: CompatibilityMode; profiles: unknown };
  expect(
    modes.includes(mode),
    `The compatibility mode must be one of ${modes.map((known) => JSON.stringify(known)).join(", ")}`,
  );
  expect(Array.isArray(profiles), "The compatibility profiles must be a list");
  // Each once, before its id and its rules are read. A profile has a rule at
  // least, so the bound of the rules is that of the profiles too.
  let rules = 0;
  const defined: CompatibilityProfile[] = Array.from(profiles as readonly unknown[], (given) => {
    const profile = defineCompatibilityProfile(given as never);
    rules += profile.rules.length;
    expect(
      rules <= MAX_TOTAL_RULES,
      `The compatibility profiles must hold at most ${MAX_TOTAL_RULES} rules in all`,
    );
    return profile;
  });
  const ids = new Set<string>();
  for (const { id } of defined) {
    expect(!ids.has(id), `Compatibility profile ${JSON.stringify(id)} is given twice`);
    ids.add(id);
  }
  return { mode, profiles: defined };
}

/**
 * Undefined in strict, where no rule runs. `owner` names what the options are
 * of, in the messages.
 *
 * @throws TypeError when the options or one of the profiles is malformed, a
 * profile does not list `version`, two have the same id, or they hold more than
 * 256 rules.
 */
export function createCompatibility(
  options: unknown,
  version: SessionVersion,
  owner = "an offer",
): OfferCompatibility | undefined {
  return compileCompatibility(checkCompatibility(options, owner), version);
}

/**
 * The compatibility of `checked` for a session of `version`. Undefined in
 * strict, where no rule runs.
 *
 * @throws TypeError when a profile does not list `version`.
 */
export function compileCompatibility(
  { mode, profiles }: CheckedCompatibility,
  version: SessionVersion,
): OfferCompatibility | undefined {
  const compiled = profiles.map((profile) => {
    const { id, rules } = profile;
    return { id, rules, select: compileRules(profile, version) };
  });
  if (mode === "strict") return undefined;

  return {
    review({ action, direction, payload, failure, propertyOf }, accepts) {
      const selected = compiled
        .map(({ id, select }) => ({ profile: id, rules: select(action, direction) }))
        .filter(({ rules }) => rules.length > 0);
      const values = selected.length === 0 ? undefined : valuesWithinLimits(payload);
      if (values === undefined) return undefined;
      // One run, so that the bound of the matches is that of the message.
      const profiles = selected.flatMap(({ profile, rules: own }) => own.map(() => profile));
      const overBudget = profiles.length * values > MAX_RULE_VALUES;
      const {
        normalized: candidate,
        outcomes,
        tooManyMatches,
      } = overBudget
        ? { normalized: payload, outcomes: [], tooManyMatches: undefined }
        : applyRules(
            selected.flatMap(({ rules: own }) => own),
            payload,
            mode,
            withNamedProperties(propertyOf, failure.diagnostics),
          );
      const rules = outcomes.map((outcome, index) => ({
        profile: profiles[index] as string,
        ...outcome,
      }));
      const changed = candidate !== payload;
      const verdict = overBudget
        ? "over-budget"
        : tooManyMatches
          ? "too-many-matches"
          : changed && accepts(candidate)
            ? "accepted"
            : "refused";
      const normalized = candidate as Payload;
      return {
        report: deepFreeze({
          mode,
          verdict,
          // The caller may get the failure itself.
          failure: structuredClone(failure),
          rules,
          original: payload,
          ...(changed && { normalized }),
        }),
        ...(mode === "apply" &&
          verdict === "accepted" && { accepted: structuredClone(normalized) }),
      };
    },
    reviewLongError(action) {
      const apply = mode === "apply";
      const rules = compiled
        .flatMap(({ id: profile, rules: own }) =>
          own
            .filter(
              (rule) => rule.behavior === "accept-long-error-description" && rule.action === action,
            )
            .map(({ id: rule }) => ({ profile, rule })),
        )
        .map((rule, index) =>
          index === 0
            ? ({ ...rule, status: apply ? "applied" : "would-apply", matches: 1 } as const)
            : // It is accepted already.
              ({ ...rule, status: "skipped", reason: "no-match" } as const),
        );
      if (rules.length === 0) return undefined;
      return { report: deepFreeze({ mode, verdict: "accepted", rules }), accepted: apply };
    },
  };
}
