// Helpers to build a payload step by step: every payload type is deeply readonly.

/** A list with one item at least, the type of a list whose schema has `minItems` 1. */
export type NonEmpty<T> = readonly [T, ...T[]];

/**
 * `T`, writable at every depth: what a payload is while it is being built. A draft
 * is assignable to `T`, so it is passed as it is once it is complete. Its lists take
 * `push`, and one that needs an item is created with its first item.
 */
export type Draft<T> = unknown extends T ? T : { -readonly [K in keyof T]: Draft<T[K]> };

/**
 * Whether `items` has one item at least, which narrows it to the type of a payload's
 * non-empty list: a list that `map` or `filter` gave does not show it by itself.
 */
export function isNonEmpty<T>(items: T[]): items is [T, ...T[]];
export function isNonEmpty<T>(items: readonly T[]): items is NonEmpty<T>;
export function isNonEmpty(items: readonly unknown[]): boolean {
  return items.length > 0;
}
