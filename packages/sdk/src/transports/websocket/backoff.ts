// The reconnection backoff of a station (J201 §5.4, J21 §5.4), as a function a
// connector calls before each attempt of a reconnection.

/** The options of {@link retryBackOff}, in milliseconds as the `Scheduler`. */
export interface RetryBackOffOptions {
  /** The wait before the first attempt, without its random part. */
  readonly waitMinimum: number;
  /** The bound, excluded, of the random part added to every attempt. */
  readonly randomRange: number;
  /** How many times the wait doubles at most: an integer. */
  readonly repeatTimes: number;
  /** Draws in `[0, 1)`: `globalThis.crypto.getRandomValues` by default. */
  readonly random?: () => number;
}

/** A uniform draw in `[0, 1)` from `globalThis.crypto`: a 32-bit integer over 2³². */
function cryptoRandom(): number {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
}

function checkNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`The ${name} of a backoff is a finite number of at least 0`);
  }
  return value;
}

/**
 * The delay, in milliseconds, before each attempt of a reconnection: `attempt`
 * is 1 for the first attempt after a connection was lost, and grows with each
 * failed attempt; a connection that opens starts again at 1.
 *
 * The delay is `waitMinimum * 2 ** min(attempt - 1, repeatTimes)`, plus
 * `random() * randomRange`, drawn again for every attempt and never doubled.
 * Interpretation of J201 §5.4 and J21 §5.4: "The first reconnection attempts
 * SHALL be after a back-off time of: RetryBackOffWaitMinimum seconds, plus a
 * random value with a maximum of RetryBackOffRandomRange seconds. After every
 * failed reconnection attempt the Charging Station SHALL double the previous
 * back-off time, with a maximum of RetryBackOffRepeatTimes, adding a new random
 * value with a maximum of RetryBackOffRandomRange seconds to every reconnection
 * attempt." The keys are in seconds (J201 §8.1–8.3, no default): multiply them
 * by 1000. OCPP 1.6 has no such keys: there, this is implementation policy.
 *
 * @throws TypeError when `waitMinimum` or `randomRange` is negative or not
 * finite, `repeatTimes` is not an integer of at least 0, the longest delay is
 * not finite, or `random` is not a function; the function it returns throws a
 * `TypeError` when `attempt` is not an integer of at least 1, or `random` draws
 * anything but a number in `[0, 1)`, and what `random` throws.
 */
export function retryBackOff(options: RetryBackOffOptions): (attempt: number) => number {
  const waitMinimum = checkNumber(options.waitMinimum, "waitMinimum");
  const randomRange = checkNumber(options.randomRange, "randomRange");
  const { repeatTimes, random = cryptoRandom } = options;
  if (!Number.isSafeInteger(repeatTimes) || repeatTimes < 0) {
    throw new TypeError("The repeatTimes of a backoff is an integer of at least 0");
  }
  if (!Number.isFinite(waitMinimum * 2 ** repeatTimes + randomRange)) {
    throw new TypeError("The longest delay of a backoff is not finite");
  }
  if (typeof random !== "function") {
    throw new TypeError("The random of a backoff is a function");
  }
  return (attempt) => {
    if (!Number.isSafeInteger(attempt) || attempt < 1) {
      throw new TypeError("The attempt of a backoff is an integer of at least 1");
    }
    const draw: unknown = random();
    // `-0 >= 0` holds: -0 draws like 0.
    if (typeof draw !== "number" || !(draw >= 0 && draw < 1)) {
      const given = typeof draw === "number" ? String(draw) : "no number";
      throw new TypeError(`The random of a backoff drew ${given}, not a number in [0, 1)`);
    }
    return waitMinimum * 2 ** Math.min(attempt - 1, repeatTimes) + draw * randomRange;
  };
}
