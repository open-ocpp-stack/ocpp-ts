/** Whether `value` and every object reachable from it are frozen; `value` must be acyclic. */
export function isDeepFrozen(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return true;
  }
  return Object.isFrozen(value) && Object.values(value).every(isDeepFrozen);
}
