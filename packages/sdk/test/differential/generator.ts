// Random, shrinkable instances of an OCPP schema: values meant to be valid, one
// or several mutations of them, and arbitrary JSON. Never an oracle: only the
// comparison of both validators decides what is valid. An instance stays far
// below the engine bounds (100 issues, 64 levels).
import fc from "fast-check";

import { inventory, replacements, resolve, validInstance } from "./instances.js";
import type { SchemaNode } from "./instances.js";

type JsonObject = Readonly<Record<string, unknown>>;

/** The key of an array item in a mutation path; `pick` chooses the item. */
const ITEM = Symbol("item");

interface Site {
  readonly path: readonly (string | typeof ITEM)[];
  readonly node: SchemaNode;
}

interface Mutation extends Site {
  readonly pick: number;
  readonly change: (value: unknown) => unknown;
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const MAX_ITEMS = 3;
const MAX_MUTATIONS = 4;

/** One-code-point fillers: ASCII, BMP, astral, and each lone surrogate. */
const FILLERS = ["x", "\u{1F50C}", "\u00E9", "\uD83D", "\uDD0C"] as const;

/** fast-check's `binary` unit has no lone surrogate. */
const unit = fc.oneof(
  { arbitrary: fc.constantFrom(...FILLERS), weight: 3 },
  { arbitrary: fc.string({ minLength: 1, maxLength: 1 }), weight: 2 },
  { arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }), weight: 2 },
);

const shortText = (maxLength: number) => fc.string({ unit, maxLength: Math.min(maxLength, 6) });

/**
 * A string of exactly one of `lengths` code points, built from one repeated
 * filler: a uniform length would never land on an OCPP limit, and an array of
 * 2500 random units would be slow to generate and to shrink.
 */
const exactText = (lengths: readonly number[]) =>
  fc
    .tuple(fc.constantFrom(...lengths), fc.constantFrom(...FILLERS), shortText(4))
    .map(([length, filler, prefix]) => {
      const start = [...prefix].slice(0, length);
      return start.join("") + filler.repeat(length - start.length);
    });

const text = (maxLength = 20) =>
  fc.oneof(
    { arbitrary: shortText(maxLength), weight: 6 },
    { arbitrary: exactText([Math.max(0, maxLength - 1), maxLength]), weight: 1 },
  );

const digits = (length: number) => (value: number) => String(value).padStart(length, "0");
const integerText = (min: number, max: number, length = 2) =>
  fc.integer({ min, max }).map(digits(length));
const fraction = fc
  .array(fc.nat(9), { maxLength: 18 })
  .map((values) => (values.length === 0 ? "" : `.${values.join("")}`));

/** RFC 3339 §5.6 date-times whose every field is in range. */
const dateTime = fc
  .tuple(
    integerText(0, 9999, 4),
    integerText(1, 12),
    integerText(1, 28),
    fc.constantFrom("T", "t"),
    fc.tuple(integerText(0, 23), integerText(0, 59), integerText(0, 59)),
    fraction,
    fc.oneof(
      fc.constantFrom("Z", "z"),
      fc
        .tuple(fc.constantFrom("+", "-"), integerText(0, 23), integerText(0, 59))
        .map(([sign, hour, minute]) => `${sign}${hour}:${minute}`),
    ),
  )
  .map(
    ([year, month, day, separator, time, secfrac, offset]) =>
      `${year}-${month}-${day}${separator}${time.join(":")}${secfrac}${offset}`,
  );

/** The shape of RFC 3339 §5.6 with any digits in its two-digit fields. */
const looseDateTime = fc
  .tuple(
    fc.tuple(integerText(0, 9999, 4), integerText(0, 13), integerText(0, 32)),
    fc.tuple(integerText(0, 99), integerText(0, 99), integerText(0, 99)),
    fraction,
    fc.oneof(
      fc.constant("Z"),
      fc
        .tuple(fc.constantFrom("+", "-"), integerText(0, 99), integerText(0, 99))
        .map(([sign, hour, minute]) => `${sign}${hour}:${minute}`),
    ),
  )
  .map(([date, time, secfrac, offset]) => `${date.join("-")}T${time.join(":")}${secfrac}${offset}`);

const unreserved = fc.constantFrom(..."aZ0-._~!$&'()*+,;=", "%41", "%e9");
const uriText = (extra: string, maxLength = 4) =>
  fc.string({
    unit: fc.oneof(unreserved, ...[...extra].map((char) => fc.constant(char))),
    maxLength,
  });
const prefixed = (prefix: string, arbitrary: fc.Arbitrary<string>) =>
  fc.option(
    arbitrary.map((value) => prefix + value),
    { nil: "" },
  );
const segments = fc
  .array(uriText(":@"), { maxLength: 2 })
  .map((parts) => parts.map((part) => `/${part}`).join(""));
const authority = fc
  .tuple(
    fc.option(
      uriText(":").map((value) => `${value}@`),
      { nil: "" },
    ),
    fc.oneof(
      uriText(""),
      fc.ipV4(),
      fc.ipV6().map((value) => `[${value}]`),
    ),
    prefixed(":", fc.nat(65535).map(String)),
  )
  .map((parts) => parts.join(""));

/** RFC 3986 §3 URIs, every component present or absent. */
const uri = fc
  .tuple(
    fc.constantFrom("http", "urn", "a+b.c-1"),
    fc.oneof(
      fc.tuple(authority, segments).map(([host, path]) => `//${host}${path}`),
      // Without an authority, the path cannot start with two slashes.
      fc.tuple(uriText("@"), segments).map(([first, path]) => (first === "" ? "a" : first) + path),
    ),
    prefixed("?", uriText("/?:@")),
    prefixed("#", uriText("/?:@")),
  )
  .map(([scheme, hierarchy, query, hash]) => `${scheme}:${hierarchy}${query}${hash}`);

/** One character of `source` replaced, inserted or removed. */
const edited = (source: fc.Arbitrary<string>, alphabet: string) =>
  fc
    .tuple(source, fc.nat(), fc.constantFrom(...alphabet, ""), fc.nat(1))
    .map(([value, position, character, removed]) => {
      const start = position % (value.length + 1);
      return value.slice(0, start) + character + value.slice(start + removed);
    });

const FORMATS: Readonly<
  Record<string, { readonly valid: fc.Arbitrary<string>; readonly any: fc.Arbitrary<string> }>
> = {
  "date-time": {
    valid: dateTime,
    any: fc.oneof(looseDateTime, edited(dateTime, "09+-:.TtZz ,x")),
  },
  uri: { valid: uri, any: edited(uri, "a1:/?#[]@%. \u00E9\n") },
};

function formatOf(node: SchemaNode) {
  const format = node.format === undefined ? undefined : FORMATS[node.format];
  if (node.format !== undefined && format === undefined) {
    throw new Error(`The generator does not support the format ${node.format}`);
  }
  return format;
}

function number(node: SchemaNode): fc.Arbitrary<number> {
  const bounds = [node.minimum, node.maximum].filter((bound) => bound !== undefined);
  const { minimum: min = Math.min(-1e6, node.maximum ?? 0) } = node;
  const { maximum: max = Math.max(1e6, node.minimum ?? 0) } = node;
  if (node.type === "integer") return fc.integer({ min, max });
  const tenths = fc.integer({ min: min * 10, max: max * 10 }).map((value) => value / 10);
  const any = node.multipleOf === undefined ? [fc.double({ min, max, noNaN: true })] : [];
  return fc.oneof(tenths, ...any, ...bounds.map((bound) => fc.constant(bound)));
}

/** Names that unknown and vendor-specific properties take, prototype members included. */
const propertyName = fc.oneof(
  fc.constantFrom("vendorSpecific", "customData", "toString", "__proto__", "a/b~c", ""),
  shortText(4),
);

/** Arbitrary JSON, at most 3 levels of at most 3 members. */
const json = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { depthSize: "small", maxDepth: 3, withCrossShrink: true },
    fc.constantFrom<unknown>(null, true, false, 0, 1.5, ""),
    shortText(6),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.array(tie("value"), { maxLength: 3 }),
    fc.dictionary(propertyName, tie("value"), { maxKeys: 3, noNullPrototype: true }),
  ),
})).value;

/** Values meant to be valid, per node, so that shared definitions are built once. */
function validArbitraries(root: SchemaNode): (node: SchemaNode) => fc.Arbitrary<unknown> {
  const cache = new Map<SchemaNode, fc.Arbitrary<unknown>>();
  const build = (schema: SchemaNode): fc.Arbitrary<unknown> => {
    if (schema.enum !== undefined) return fc.constantFrom(...schema.enum);
    switch (schema.type) {
      case "object": {
        const properties = schema.properties ?? {};
        const declared = fc.record(
          Object.fromEntries(Object.entries(properties).map(([name, child]) => [name, of(child)])),
          {
            requiredKeys: (schema.required ?? []).filter((name) => Object.hasOwn(properties, name)),
            noNullPrototype: true,
          },
        );
        if (schema.additionalProperties === false) return declared;
        const extra = fc.dictionary(propertyName, json, { maxKeys: 2, noNullPrototype: true });
        return fc.tuple(declared, extra).map(([own, other]) => ({ ...other, ...own }));
      }
      case "array": {
        const minLength = schema.minItems ?? 0;
        const maxLength = Math.min(schema.maxItems ?? Infinity, minLength + MAX_ITEMS - 1);
        return fc.array(of(schema.items ?? {}), { minLength, maxLength });
      }
      case "string":
        return formatOf(schema)?.valid ?? text(schema.maxLength);
      case "integer":
      case "number":
        return number(schema);
      case "boolean":
        return fc.boolean();
      case undefined:
        return json;
      default:
        throw new Error(`The generator does not support the type ${schema.type}`);
    }
  };
  const of = (node: SchemaNode): fc.Arbitrary<unknown> => {
    const schema = resolve(node, root);
    let arbitrary = cache.get(schema);
    if (arbitrary === undefined) {
      arbitrary = build(schema);
      cache.set(schema, arbitrary);
    }
    return arbitrary;
  };
  return of;
}

function sites(root: SchemaNode): readonly Site[] {
  const found: Site[] = [];
  const visit = (node: SchemaNode, path: Site["path"]): void => {
    const schema = resolve(node, root);
    found.push({ path, node: schema });
    for (const [name, child] of Object.entries(schema.properties ?? {})) {
      visit(child, [...path, name]);
    }
    if (schema.items !== undefined) visit(schema.items, [...path, ITEM]);
  };
  visit(root, []);
  return found;
}

/** The keywords that a random value seldom violates alone. */
const BOUNDS = ["minimum", "maximum", "multipleOf", "minItems", "maxItems"] as const;

/** Values around the bounds of `node`, and arrays of `item` just out of them. */
function boundaries(node: SchemaNode, item: unknown): readonly unknown[] {
  const numbers = [node.minimum, node.maximum]
    .filter((bound) => bound !== undefined)
    .flatMap((bound) => [bound - 1, bound + 1, bound - 0.1, bound + 0.1]);
  const lengths = [(node.minItems ?? 0) - 1, (node.maxItems ?? -2) + 1];
  const arrays = lengths
    .filter((length) => length >= 0)
    .map((length) => Array.from({ length }, () => item));
  return [...numbers, ...arrays];
}

/** What a mutation does to the value of `node`; some results are valid too. */
function changes(node: SchemaNode, root: SchemaNode): fc.Arbitrary<Mutation["change"]> {
  // One minimal item: `replacements` repeats it up to past `maxItems`, which is 1025 items.
  const sample =
    node.type === "array" ? [validInstance(node.items ?? {}, "minimal", root)] : undefined;
  const base = sample ?? validInstance(node, "minimal", root);
  const values: fc.Arbitrary<unknown>[] = [fc.constantFrom(...replacements(node, base)), json];
  const around = boundaries(node, sample?.[0]);
  if (around.length > 0) values.push(fc.constantFrom(...around), fc.constantFrom(...around));
  if (node.type === "string") {
    const { maxLength } = node;
    if (maxLength === undefined) values.push(shortText(20));
    else {
      const lengths = [maxLength - 1, maxLength, maxLength + 1].filter((length) => length >= 0);
      values.push(exactText(lengths), exactText(lengths));
    }
    const format = formatOf(node);
    if (format !== undefined) values.push(format.any, format.any);
  }
  if (node.type === "integer" || node.type === "number") {
    const magnitude = fc.integer({ min: -(10 ** 9), max: 10 ** 9 });
    values.push(
      fc.double({ noNaN: true, noDefaultInfinity: true }),
      fc.tuple(magnitude, fc.constantFrom(1, 10, 100)).map(([value, scale]) => value / scale),
    );
  }
  const replaced = fc.oneof(...values).map((value) => () => value);
  if (node.type !== "object") return replaced;
  const added = fc.tuple(propertyName, json).map(([name, value]) => (object: unknown) => ({
    ...(object as JsonObject),
    [name]: value,
  }));
  const names = Object.keys(node.properties ?? {});
  if (names.length === 0) return fc.oneof(replaced, added);
  const removed = fc
    .constantFrom(...(node.required ?? []), ...names)
    .map(
      (removedName) => (object: unknown) =>
        Object.fromEntries(
          Object.entries(object as JsonObject).filter(([name]) => name !== removedName),
        ),
    );
  return fc.oneof(replaced, added, removed, removed);
}

/** Applies one mutation, adding the optional ancestors it needs. */
function mutate(root: SchemaNode, instance: unknown, mutation: Mutation): unknown {
  const visit = (node: SchemaNode, current: unknown, depth: number): unknown => {
    const schema = resolve(node, root);
    const value = current === undefined ? validInstance(schema, "minimal", root) : current;
    const key = mutation.path[depth];
    // An earlier mutation may have put another type here: leave it in place.
    if (schema.type === "object" && !isObject(value))
      return key === undefined ? mutation.change({}) : value;
    if (key === undefined) return mutation.change(value);
    if (key === ITEM) {
      if (!Array.isArray(value)) return value;
      const index = value.length === 0 ? 0 : mutation.pick % value.length;
      const item = visit(schema.items ?? {}, value[index], depth + 1);
      return value.length === 0 ? [item] : value.with(index, item);
    }
    const object = value as JsonObject;
    const own = Object.hasOwn(object, key) ? object[key] : undefined;
    return { ...object, [key]: visit(schema.properties?.[key] ?? {}, own, depth + 1) };
  };
  return visit(root, instance, 0);
}

/** Instances of one schema; throws on a schema the generator does not support. */
export function instances(root: SchemaNode): {
  readonly valid: fc.Arbitrary<unknown>;
  readonly mutated: fc.Arbitrary<unknown>;
  readonly arbitrary: fc.Arbitrary<unknown>;
  /** A single mutation, of a node that carries `keyword`; the schema must have one. */
  readonly aimed: (keyword: string) => fc.Arbitrary<unknown>;
} {
  inventory(root);
  const of = validArbitraries(root);
  const valid = of(root);
  const changesOf = new Map<SchemaNode, fc.Arbitrary<Mutation["change"]>>();
  const mutationAt = (candidates: readonly Site[]) =>
    fc.tuple(fc.constantFrom(...candidates), fc.nat(MAX_ITEMS)).chain(([site, pick]) => {
      let change = changesOf.get(site.node);
      if (change === undefined) {
        change = changes(site.node, root);
        changesOf.set(site.node, change);
      }
      return change.map((apply): Mutation => ({ ...site, pick, change: apply }));
    });
  const all = sites(root);
  const bounded = all.filter(({ node }) => BOUNDS.some((keyword) => node[keyword] !== undefined));
  // A bounded node is one among dozens: without a bias, its bound is seldom tried.
  const anyMutation = fc.oneof(
    { arbitrary: mutationAt(all), weight: 3 },
    ...(bounded.length === 0 ? [] : [{ arbitrary: mutationAt(bounded), weight: 1 }]),
  );
  const mutatedBy = (minLength: number, maxLength: number, mutation = anyMutation) =>
    fc.tuple(valid, fc.array(mutation, { minLength, maxLength })).map(([instance, list]) =>
      // Ancestors first, so that a mutation does not erase a deeper one.
      list
        .toSorted((left, right) => left.path.length - right.path.length)
        .reduce((value: unknown, change) => mutate(root, value, change), instance),
    );
  const names = Object.fromEntries(Object.keys(root.properties ?? {}).map((name) => [name, json]));
  return {
    valid,
    // Two independent objections hide a disagreement about one of them, so most
    // instances carry a single mutation.
    mutated: fc.oneof(
      { arbitrary: mutatedBy(1, 1), weight: 2 },
      { arbitrary: mutatedBy(2, MAX_MUTATIONS), weight: 1 },
    ),
    arbitrary: fc.oneof(json, fc.record(names, { requiredKeys: [], noNullPrototype: true })),
    aimed: (keyword) =>
      mutatedBy(1, 1, mutationAt(all.filter(({ node }) => Object.hasOwn(node, keyword)))),
  };
}
