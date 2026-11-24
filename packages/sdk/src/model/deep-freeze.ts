// Internal, and without imports: every schema set entry point loads it.

/**
 * Freezes `value` and every object reachable from it, in place. The objects
 * already visited are tracked, rather than tested with `Object.isFrozen`, so
 * that a frozen object's mutable children are frozen too.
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
