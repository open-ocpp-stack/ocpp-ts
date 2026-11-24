// Random OCPP-J frames, valid by construction. The limits and code tables are
// transcribed from docs/ocpp-j-codec.md and not imported from the codec, so
// that they cannot move with it.
import fc from "fast-check";

import type { Version } from "../src/index.js";
import { legacy } from "./wire-versions.js";

const kinds = {
  CALL: 2,
  "signed CALL": 2,
  CALLRESULT: 3,
  CALLERROR: 4,
  CALLRESULTERROR: 5,
  SEND: 6,
} as const;
export type Kind = keyof typeof kinds;

export interface Frame {
  readonly kind: Kind;
  readonly frame: readonly unknown[];
}

export const isLegacy = (version: Version) => (legacy as readonly Version[]).includes(version);

/** "Frames per version". */
export function kindsOf(version: Version): readonly Kind[] {
  const everywhere = ["CALL", "CALLRESULT", "CALLERROR"] as const;
  if (isLegacy(version)) return everywhere;
  if (version === "2.0.1") return [...everywhere, "signed CALL"];
  return [...everywhere, "signed CALL", "CALLRESULTERROR", "SEND"];
}

/** "Error codes". */
const commonCodes = [
  "NotImplemented",
  "NotSupported",
  "InternalError",
  "ProtocolError",
  "SecurityError",
  "PropertyConstraintViolation",
  "TypeConstraintViolation",
  "GenericError",
];
const legacyCodes = ["FormationViolation", "OccurenceConstraintViolation"];
const modernCodes = [
  "FormatViolation",
  "OccurrenceConstraintViolation",
  "RpcFrameworkError",
  "MessageTypeNotSupported",
];

/** The codes the version encodes. */
export const knownCode = (version: Version) =>
  fc.constantFrom(...commonCodes, ...(isLegacy(version) ? legacyCodes : modernCodes));

/** Codes the version only decodes: those of the other versions, and any other text. */
export const foreignCode = (version: Version) =>
  fc.oneof(
    fc.constantFrom(...(isLegacy(version) ? modernCodes : legacyCodes), "genericerror"),
    shortText.map((text) => `${text}Vendor`),
    fc.constant(""),
  );

/** fast-check's `binary` unit has no lone surrogate. */
const unit = fc.oneof(
  fc.constantFrom("x", "\u{1F50C}", "é", "\uD83D", "\uDD0C", '"', "\\", "\u0000", " "),
  fc.string({ minLength: 1, maxLength: 1 }),
  fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
);
export const shortText = fc.string({ unit, maxLength: 6 });

/** A text of exactly that many UTF-16 units; cutting one may leave a lone surrogate. */
export const textOf = (length: fc.Arbitrary<number>) =>
  fc
    .tuple(length, shortText, fc.constantFrom("x", "é", "\u{1F50C}"))
    .map(([units, start, filler]) => start.slice(0, units).padEnd(units, filler));

const messageId = textOf(fc.oneof(fc.constantFrom(1, 35, 36), fc.integer({ min: 1, max: 36 })));
const action = fc.oneof(
  fc.constantFrom("Heartbeat", "toString"),
  textOf(fc.integer({ min: 1, max: 8 })),
);
/** 255 units at most on 2.x, unlimited before. */
const description = (version: Version) =>
  textOf(fc.constantFrom(0, 1, 254, 255, ...(isLegacy(version) ? [256, 2000] : [])));

/** Vendor-specific names, those of prototype members included. */
export const propertyName = fc.oneof(
  fc.constantFrom("customData", "__proto__", "constructor", "toString", "toJSON", "a/b~c", "", "0"),
  shortText,
);

/** Arbitrary JSON, at most 3 levels of at most 3 members. */
const { value, object } = fc.letrec<{
  value: unknown;
  object: Record<string, unknown>;
}>((tie) => ({
  value: fc.oneof(
    { depthSize: "small", maxDepth: 3, withCrossShrink: true },
    fc.constantFrom<unknown>(null, true, false, 0, -0, 1.5),
    shortText,
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.array(tie("value"), { maxLength: 3 }),
    tie("object"),
  ),
  object: fc.dictionary(propertyName, tie("value"), { maxKeys: 3, noNullPrototype: true }),
}));
export const json = value;

/** Valid frames of a version, of some kinds only when `only` is given. */
export function frames(
  version: Version,
  code: fc.Arbitrary<string>,
  only: readonly Kind[] = kindsOf(version),
): fc.Arbitrary<Frame> {
  const payload = fc.oneof({ arbitrary: object, weight: 5 }, fc.constant(null));
  const signed = action.map((name) => `${name}-Signed`);
  const error = [code, description(version), object];
  const bodies: Record<Kind, readonly fc.Arbitrary<unknown>[]> = {
    CALL: [action, payload],
    "signed CALL": [object, signed, object],
    CALLRESULT: [payload],
    CALLERROR: error,
    CALLRESULTERROR: error,
    SEND: [action, payload],
  };
  return fc.oneof(
    ...only.map((kind) =>
      fc
        .tuple(messageId, fc.tuple(...bodies[kind]))
        .map(([id, body]): Frame => ({ kind, frame: [kinds[kind], id, ...body] })),
    ),
  );
}

/** How a text is written: the same value has many JSON texts. */
export const layout = fc.record({
  space: fc.constantFrom("", " ", "\n\t", "\r\n  "),
  escaped: fc.boolean(),
});
export type Layout = typeof layout extends fc.Arbitrary<infer T> ? T : never;

/** A JSON text of the value, written without `JSON.stringify`; it ends with its last token. */
export function jsonText(data: unknown, style: Layout): string {
  const { space, escaped } = style;
  const list = (open: string, items: readonly string[], close: string) =>
    space + open + items.map((item) => item + space).join(",") + close;
  if (typeof data === "string") {
    const units = Array.from({ length: data.length }, (_, index) => {
      const char = data.charAt(index);
      const plain = !escaped && char >= " " && char !== '"' && char !== "\\";
      return plain ? char : `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
    });
    return `${space}"${units.join("")}"`;
  }
  if (Array.isArray(data)) {
    return list(
      "[",
      data.map((item) => jsonText(item, style)),
      "]",
    );
  }
  if (typeof data === "object" && data !== null) {
    const members = Object.entries(data).map(
      ([name, member]) => `${jsonText(name, style)}${space}:${jsonText(member, style)}`,
    );
    return list("{", members, "}");
  }
  return space + (Object.is(data, -0) ? "-0" : String(data));
}
