// The reconnection backoff of a station (J201 §5.4, J21 §5.4): a base wait that
// doubles after each failed attempt up to a cap, plus a fresh random part.
import { describe, expect, it } from "vite-plus/test";

import { retryBackOff } from "../src/transports/websocket/backoff.js";

describe("retryBackOff", () => {
  it("doubles the base wait after each failed attempt, then keeps the last one", () => {
    const backoff = retryBackOff({
      waitMinimum: 1000,
      randomRange: 0,
      repeatTimes: 3,
      random: () => 0.5,
    });
    expect([1, 2, 3, 4, 5, 6, 100].map(backoff)).toStrictEqual([
      1000, 2000, 4000, 8000, 8000, 8000, 8000,
    ]);
  });

  it("adds a fresh random part to every attempt, never doubled", () => {
    const draws = [0, 0.5, 0.25, 0.75];
    const backoff = retryBackOff({
      waitMinimum: 1000,
      randomRange: 400,
      repeatTimes: 1,
      random: () => draws.shift() ?? 0,
    });
    expect([1, 1, 2, 3].map(backoff)).toStrictEqual([1000, 1200, 2100, 2300]);
  });

  it("never doubles with repeatTimes 0", () => {
    const backoff = retryBackOff({ waitMinimum: 500, randomRange: 0, repeatTimes: 0 });
    expect([1, 2, 10].map(backoff)).toStrictEqual([500, 500, 500]);
  });

  it("draws the random part from Math.random by default, below randomRange", () => {
    const backoff = retryBackOff({ waitMinimum: 100, randomRange: 50, repeatTimes: 2 });
    for (let i = 0; i < 100; i += 1) {
      const delay = backoff(1);
      expect(delay).toBeGreaterThanOrEqual(100);
      expect(delay).toBeLessThan(150);
    }
  });

  it("accepts a zero wait", () => {
    const backoff = retryBackOff({ waitMinimum: 0, randomRange: 0, repeatTimes: 5 });
    expect(backoff(3)).toBe(0);
  });

  it.each([
    ["a negative waitMinimum", { waitMinimum: -1, randomRange: 0, repeatTimes: 0 }],
    ["a non-finite waitMinimum", { waitMinimum: Number.NaN, randomRange: 0, repeatTimes: 0 }],
    ["a negative randomRange", { waitMinimum: 0, randomRange: -1, repeatTimes: 0 }],
    ["an infinite randomRange", { waitMinimum: 0, randomRange: Infinity, repeatTimes: 0 }],
    ["a negative repeatTimes", { waitMinimum: 0, randomRange: 0, repeatTimes: -1 }],
    ["a non-integer repeatTimes", { waitMinimum: 0, randomRange: 0, repeatTimes: 1.5 }],
    ["an infinite repeatTimes", { waitMinimum: 0, randomRange: 0, repeatTimes: Infinity }],
    ["a capped wait that is not finite", { waitMinimum: 1, randomRange: 0, repeatTimes: 1100 }],
  ])("throws a TypeError on %s", (_, options) => {
    expect(() => retryBackOff(options)).toThrow(TypeError);
  });

  it("throws a TypeError on a random that is not a function", () => {
    const options = { waitMinimum: 0, randomRange: 0, repeatTimes: 0, random: 0.5 };
    // @ts-expect-error The random part is drawn by a function.
    expect(() => retryBackOff(options)).toThrow(TypeError);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity])("throws a TypeError on attempt %s", (attempt) => {
    const backoff = retryBackOff({ waitMinimum: 1, randomRange: 0, repeatTimes: 0 });
    expect(() => backoff(attempt)).toThrow(TypeError);
  });
});
