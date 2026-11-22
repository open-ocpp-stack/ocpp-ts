// Version × category matrix: one valid request and response per version, the
// 2.1 SEND, and one negative fixture per diagnostic category. The matrix is
// enumerated from the code tables, so a version or category without a
// fixture fails.
import { describe, expect, it } from "vite-plus/test";

import type { Result, Version } from "../src/model/index.js";
import { categoryCodes } from "../src/validation/codes.js";
import { createValidator } from "../src/validation/index.js";
import type { DiagnosticCategory, ValidationFailure } from "../src/validation/index.js";
import { schemas as v16 } from "../src/validation/v16.js";
import { schemas as v201 } from "../src/validation/v201.js";
import { schemas as v21 } from "../src/validation/v21.js";

interface Fixture {
  readonly action: string;
  readonly kind: "request" | "response" | "send";
  readonly payload: unknown;
  /** Pointer of the expected diagnostic. */
  readonly pointer: string;
  readonly limits?: { readonly maxDepth: number };
}

type Run = (fixture: Omit<Fixture, "pointer">) => Result<void, ValidationFailure<Version>>;
const limitsOf = ({ limits }: Omit<Fixture, "pointer">) => (limits === undefined ? {} : { limits });
// The fixture kinds are checked at runtime: a kind the version lacks throws.
const validators: Readonly<Record<Version, Run>> = {
  "1.6": (fixture) =>
    createValidator({ version: "1.6", schemas: v16, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind as "request",
      fixture.payload,
    ),
  "2.0.1": (fixture) =>
    createValidator({ version: "2.0.1", schemas: v201, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind as "request",
      fixture.payload,
    ),
  "2.1": (fixture) =>
    createValidator({ version: "2.1", schemas: v21, ...limitsOf(fixture) }).validate(
      fixture.action,
      fixture.kind,
      fixture.payload,
    ),
};

const token2x = { idToken: { idToken: "04A2B3C4", type: "Central" } };
const valid: Record<Version, readonly Omit<Fixture, "pointer">[]> = {
  "1.6": [
    { action: "Authorize", kind: "request", payload: { idTag: "04A2B3C4" } },
    { action: "Authorize", kind: "response", payload: { idTagInfo: { status: "Accepted" } } },
  ],
  "2.0.1": [
    { action: "Authorize", kind: "request", payload: token2x },
    { action: "Authorize", kind: "response", payload: { idTokenInfo: { status: "Accepted" } } },
  ],
  "2.1": [
    { action: "Authorize", kind: "request", payload: token2x },
    { action: "Authorize", kind: "response", payload: { idTokenInfo: { status: "Accepted" } } },
    {
      action: "NotifyPeriodicEventStream",
      kind: "send",
      payload: { id: 1, pending: 0, basetime: "2026-11-22T10:00:00Z", data: [{ t: 0, v: "12.5" }] },
    },
  ],
};

const negative16: Record<DiagnosticCategory, Fixture> = {
  structure: {
    action: "Authorize",
    kind: "request",
    payload: { idTag: "04A2B3C4", extra: 1 },
    pointer: "",
  },
  occurrence: { action: "Authorize", kind: "request", payload: {}, pointer: "" },
  type: { action: "Authorize", kind: "request", payload: { idTag: 42 }, pointer: "/idTag" },
  value: {
    action: "Authorize",
    kind: "response",
    payload: { idTagInfo: { status: "Maybe" } },
    pointer: "/idTagInfo/status",
  },
  limit: {
    action: "Authorize",
    kind: "response",
    payload: { idTagInfo: { status: {} } },
    pointer: "/idTagInfo/status",
    limits: { maxDepth: 1 },
  },
  "unknown-action": { action: "NoSuchAction", kind: "request", payload: {}, pointer: "" },
};
const negative2x: Record<DiagnosticCategory, Fixture> = {
  structure: {
    action: "Authorize",
    kind: "request",
    payload: { ...token2x, extra: 1 },
    pointer: "",
  },
  occurrence: { action: "Authorize", kind: "request", payload: {}, pointer: "" },
  type: {
    action: "Authorize",
    kind: "request",
    payload: { idToken: { idToken: 42, type: "Central" } },
    pointer: "/idToken/idToken",
  },
  value: {
    action: "Authorize",
    kind: "response",
    payload: { idTokenInfo: { status: "Maybe" } },
    pointer: "/idTokenInfo/status",
  },
  limit: {
    action: "Authorize",
    kind: "response",
    payload: { idTokenInfo: { status: {} } },
    pointer: "/idTokenInfo/status",
    limits: { maxDepth: 1 },
  },
  "unknown-action": { action: "NoSuchAction", kind: "response", payload: {}, pointer: "" },
};
const negative: Record<Version, Record<DiagnosticCategory, Fixture>> = {
  "1.6": negative16,
  "2.0.1": negative2x,
  "2.1": negative2x,
};

const versions = Object.keys(categoryCodes) as Version[];

describe("validation matrix", () => {
  it("covers every version of the code tables", () => {
    expect(versions.sort()).toEqual(Object.keys(validators).sort());
  });

  for (const version of versions) {
    describe(version, () => {
      for (const fixture of valid[version]) {
        it("accepts a valid " + fixture.action + " " + fixture.kind, () => {
          expect(validators[version](fixture)).toEqual({ ok: true, value: undefined });
        });
      }

      const codes = categoryCodes[version];
      for (const category of Object.keys(codes) as DiagnosticCategory[]) {
        it("reports " + category + " as " + codes[category], () => {
          const fixture = negative[version][category];
          expect(fixture, category).toBeDefined();
          const result = validators[version](fixture);
          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.error.code).toBe(codes[category]);
          expect(result.error.diagnostics[0]).toMatchObject({
            instancePath: fixture.pointer,
            category,
            code: codes[category],
          });
        });
      }
    });
  }
});

describe("validator isolation", () => {
  it("never validates another version's actions", () => {
    // NotifyAllowedEnergyTransfer is new in 2.1: no implicit conversion.
    const result = validators["2.0.1"]({
      action: "NotifyAllowedEnergyTransfer",
      kind: "request",
      payload: {},
    });
    expect(result.ok || result.error.diagnostics).toEqual([
      { instancePath: "", keyword: "action", category: "unknown-action", code: "NotImplemented" },
    ]);
  });

  it("shares no compiled schema between validators", () => {
    // The same schema objects, compiled first with maxDepth 1: a cache shared
    // between validators would hand the second one the first one's limit.
    const fixture = {
      action: "Authorize",
      kind: "response",
      payload: { idTokenInfo: { status: "Accepted", groupIdToken: token2x.idToken } },
    } as const;
    const limited = validators["2.0.1"]({ ...fixture, limits: { maxDepth: 1 } });
    expect(limited.ok || limited.error.code).toBe("GenericError");
    expect(validators["2.0.1"](fixture)).toEqual({ ok: true, value: undefined });
  });
});
