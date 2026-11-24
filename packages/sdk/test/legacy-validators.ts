// What the OCPP 1.2 and 1.5 payload tests share: one validator per version, and
// the edit of one node of a payload.
import type { Result } from "../src/model/index.js";
import { createValidator } from "../src/validation/index.js";
import type { ValidationFailure } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import type { LegacyVersion } from "./legacy-payloads.js";

type LegacyResult<T> = Result<T, ValidationFailure<LegacyVersion>>;

/** The part of a validator that both versions share. The kind is checked at runtime. */
interface LegacyValidator {
  validate(action: string, kind: "request", payload: unknown): LegacyResult<void>;
  safeParse(action: string, kind: "request", payload: unknown): LegacyResult<unknown>;
  parse(action: string, kind: "request", payload: unknown): unknown;
}

export const validators: Readonly<Record<LegacyVersion, LegacyValidator>> = {
  "1.2": createValidator({ version: "1.2", schemas: v12 }),
  "1.5": createValidator({ version: "1.5", schemas: v15 }),
};
export const schemaSets = { "1.2": v12, "1.5": v15 };

/** A copy of `payload` whose node at `pointer` is changed by `change`. */
export const changed = (
  payload: object,
  pointer: string,
  change: (node: unknown) => unknown,
): unknown => {
  const apply = (node: unknown, [key, ...rest]: readonly string[]): unknown => {
    if (key === undefined) return change(node);
    const child = apply((node as Record<string, unknown>)[key], rest);
    if (Array.isArray(node))
      return node.map((item, index) => (String(index) === key ? child : item));
    return { ...(node as object), [key]: child };
  };
  return apply(payload, pointer.split("/").slice(1));
};
