// The comparison of two JSON values.

/**
 * Whether two values that `JSON.parse` gave are the same, whatever the order of the
 * properties of their objects. Not recursive: the depth is that of a peer's text.
 */
export function sameJson(one: unknown, other: unknown): boolean {
  const pairs: [unknown, unknown][] = [[one, other]];
  for (let pair = pairs.pop(); pair; pair = pairs.pop()) {
    const [left, right] = pair;
    if (left === right) continue;
    if (typeof left !== "object" || typeof right !== "object" || !left || !right) return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(right, key)) return false;
      pairs.push([left[key as keyof typeof left], right[key as keyof typeof right]]);
    }
  }
  return true;
}
