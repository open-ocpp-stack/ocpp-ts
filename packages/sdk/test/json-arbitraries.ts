// The texts and JSON values that the property tests draw.
// Constants and weights are those of each test file: changing the shape of an
// arbitrary here changes what the fixed seed runs in both.
import * as fc from "fast-check";

/** How often a character is one of the constants, ASCII, or any code point. */
type Weights = readonly [constants: number, ascii: number, binary: number];

/** Texts of at most 6 characters, or fewer, with `constants` among them. */
export function shortTextOf(constants: readonly string[], weights: Weights = [1, 1, 1]) {
  // fast-check's `binary` unit has no lone surrogate: `constants` brings them.
  const unit = fc.oneof(
    { arbitrary: fc.constantFrom(...constants), weight: weights[0] },
    { arbitrary: fc.string({ minLength: 1, maxLength: 1 }), weight: weights[1] },
    { arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }), weight: weights[2] },
  );
  return (maxLength = 6) => fc.string({ unit, maxLength: Math.min(maxLength, 6) });
}

/** Arbitrary JSON, at most 3 levels of at most 3 members. */
export const jsonOf = (
  scalars: readonly unknown[],
  text: fc.Arbitrary<string>,
  propertyName: fc.Arbitrary<string>,
) =>
  fc.letrec<{
    value: unknown;
    object: Record<string, unknown>;
  }>((tie) => ({
    value: fc.oneof(
      { depthSize: "small", maxDepth: 3, withCrossShrink: true },
      fc.constantFrom(...scalars),
      text,
      fc.double({ noNaN: true, noDefaultInfinity: true }),
      fc.array(tie("value"), { maxLength: 3 }),
      tie("object"),
    ),
    object: fc.dictionary(propertyName, tie("value"), { maxKeys: 3, noNullPrototype: true }),
  }));
