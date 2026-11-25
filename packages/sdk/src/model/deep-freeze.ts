// Internal, and without imports: every schema set entry point loads it.

/**
 * Freezes `value` in place, and recursively the objects that its own enumerable
 * string-keyed properties hold. It does not walk symbol keys, non-enumerable
 * properties, prototypes or `Map` and `Set` entries, and leaves functions as
 * they are. The objects already visited are tracked, rather than tested with
 * `Object.isFrozen`, so that a frozen object's mutable children are frozen too.
 */
export function deepFreeze<T>(value: T): T {
  const visited = new WeakSet<object>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null || visited.has(node)) return;
    visited.add(node);
    Object.freeze(node);
    for (const child of Object.values(node)) visit(child);
  };
  visit(value);
  return value;
}
