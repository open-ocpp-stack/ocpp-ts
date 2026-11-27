// The handlers that outlive their connection, counted over the connections of an endpoint.

/** The bound of the handlers that outlived their connection that is reached. */
export type OrphanBound = "orphaned-per-identity" | "orphaned";

/** A handler counted from its start until it ends. */
export interface HeldHandler {
  /**
   * Counts it in the bound of the endpoint too, past the bound: its connection
   * has ended while it runs. Does nothing from the second call on, nor once
   * released.
   */
  orphan(): void;
  /** Its handler has ended, or never started. Does nothing from the second call on. */
  release(): void;
}

/** The handlers of the sessions of one station identity. */
export interface Orphans {
  /**
   * The bound reached, per identity first. Undefined while neither is.
   *
   * @param running The handlers of the asking session that have not ended: they
   * are held but do not count, the bounds of that session hold them already.
   */
  full(running: number): OrphanBound | undefined;
  /** Counts a handler that starts in a session of the identity. */
  hold(): HeldHandler;
}

/**
 * Counts, for an endpoint, the handlers that have not ended by station
 * identity, those of open sessions included, and in all those that outlived
 * their connection. An identity is forgotten with its last one.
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
      full(running: number): OrphanBound | undefined {
        if (countOf(identity) - running >= maxOrphanedPerIdentity) return "orphaned-per-identity";
        return total >= maxOrphaned ? "orphaned" : undefined;
      },
      hold() {
        byIdentity.set(identity, countOf(identity) + 1);
        let held = true;
        let orphaned = false;
        return Object.freeze({
          orphan() {
            if (!held || orphaned) return;
            orphaned = true;
            total += 1;
          },
          release() {
            if (!held) return;
            held = false;
            if (orphaned) total -= 1;
            const count = countOf(identity) - 1;
            if (count > 0) byIdentity.set(identity, count);
            else byIdentity.delete(identity);
          },
        });
      },
    });
}
