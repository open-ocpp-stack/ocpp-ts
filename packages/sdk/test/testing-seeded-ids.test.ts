import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { createSeededIds } from "../src/testing/index.js";
import { assertProperty, PROPERTY_TEST_TIMEOUT } from "./property-settings.js";

const RUNS = 1_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Any accepted seed, small ones and the ends of the range included. */
const seed = fc.oneof(fc.maxSafeInteger(), fc.integer({ min: -100, max: 100 }));

const sequence = (from: number, length: number): string[] => {
  const ids = createSeededIds(from);
  return Array.from({ length }, () => ids.next());
};

describe("seeded ids", { timeout: PROPERTY_TEST_TIMEOUT }, () => {
  it("pin the sequence of a seed", () => {
    // The published SplitMix64 outputs from the state 0, 0xe220a8397b1dcdaf first,
    // apart from the version and variant bits.
    expect(sequence(0, 2)).toEqual([
      "e220a839-7b1d-4daf-ae78-9e6aa1b965f4",
      "06c45d18-8009-454f-b88b-b8a8724c81ec",
    ]);
    expect(sequence(23, 2)).toEqual([
      "1c1faf9d-a39b-4dd2-9f3f-bd6ece046bc7",
      "6b06c944-849b-443c-9ec9-fbf2e6bc0510",
    ]);
  });

  it("give the same sequence for the same seed", async () => {
    const property = fc.property(seed, fc.integer({ min: 1, max: 50 }), (from, length) => {
      expect(sequence(from, length)).toEqual(sequence(from, length));
    });
    await assertProperty(property, RUNS);
  });

  it("give distinct UUID v4 shaped ids", async () => {
    const property = fc.property(seed, (from) => {
      const ids = sequence(from, 50);
      expect(new Set(ids).size).toBe(50);
      for (const id of ids) expect(id).toMatch(UUID_V4);
    });
    await assertProperty(property, RUNS);
  });

  it("share no id between distinct seeds", async () => {
    const property = fc.property(fc.uniqueArray(seed, { minLength: 2, maxLength: 2 }), (seeds) => {
      const ids = seeds.flatMap((from) => sequence(from, 50));
      expect(new Set(ids).size).toBe(100);
    });
    await assertProperty(property, RUNS);
  });

  it("use every bit and the sign of the seed", () => {
    const seeds = [0, 1, -1, 2 ** 32, 2 ** 32 + 1, 2 ** 53 - 1, 1 - 2 ** 53];
    expect(new Set(seeds.map((from) => sequence(from, 1)[0])).size).toBe(seeds.length);
  });

  it("do not share a sequence between two generators of a seed", () => {
    const first = createSeededIds(1);
    const second = createSeededIds(1);
    first.next();
    expect(second.next()).toBe(sequence(1, 1)[0]);
  });

  it.each([0.5, Number.NaN, Infinity, 2 ** 53])("throw on the seed %s", (invalid) => {
    expect(() => createSeededIds(invalid)).toThrow(RangeError);
  });
});
