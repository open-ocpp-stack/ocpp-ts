// The paths of compatibility rules: RFC 6901 pointers, with `*` for list items.

/** One step of a path: a property name, or `null` for every item of a list. */
export type PathStep = string | null;

/** A parsed path: the way to the objects, and the property it names in them. */
export interface RulePath {
  readonly parents: readonly PathStep[];
  readonly property: string;
}

// Digits and `-` are a list index in RFC 6901, and `*` is every item: rules name
// none of them as a property. Nor `__proto__`: no OCPP payload has it, and
// assigning it changes a prototype.
const notAName = /^(?:\d*|-|\*|__proto__)$/;

/** Whether a rule may name this property, in its path or as its new name. */
export const isPropertyName = (name: unknown): name is string =>
  typeof name === "string" && !notAName.test(name);

/** RFC 6901 §4 escapes: `~1` first, so that `~01` reads as `~1`. */
const unescape = (token: string) => token.replaceAll("~1", "/").replaceAll("~0", "~");

// RFC 6901 §3: a `~` only starts an escape.
const badEscape = /~(?![01])/;

/**
 * Parses a path, or gives `undefined` when it is not one. The first token is a
 * name: a payload is an object, so it has no items.
 */
export function parsePath(path: unknown): RulePath | undefined {
  if (typeof path !== "string") {
    return undefined;
  }
  const [root, ...tokens] = path.split("/");
  const steps: PathStep[] = [];
  for (const text of tokens) {
    const step = text === "*" ? null : unescape(text);
    if (step !== null && (badEscape.test(text) || !isPropertyName(step))) {
      return undefined;
    }
    steps.push(step);
  }
  const property = steps.pop();
  return root === "" && steps[0] !== null && typeof property === "string"
    ? { parents: steps, property }
    : undefined;
}
