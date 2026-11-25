// The paths of compatibility rules: RFC 6901 pointers, with `*` for list items.

/** One step of a path: a property name, or `null` for every item of a list. */
type PathStep = string | null;

/** A parsed path: the way to the objects, and the property it names in them. */
export interface RulePath {
  readonly parents: readonly PathStep[];
  readonly property: string;
}

/**
 * Whether a rule may name this property. `__proto__` is refused: no OCPP
 * payload has it, and assigning it changes a prototype.
 */
export const isPropertyName = (name: unknown): name is string =>
  typeof name === "string" && name !== "" && name !== "__proto__";

/** RFC 6901 §4 escapes: `~1` first, so that `~01` reads as `~1`. */
const unescape = (token: string) => token.replaceAll("~1", "/").replaceAll("~0", "~");

// A token of digits, or `-`, is a list index in RFC 6901: rules have none.
const token = /^(?!(?:\d+|-)$)(?:[^~]|~[01])+$/su;

/** Parses a path, or gives `undefined` when it is not one. */
export function parsePath(path: unknown): RulePath | undefined {
  if (typeof path !== "string") {
    return undefined;
  }
  const [root, ...tokens] = path.split("/");
  const steps: PathStep[] = [];
  for (const text of tokens) {
    const step = text === "*" ? null : unescape(text);
    if (step !== null && !(token.test(text) && isPropertyName(step))) {
      return undefined;
    }
    steps.push(step);
  }
  const property = steps.pop();
  return root === "" && typeof property === "string" ? { parents: steps, property } : undefined;
}
