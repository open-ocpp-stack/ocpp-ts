// The checks of the limits a connector or a listener is given: an invalid one
// is a programmer error, thrown before any I/O (ADR 0001). The bounds are
// implementation policy: `ws` applies `maxPayload | 0`, and only when above 0,
// so a byte or count limit stays within 2^31 - 1.
import type { SocketLimits } from "./bridge.js";

const MAX_LIMIT = 2 ** 31 - 1;

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new TypeError(message);
}

const isInteger = (value: unknown, min: number): boolean =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= MAX_LIMIT;

/**
 * A copy of `given`, each limit read once and those undefined left out,
 * checked as those of a socket.
 *
 * @throws TypeError when `given` is not an object, `maxFrameBytes` or
 * `maxBufferedBytes` is not an integer from 1 to 2^31 - 1, `pingIntervalMs`
 * or `pongTimeoutMs` is not a finite number from 0, or `writeTimeoutMs` is
 * not one above 0.
 */
export function checkSocketLimits<L extends SocketLimits>(given: L | undefined, name: string): L {
  check(
    given === undefined || (typeof given === "object" && given !== null && !Array.isArray(given)),
    `The limits of a ${name} must be an object`,
  );
  // Without the limits given as undefined: a spread over the defaults would keep them.
  const limits = Object.fromEntries(
    Object.entries({ ...given }).filter(([, value]) => value !== undefined),
  ) as unknown as L;
  const { maxFrameBytes, maxBufferedBytes, pingIntervalMs, pongTimeoutMs, writeTimeoutMs } = limits;
  check(
    maxFrameBytes === undefined || isInteger(maxFrameBytes, 1),
    "maxFrameBytes must be an integer from 1 to 2^31 - 1",
  );
  check(
    maxBufferedBytes === undefined || isInteger(maxBufferedBytes, 1),
    "maxBufferedBytes must be an integer from 1 to 2^31 - 1",
  );
  checkDelay(pingIntervalMs, "pingIntervalMs", 0);
  checkDelay(pongTimeoutMs, "pongTimeoutMs", 0);
  checkDelay(writeTimeoutMs, "writeTimeoutMs", 0, true);
  return limits;
}

/** @throws TypeError when `value` is given and is not an integer from 0 to 2^31 - 1. */
export function checkCount(value: number | undefined, name: string): void {
  check(
    value === undefined || isInteger(value, 0),
    `${name} must be an integer from 0 to 2^31 - 1`,
  );
}

/**
 * @throws TypeError when `value` is given and is neither an integer from 1 to
 * 2^31 - 1 nor Infinity, which says "no maximum", as undefined does.
 */
export function checkLength(value: number | undefined, name: string): void {
  check(
    value === undefined || value === Number.POSITIVE_INFINITY || isInteger(value, 1),
    `${name} must be an integer from 1 to 2^31 - 1, or Infinity`,
  );
}

/**
 * @throws TypeError when `value` is given and is not a finite number from
 * `min`, or above it when `min` is excluded.
 */
export function checkDelay(
  value: number | undefined,
  name: string,
  min: number,
  exclusive = false,
): void {
  const valid =
    typeof value === "number" && Number.isFinite(value) && (exclusive ? value > min : value >= min);
  check(
    value === undefined || valid,
    `${name} must be a finite number of milliseconds ${exclusive ? "above" : "from"} ${min}`,
  );
}
