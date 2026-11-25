// Atypical JavaScript objects made from a plain frame: what encodeFrame has to
// project (docs/ocpp-j-codec.md, "JSON projection") or refuse ("Encoder
// checks"). Each one is built next to its twin, made of ordinary objects, arrays
// and data only, which gives its projection: the encoder has no part in it.
type Container = unknown[] | Record<string, unknown>;

const places = ["envelope", "root", "nested"] as const;
type Place = (typeof places)[number];
/** The frame itself, its elements, and anything inside these; or all of them. */
export type Scope = Place | "everywhere";

interface Context {
  /** Any JSON value. */
  readonly other: unknown;
  /** Selects one of several values. */
  readonly pick: <T>(values: readonly T[]) => T;
  /** Independent of `pick`, so that every pair of values exists. */
  readonly secondPick: <T>(values: readonly T[]) => T;
  /**
   * Reads as `first`, then as something else. The contract reads each value
   * once, so only `first` may be emitted, and a second read is a failure.
   */
  readonly once: (first: unknown, later?: unknown) => () => unknown;
  /** One object for the whole frame, unstable so that a second visit shows. */
  readonly shared: object;
  readonly sharedTwin: object;
}

export interface Transformation {
  readonly name: string;
  readonly places: readonly Place[];
  /** Whether the codec page refuses the result; the twin is then that of the source. */
  readonly refused: boolean;
  /** At envelope level, gives an element its own reason, like any wrong value. */
  readonly wrongElement?: boolean;
  /** Acts on members only: an empty container is left as it is, and not counted. */
  readonly needsMembers?: boolean;
  /**
   * Transforms a container of its own, and its twin in place when they differ;
   * `undefined` when it does not apply.
   */
  readonly apply: (value: Container, context: Context, twin: Container) => object | undefined;
}

function define(target: object, key: PropertyKey, get: () => unknown, enumerable = true): void {
  Object.defineProperty(target, key, { get, enumerable, configurable: true });
}

function hide(target: object, key: PropertyKey, value: unknown): void {
  Object.defineProperty(target, key, { value, configurable: true });
}

/** An array that lies to whatever reads it by anything but its indices. */
class VendorArray extends Array<unknown> {
  override *[Symbol.iterator](): ArrayIterator<unknown> {
    yield "iterated";
  }
  override map(): never {
    throw new Error("mapped");
  }
  get toJSON() {
    return "not callable";
  }
}

/** `value` as an instance of a subclass of `Array`. */
const subclassed = (value: Container, subclass: new () => unknown[]) =>
  Array.isArray(value) ? Object.assign(new subclass(), value) : undefined;

function unstableProxy(target: Container, { once }: Context): object {
  const getters = new Map<PropertyKey, () => unknown>();
  let listed = false;
  return new Proxy(target, {
    get(object, key, receiver) {
      let get = getters.get(key);
      if (!get) {
        const first: unknown = Reflect.get(object, key, receiver);
        get = key === "length" ? once(first, 0) : once(first);
        getters.set(key, get);
      }
      return get();
    },
    ownKeys(object) {
      const keys = listed ? [] : Reflect.ownKeys(object);
      listed = true;
      return keys;
    },
  });
}

function withToJson(value: Container, { other, pick }: Context): object | undefined {
  const toJSON = () => other;
  const variants: readonly (() => object | undefined)[] = [
    () => Object.assign(value, { toJSON }),
    () => (hide(value, "toJSON", toJSON), value),
    () => (define(value, "toJSON", () => toJSON, false), value),
    () =>
      new Proxy(value, {
        get: (object, key, receiver) =>
          key === "toJSON" ? toJSON : (Reflect.get(object, key, receiver) as unknown),
      }),
    () =>
      subclassed(
        value,
        class extends Array<unknown> {
          toJSON() {
            return other;
          }
        },
      ) ?? (hide(value, "toJSON", toJSON), value),
  ];
  return pick(variants)();
}

function throwing(value: Container, { other, pick }: Context): object {
  const fail = (): never => {
    throw other;
  };
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable(value, {});
    revoke();
    return proxy;
  };
  const [key] = Object.keys(value);
  return pick<() => object>([
    revoked,
    () => new Proxy(value, { get: fail }),
    // The encoder lists the keys of objects only.
    () => new Proxy(value, Array.isArray(value) ? { get: fail } : { ownKeys: fail }),
    () => new Proxy(value, Array.isArray(value) ? { get: fail } : { getPrototypeOf: fail }),
    () => (key === undefined ? revoked() : (define(value, key, fail), value)),
  ])();
}

export const transformations: readonly Transformation[] = [
  {
    name: "null prototype",
    places,
    refused: false,
    apply: (value) => Object.setPrototypeOf(value, null) as object,
  },
  {
    name: "array subclass",
    places: ["envelope", "nested"],
    refused: false,
    apply: (value) => subclassed(value, VendorArray),
  },
  {
    name: "stable getters",
    places,
    refused: false,
    needsMembers: true,
    apply(value) {
      for (const [key, member] of Object.entries(value)) define(value, key, () => member);
      return value;
    },
  },
  {
    name: "unstable getters",
    places,
    refused: false,
    needsMembers: true,
    apply(value, { once }) {
      for (const [key, member] of Object.entries(value)) define(value, key, once(member));
      return value;
    },
  },
  {
    name: "transparent Proxy",
    places,
    refused: false,
    apply: (value) => new Proxy(value, {}),
  },
  { name: "unstable Proxy", places, refused: false, needsMembers: true, apply: unstableProxy },
  {
    name: "hidden properties",
    places,
    refused: false,
    apply(value, { other, pick }) {
      const hidden = pick([undefined, 1n, () => other, Number.NaN, new Date(0)]);
      Object.assign(value, { [Symbol("meta")]: hidden });
      hide(value, "hidden", hidden);
      const unread = () => {
        throw new Error("hidden property read");
      };
      define(value, "unread", unread, false);
      // Not an index, though enumerable.
      if (Array.isArray(value)) Object.assign(value, { meta: hidden });
      // A generated `toJSON` member stays: not callable, it is data.
      if (!Object.hasOwn(value, "toJSON")) hide(value, "toJSON", other);
      return value;
    },
  },
  {
    name: "shared references",
    places: ["root", "nested"],
    refused: false,
    apply(value, { shared, sharedTwin }, twin) {
      for (const [container, member] of [
        [value, shared],
        [twin, sharedTwin],
      ] as const) {
        if (Array.isArray(container)) container.push(member, member);
        else Object.assign(container, { shared: member, again: [member] });
      }
      return value;
    },
  },
  { name: "callable toJSON", places, refused: true, apply: withToJson },
  { name: "throwing read", places, refused: true, apply: throwing },
  {
    name: "wrong first read",
    places,
    refused: true,
    wrongElement: true,
    apply(value, { once, pick, secondPick, other }) {
      const keys = Object.keys(value);
      const key = keys.length > 0 ? pick(keys) : "0";
      const numbers = [Number.NaN, Number.POSITIVE_INFINITY, 1n];
      const wrong = secondPick([undefined, ...numbers, () => other, Symbol("s"), new Date(0)]);
      define(value, key, once(wrong, (value as Record<string, unknown>)[key] ?? other));
      return value;
    },
  },
  {
    name: "hole",
    places: ["envelope", "nested"],
    refused: true,
    wrongElement: true,
    apply(value, { pick }) {
      if (!Array.isArray(value)) return undefined;
      if (value.length === 0) value.length = 1;
      else Reflect.deleteProperty(value, pick(Object.keys(value)));
      return value;
    },
  },
  {
    name: "cycle",
    places: ["root", "nested"],
    refused: true,
    apply(value, { pick }) {
      const cycle = pick([value, [value], { value }]);
      if (Array.isArray(value)) value.push(cycle);
      else Object.assign(value, { cycle });
      return value;
    },
  },
  {
    name: "foreign prototype",
    places: ["root", "nested"],
    refused: true,
    apply: (value, { pick, other }) =>
      Array.isArray(value)
        ? undefined
        : (Object.setPrototypeOf(
            value,
            pick<object>([{}, Date.prototype, Object.create(null) as object, [other]]),
          ) as object),
  },
];

export const scopesOf = (transformation: Transformation): readonly Scope[] => [
  ...transformation.places,
  "everywhere",
];

export interface Atypical {
  readonly frame: readonly unknown[];
  readonly transformation: Transformation;
  readonly scope: Scope;
  /** Wraps every container in one more Proxy, without any trap. */
  readonly proxied: boolean;
  readonly other: unknown;
  readonly pick: number;
  readonly secondPick: number;
}

export interface Dressed {
  readonly value: object;
  /** The JSON projection of `value`: ordinary objects and data, nothing shared. */
  readonly projection: unknown;
  /** How many containers were transformed. */
  readonly applied: number;
  /** Whether an unstable value has been read again so far. */
  readonly reread: () => boolean;
}

/** Transforms the containers of a JSON frame that are in scope, innermost first. */
export function dress(atypical: Atypical): Dressed {
  const { transformation, scope, proxied, other } = atypical;
  let applied = 0;
  let reread = false;
  const pick = <T>(values: readonly T[]) => values[atypical.pick % values.length] as T;
  const secondPick = <T>(values: readonly T[]) => values[atypical.secondPick % values.length] as T;
  const once: Context["once"] = (
    first,
    later = pick<unknown>([undefined, other, () => other, { toJSON: () => other }, 1n]),
  ) => {
    let read = false;
    return () => {
      reread ||= read;
      const value = read ? later : first;
      read = true;
      return value;
    };
  };
  const shared = {};
  define(shared, "once", once(other));
  const context: Context = { other, pick, secondPick, once, shared, sharedTwin: { once: other } };

  function build(plain: unknown, depth: number): readonly [value: unknown, twin: unknown] {
    if (typeof plain !== "object" || plain === null) return [plain, plain];
    const members = Object.entries(plain).map(
      ([key, member]) => [key, ...build(member, depth + 1)] as const,
    );
    // `fromEntries` keeps an own `__proto__` key.
    const make = (index: 1 | 2): Container =>
      Array.isArray(plain)
        ? members.map((member) => member[index])
        : Object.fromEntries(members.map((member) => [member[0], member[index]]));
    const twin = make(2);
    const place = places[depth] ?? "nested";
    const inScope =
      transformation.places.includes(place) &&
      (scope === "everywhere" || scope === place) &&
      !(transformation.needsMembers && members.length === 0);
    const transformed = inScope ? transformation.apply(make(1), context, twin) : undefined;
    if (transformed) applied++;
    const value = transformed ?? make(1);
    return [proxied ? new Proxy(value, {}) : value, twin];
  }

  const [value, twin] = build(atypical.frame, 0);
  // The twin holds ordinary objects and JSON data only, for which JSON itself
  // gives the projection.
  const projection = JSON.parse(JSON.stringify(twin)) as unknown;
  return { value: value as object, projection, applied, reread: () => reread };
}
