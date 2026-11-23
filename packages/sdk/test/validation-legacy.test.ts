// OCPP 1.2 and 1.5 payloads against the derived schemas of their version
// (ADR 0008): every CALL action, both ways.
import { describe, expect, it } from "vite-plus/test";

import { actionCatalog } from "../src/model/index.js";
import type { Result } from "../src/model/index.js";
import { createValidator } from "../src/validation/index.js";
import type { ValidationFailure } from "../src/validation/index.js";
import { schemas as v12 } from "../src/validation/v12.js";
import { schemas as v15 } from "../src/validation/v15.js";
import { legacyPayloads, payloadsOf } from "./legacy-payloads.js";
import type { LegacyPayload, LegacyVersion } from "./legacy-payloads.js";

type LegacyResult<T> = Result<T, ValidationFailure<LegacyVersion>>;

const versions = ["1.2", "1.5"] as const;
/** The part of a validator that both versions share. The kind is checked at runtime. */
interface LegacyValidator {
  validate(action: string, kind: "request", payload: unknown): LegacyResult<void>;
  safeParse(action: string, kind: "request", payload: unknown): LegacyResult<unknown>;
  parse(action: string, kind: "request", payload: unknown): unknown;
}
const validators: Readonly<Record<LegacyVersion, LegacyValidator>> = {
  "1.2": createValidator({ version: "1.2", schemas: v12 }),
  "1.5": createValidator({ version: "1.5", schemas: v15 }),
};
const schemaSets = { "1.2": v12, "1.5": v15 };
const callCounts = { "1.2": 18, "1.5": 24 };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every object of a payload, keyed by its path with the array indexes dropped. */
const objectsOf = (
  value: unknown,
  path = "",
): (readonly [string, Readonly<Record<string, unknown>>])[] => {
  if (Array.isArray(value)) return value.flatMap((item) => objectsOf(item, path + "/*"));
  if (!isObject(value)) return [];
  return [
    [path, value],
    ...Object.entries(value).flatMap(([key, child]) => objectsOf(child, `${path}/${key}`)),
  ];
};

interface Members {
  readonly declared: readonly string[];
  readonly required: readonly string[];
}

/** Declared and required properties that the payloads of one list tell apart. */
const membersOf = (payloads: readonly LegacyPayload[]): Record<string, Members> => {
  const groups: Record<string, Readonly<Record<string, unknown>>[]> = {};
  for (const { payload } of payloads) {
    for (const [path, object] of objectsOf(payload)) (groups[path] ??= []).push(object);
  }
  return Object.fromEntries(
    Object.entries(groups).map(([path, objects]) => {
      const declared = [...new Set(objects.flatMap((object) => Object.keys(object)))].sort();
      const required = declared.filter((key) => objects.every((object) => key in object));
      return [path, { declared, required }];
    }),
  );
};

/** The same two lists, read from a derived schema. */
const schemaMembers = (schema: unknown, path = ""): Record<string, Members> => {
  if (!isObject(schema)) return {};
  if (schema["type"] === "array") return schemaMembers(schema["items"], path + "/*");
  if (schema["type"] !== "object") return {};
  const properties = (schema["properties"] ?? {}) as Record<string, unknown>;
  const required = (schema["required"] ?? []) as string[];
  return Object.assign(
    { [path]: { declared: Object.keys(properties).sort(), required: [...required].sort() } },
    ...Object.entries(properties).map(([key, child]) => schemaMembers(child, `${path}/${key}`)),
  ) as Record<string, Members>;
};

describe.each(versions)("OCPP %s payload fixtures", (version) => {
  const callActions = Object.entries(actionCatalog[version])
    .filter(([, routes]) => routes.CALL.length > 0)
    .map(([action]) => action)
    .sort();
  const payloads = payloadsOf(version);

  it("cover every CALL action of the catalog, and nothing else", () => {
    expect(callActions).toHaveLength(callCounts[version]);
    expect(Object.keys(legacyPayloads[version]).sort()).toEqual(callActions);
  });

  for (const kind of ["request", "response"] as const) {
    it(`have a ${kind} for every CALL action`, () => {
      const covered = payloads.filter((entry) => entry.kind === kind && entry.index === 0);
      expect(covered.map(({ action }) => action).sort()).toEqual(callActions);
    });

    it(`carry every ${kind} property, and leave out each optional one`, () => {
      const schemas: Readonly<Record<string, unknown>> = schemaSets[version][kind];
      for (const action of callActions) {
        const list = payloads.filter((entry) => entry.action === action && entry.kind === kind);
        expect(membersOf(list), action).toEqual(schemaMembers(schemas[action]));
        const first = list.slice(0, 1).flatMap(({ payload }) => objectsOf(payload));
        for (const [path, { declared }] of Object.entries(schemaMembers(schemas[action]))) {
          const object = first.find(([candidate]) => candidate === path)?.[1];
          expect(Object.keys(object ?? {}).sort(), action + path).toEqual(declared);
        }
      }
    });
  }
});

describe.each(versions)("OCPP %s valid payloads", (version) => {
  const validator = validators[version];

  it.each(payloadsOf(version))("$action $kind $index is accepted unchanged", (entry) => {
    const { action, payload } = entry;
    const kind = entry.kind as "request";
    const before = JSON.stringify(payload);
    expect(validator.validate(action, kind, payload)).toEqual({ ok: true, value: undefined });
    const parsed = validator.safeParse(action, kind, payload);
    expect(parsed).toEqual({ ok: true, value: payload });
    expect(parsed.ok && parsed.value).toBe(payload);
    expect(validator.parse(action, kind, payload)).toBe(payload);
    expect(JSON.stringify(payload)).toBe(before);
  });
});
