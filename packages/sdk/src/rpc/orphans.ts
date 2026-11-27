// The handlers that outlive their connection, counted over the connections of an endpoint.

/** The bound of the handlers that outlived their connection that is reached. */
export type OrphanBound = "orphaned-per-identity" | "orphaned";

/** The handlers that outlived the connections of one station identity. */
export interface Orphans {
  /** The bound reached, per identity first. Undefined while neither is. */
  full(): OrphanBound | undefined;
  /**
   * Counts a handler whose connection has ended, past the bounds too: it runs
   * already. Gives what releases it, once its handler has ended; it does
   * nothing from the second call on.
   */
  adopt(): () => void;
}

/**
 * Counts, for an endpoint, the handlers that outlived their connection, by
 * station identity and in all. An identity is forgotten with its last one.
 */
export function createOrphans({
  maxOrphaned,
  maxOrphanedPerIdentity,
}: {
  readonly maxOrphaned: number;
  readonly maxOrphanedPerIdentity: number;
}): (identity: string) => Orphans {
  let total = 0;
  const byIdentity = new Map<string, number>();
  const countOf = (identity: string): number => byIdentity.get(identity) ?? 0;
  return (identity) =>
    Object.freeze({
      full(): OrphanBound | undefined {
        if (countOf(identity) >= maxOrphanedPerIdentity) return "orphaned-per-identity";
        return total >= maxOrphaned ? "orphaned" : undefined;
      },
      adopt() {
        total += 1;
        byIdentity.set(identity, countOf(identity) + 1);
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          total -= 1;
          const count = countOf(identity) - 1;
          if (count > 0) byIdentity.set(identity, count);
          else byIdentity.delete(identity);
        };
      },
    });
}
