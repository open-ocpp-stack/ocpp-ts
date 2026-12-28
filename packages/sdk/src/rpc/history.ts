/** Remembers the last ids recorded, with what each one was used for. */
export interface History<Purpose> {
  /** Makes `messageId` the newest id, and replaces its purpose if it has one. */
  record(messageId: string, purpose: Purpose): void;
  get(messageId: string): Purpose | undefined;
  has(messageId: string): boolean;
  /** Forgets `messageId`, if recorded. */
  delete(messageId: string): void;
}

/**
 * Creates a history that forgets its oldest id to stay within `capacity`. The
 * ids of the two senders are unrelated: each needs a history of its own.
 *
 * @param capacity Throws a `RangeError` unless it is a safe integer from 1.
 */
export function createHistory<Purpose>(capacity = 256): History<Purpose> {
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError("The capacity of a history must be a safe integer from 1");
  }
  // From the oldest to the newest.
  const purposes = new Map<string, Purpose>();
  let newest: string | undefined;
  return Object.freeze({
    record(messageId: string, purpose: Purpose) {
      // The id of an operation that ends is most often the newest: it stays where it is.
      if (messageId !== newest) purposes.delete(messageId);
      purposes.set(messageId, purpose);
      newest = messageId;
      if (purposes.size <= capacity) return;
      // One id was added at most: one is over the capacity.
      for (const oldest of purposes.keys()) {
        purposes.delete(oldest);
        break;
      }
    },
    get: (messageId: string) => purposes.get(messageId),
    has: (messageId: string) => purposes.has(messageId),
    delete: (messageId: string) => void purposes.delete(messageId),
  });
}
