// What docs/legacy-ocpp-json.md claims about the schemas of OCPP 1.2, 1.5 and
// 1.6, computed from them: the comparison of two schemas, the payloads that
// check it with the engine, and the fields that differ.

/** The keywords of the compared schemas. Any other one fails the comparison. */
export interface Schema {
  readonly type: "object" | "array" | "string" | "integer" | "number" | "boolean";
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly items?: Schema;
  readonly enum?: readonly string[];
  readonly format?: string;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly multipleOf?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
}
/** The schema of a divergence rule: a partial {@link Schema}. */
export interface RuleSchema {
  readonly properties?: Readonly<Record<string, RuleSchema>>;
  readonly additionalProperties?: false;
  readonly items?: RuleSchema;
  readonly maxLength?: number;
  readonly minimum?: number;
}

const annotations = ["$schema", "$id", "id", "title"];
const keywords = "type properties required additionalProperties items enum format maxLength "
  .concat("minimum maximum multipleOf minItems maxItems")
  .split(" ");

/** `schema`, refused if it has a keyword the comparison would ignore. */
function known(schema: Schema): Schema {
  const other = Object.keys(schema).find((key) => ![...keywords, ...annotations].includes(key));
  if (other !== undefined) throw new Error(`unknown keyword ${other}`);
  if (schema.type === "object" && schema.additionalProperties !== false) {
    throw new Error("object without additionalProperties: false");
  }
  return schema;
}

/**
 * The schema of the payloads that both `schema` and `rule` accept. `plain` is the
 * schema without any rule: an earlier rule may have refused a property that
 * `rule` bounds.
 */
export function constrained(schema: Schema, rule: RuleSchema, plain: Schema = schema): Schema {
  const other = Object.keys(rule).find(
    (key) => !["properties", "additionalProperties", "items", "maxLength", "minimum"].includes(key),
  );
  if (other !== undefined) throw new Error(`unknown rule keyword ${other}`);
  const { properties, items, maxLength, minimum } = rule;
  const declared = Object.entries(schema.properties ?? {});
  for (const name of Object.keys(properties ?? {})) {
    if (plain.properties?.[name] === undefined) throw new Error(`unknown property ${name}`);
  }
  const kept = declared.filter(
    ([name]) => rule.additionalProperties !== false || properties?.[name] !== undefined,
  );
  return {
    ...schema,
    ...(schema.properties && {
      properties: Object.fromEntries(
        kept.map(([name, child]) => [
          name,
          constrained(child, properties?.[name] ?? {}, plain.properties?.[name]),
        ]),
      ),
    }),
    ...(schema.items && { items: constrained(schema.items, items ?? {}, plain.items) }),
    ...(maxLength !== undefined && {
      maxLength: Math.min(schema.maxLength ?? Infinity, maxLength),
    }),
    ...(minimum !== undefined && { minimum: Math.max(schema.minimum ?? -Infinity, minimum) }),
  };
}

/**
 * Why a payload valid for `narrow` may be invalid for `wide`, as pointers and
 * keywords. Empty when every payload valid for `narrow` is valid for `wide`.
 */
export function refusals(narrow: Schema, wide: Schema, at = ""): string[] {
  known(narrow);
  known(wide);
  if (narrow.type !== wide.type && !(narrow.type === "integer" && wide.type === "number")) {
    return [`${at} type`];
  }
  const longest = narrow.enum
    ? Math.max(...narrow.enum.map((member) => member.length))
    : (narrow.maxLength ?? Infinity);
  const failed = {
    enum:
      wide.enum !== undefined &&
      !(narrow.enum?.every((member) => wide.enum?.includes(member)) ?? false),
    format: wide.format !== undefined && wide.format !== narrow.format,
    maxLength: longest > (wide.maxLength ?? Infinity),
    minimum: (narrow.minimum ?? -Infinity) < (wide.minimum ?? -Infinity),
    maximum: (narrow.maximum ?? Infinity) > (wide.maximum ?? Infinity),
    multipleOf: wide.multipleOf !== undefined && wide.multipleOf !== narrow.multipleOf,
    minItems: (narrow.minItems ?? 0) < (wide.minItems ?? 0),
    maxItems: (narrow.maxItems ?? Infinity) > (wide.maxItems ?? Infinity),
    required: !(wide.required ?? []).every((name) => narrow.required?.includes(name)),
  };
  const own = Object.entries(failed).flatMap(([keyword, fails]) =>
    fails ? [`${at} ${keyword}`] : [],
  );
  const children = Object.entries(narrow.properties ?? {}).flatMap(([name, child]) => {
    const other = wide.properties?.[name];
    return other ? refusals(child, other, `${at}/${name}`) : [`${at}/${name} additionalProperties`];
  });
  const items = narrow.items && wide.items ? refusals(narrow.items, wide.items, `${at}/*`) : [];
  if ((narrow.items === undefined) !== (wide.items === undefined)) throw new Error("no items");
  return [...own, ...children, ...items];
}

export type Verdict = "same" | "subset" | "no" | "absent";

/** Whether every payload valid for `narrow` is valid for `wide`, and the reverse. */
export function verdict(narrow: Schema, wide: Schema | undefined): Verdict {
  if (wide === undefined) return "absent";
  if (refusals(narrow, wide).length > 0) return "no";
  return refusals(wide, narrow).length > 0 ? "subset" : "same";
}

const widestEnum = (schema: Schema): number =>
  Math.max(
    schema.enum?.length ?? 1,
    ...Object.values(schema.properties ?? {}).map(widestEnum),
    ...(schema.items ? [widestEnum(schema.items)] : []),
  );

// Longer than any maxLength of the three versions.
const unbounded = 1000;

function witness(schema: Schema, member: number, full: boolean): unknown {
  switch (schema.type) {
    case "object":
      return Object.fromEntries(
        Object.entries(schema.properties ?? {})
          .filter(([name]) => full || schema.required?.includes(name))
          .map(([name, child]) => [name, witness(child, member, full)]),
      );
    case "array": {
      const length = full ? Math.max(1, schema.minItems ?? 0) : (schema.minItems ?? 0);
      const items = schema.items;
      return Array.from({ length }, () => items && witness(items, member, full));
    }
    case "boolean":
      return member % 2 === 0;
    case "integer":
    case "number":
      return schema.minimum ?? -1;
    case "string":
      if (schema.enum) return schema.enum[member % schema.enum.length];
      if (schema.format === "date-time") return "2026-11-23T10:00:00Z";
      if (schema.format === "uri") return "https://example.org/file";
      return "x".repeat(schema.maxLength ?? unbounded);
  }
}

/**
 * Payloads at the bounds of `schema`: every member of every enumeration, the
 * longest strings, the lowest numbers, with all the properties and with the
 * required ones only.
 */
export const witnesses = (schema: Schema): unknown[] => [
  witness(schema, 0, false),
  ...Array.from({ length: widestEnum(schema) }, (_, member) => witness(schema, member, true)),
];

/** A node of a schema, before and after the rules; no `effective` when they refuse it. */
export interface Field {
  readonly plain: Schema;
  readonly effective: Schema | undefined;
  readonly required?: boolean;
}
/** A field of one version: `undefined` when its action or its parent is absent. */
type Cell = Field | "absent" | undefined;

const bounds = [
  ["maxLength", "max"],
  ["minimum", "min"],
  ["maximum", "up to"],
  ["multipleOf", "multiple of"],
  ["minItems", "min items"],
  ["maxItems", "max items"],
] as const;

function describeCell(cell: Cell, shared: readonly string[]): string {
  if (cell === undefined) return "—";
  if (cell === "absent") return "absent";
  const { plain, effective, required } = cell;
  const parts: string[] = [plain.format ?? plain.type];
  if (plain.enum) {
    const own = plain.enum.filter((member) => !shared.includes(member));
    parts[0] = ["enum", ...(own.length > 0 ? [`+ ${own.join(", ")}`] : [])].join(" ");
  }
  for (const [keyword, label] of bounds) {
    const value = effective?.[keyword] ?? plain[keyword];
    const rule = value === plain[keyword] ? "" : " (rule)";
    if (value !== undefined) parts.push(`${label} ${value}${rule}`);
  }
  if (effective === undefined) parts.push("refused (rule)");
  const presence = required === undefined ? "" : required ? "required " : "optional ";
  return presence + parts.join(", ");
}

const childOf = (cell: Cell, name: string): Cell => {
  if (cell === undefined || cell === "absent" || !cell.plain.properties) return undefined;
  const plain = cell.plain.properties[name];
  if (plain === undefined) return "absent";
  const effective = cell.effective?.properties?.[name];
  return { plain, effective, required: cell.plain.required?.includes(name) ?? false };
};
const itemsOf = (cell: Cell): Cell => {
  if (cell === undefined || cell === "absent" || !cell.plain.items) return undefined;
  return { plain: cell.plain.items, effective: cell.effective?.items };
};

/**
 * One row per pointer where `cells`, one per version, differ. The versions that
 * lack the parent are not compared, so an absent subtree is one row.
 */
export function differences(cells: readonly Cell[], at = ""): string[][] {
  const compared = cells.filter((cell) => cell !== undefined);
  if (compared.length < 2) return [];
  const fields = compared.filter((cell) => cell !== "absent");
  const enums = fields.flatMap(({ plain }) => (plain.enum ? [plain.enum] : []));
  const shared = (enums[0] ?? []).filter((member) => enums.every((list) => list.includes(member)));
  const texts = cells.map((cell) => describeCell(cell, shared));
  const differ = new Set(texts.filter((_, index) => cells[index] !== undefined)).size > 1;
  const names = new Set(fields.flatMap(({ plain }) => Object.keys(plain.properties ?? {})));
  return [
    ...(differ ? [[at, ...texts]] : []),
    ...[...names].flatMap((name) =>
      differences(
        cells.map((cell) => childOf(cell, name)),
        `${at}/${name}`,
      ),
    ),
    ...(fields.some(({ plain }) => plain.items) ? differences(cells.map(itemsOf), `${at}/*`) : []),
  ];
}
