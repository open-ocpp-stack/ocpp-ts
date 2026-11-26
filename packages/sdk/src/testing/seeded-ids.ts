import type { IdGenerator } from "../rpc/index.js";

const mask64 = (value: bigint): bigint => BigInt.asUintN(64, value);

/** The output function of SplitMix64: a bijection on 64 bits. */
function mix(value: bigint): bigint {
  let mixed = value;
  mixed = mask64((mixed ^ (mixed >> 30n)) * 0xbf58476d1ce4e5b9n);
  mixed = mask64((mixed ^ (mixed >> 27n)) * 0x94d049bb133111ebn);
  return mixed ^ (mixed >> 31n);
}

/**
 * Creates ids that look like version 4 UUIDs and only depend on the seed, for
 * tests only: they can be predicted. Two generators with one seed give the same
 * ids, so an endpoint in production that takes them breaks the contract of
 * {@link IdGenerator} as soon as another one, or another process, shares its
 * seed. Use one seed per generator.
 *
 * @param seed Throws a `RangeError` unless it is a safe integer.
 */
export function createSeededIds(seed: number): IdGenerator {
  if (!Number.isSafeInteger(seed)) throw new RangeError("The seed must be a safe integer");
  // Mixed once, so that seeds far apart do not start in each other's sequence.
  let state = mix(mask64(BigInt(seed)));
  const next64 = (): bigint => {
    state = mask64(state + 0x9e3779b97f4a7c15n);
    return mix(state);
  };
  return Object.freeze({
    next() {
      // Version 4 and the RFC 9562 variant, in their places.
      const high = (next64() & ~0xf000n) | 0x4000n;
      const low = (next64() & ~(0b11n << 62n)) | (0b10n << 62n);
      const hex = ((high << 64n) | low).toString(16).padStart(32, "0");
      return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
    },
  });
}
