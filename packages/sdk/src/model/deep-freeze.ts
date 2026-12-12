// Internal, and without imports: every schema set entry point loads it.

/**
 * Freezes `value` in place, and the objects that its own enumerable string-keyed
 * properties hold, at any depth. It does not walk symbol keys, non-enumerable
 * properties, prototypes or `Map` and `Set` entries, and leaves functions as
 * they are. The objects already visited are tracked, rather than tested with
 * `Object.isFrozen`, so that a frozen object's mutable children are frozen too.
 * The walk keeps its own stack rather than the call stack: a value parsed from
 * the network may nest deeper than any recursion would survive.
 */
export function deepFreeze<T>(value: T): T {
  const visited = new WeakSet<object>();
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null || visited.has(node)) continue;
    visited.add(node);
    Object.freeze(node);
    for (const child of Object.values(node)) pending.push(child);
  }
  return value;
}
