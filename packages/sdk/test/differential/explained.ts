// Every disagreement between the in-house engine and Ajv that is understood,
// with the rule that settles it and reproductions. A verdict disagreement that
// matches no entry fails the differential test.
import { DEFAULT_MAX_DEPTH } from "../../src/json-schema/index.js";
import type { Explanation } from "./compare.js";

export interface Explained extends Explanation {
  readonly id: string;
  /** Which side is right, and the rule that says so. */
  readonly rule: string;
  readonly reproductions: readonly { readonly schema: object; readonly instance: unknown }[];
}

const isString = (value: unknown): value is string => typeof value === "string";

const format =
  (name: string, shape: RegExp): Explanation["matches"] =>
  ({ params, value }) =>
    params["format"] === name && isString(value) && shape.test(value);

interface DateTime {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  /** The seconds with their fraction, as written. */
  readonly second: string;
  /** The offset in hours and minutes, both signed. */
  readonly offset: readonly [hour: number, minute: number];
}

const DATE_TIME =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])t(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)(?:z|([+-])([01]\d|2[0-3]):([0-5]\d))$/i;

const dateTime =
  (test: (time: DateTime) => boolean): Explanation["matches"] =>
  ({ params, value }) => {
    const match =
      params["format"] === "date-time" && isString(value) ? DATE_TIME.exec(value) : null;
    if (match === null) return false;
    const [, year, month, day, hour, minute, second = "", sign, offsetHour = 0, offsetMinute = 0] =
      match;
    const direction = sign === "-" ? -1 : 1;
    return test({
      year: Number(year),
      month: Number(month),
      day: Number(day),
      hour: Number(hour),
      minute: Number(minute),
      second,
      offset: [direction * Number(offsetHour), direction * Number(offsetMinute)],
    });
  };

/** The branch Ajv falls back to when the hour, minute or second is out of range. */
function isAjvLeapSecond({ hour, minute, second, offset }: DateTime): boolean {
  const utcMinute = minute - offset[1];
  const utcHour = hour - offset[0] - (utcMinute < 0 ? 1 : 0);
  return (
    (utcHour === 23 || utcHour === -1) &&
    (utcMinute === 59 || utcMinute === -1) &&
    Number(second) < 61
  );
}

/** RFC 3339 §5.7: the day exists, the time is in range, and second 60 is at 23:59 UTC. */
function isInRange({ year, month, day, hour, minute, second, offset }: DateTime): boolean {
  // A day past the end of its month moves the date to the next month.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  const utc = new Date(0);
  utc.setUTCHours(hour - offset[0], minute - offset[1]);
  return (
    date.getUTCDate() === day &&
    hour <= 23 &&
    minute <= 59 &&
    (Number(second.slice(0, 2)) < 60 || (utc.getUTCHours() === 23 && utc.getUTCMinutes() === 59))
  );
}

/** Second 59 or 60 whose fraction rounds up to the next integer when read as a float. */
function roundsUp(second: string): boolean {
  const whole = Number(second.slice(0, 2));
  return (whole === 59 || whole === 60) && Number(second) === whole + 1;
}

/** RFC 3986 §3.2.1 userinfo and its delimiter. */
const USERINFO = String.raw`(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?`;

const formatReproductions = (name: string, instances: readonly string[]) =>
  instances.map((instance) => ({ schema: { type: "string", format: name }, instance }));

interface Division {
  readonly value: number;
  readonly divisor: number;
  /** Whether the value is a multiple in exact decimal arithmetic. */
  readonly exact: boolean;
  /** The binary quotient, and its distance to the nearest integer. */
  readonly quotient: number;
  readonly distance: number;
}

const multiple =
  (test: (division: Division) => boolean): Explanation["matches"] =>
  ({ params, value }) => {
    const divisor = params["multipleOf"];
    if (typeof value !== "number" || typeof divisor !== "number") return false;
    const quotient = value / divisor;
    const distance = Math.abs(quotient - Math.round(quotient));
    return test({
      value,
      divisor,
      exact: isDecimalMultiple(value, divisor),
      quotient,
      distance,
    });
  };

const multipleReproductions = (instances: readonly number[]) =>
  instances.map((instance) => ({ schema: { type: "number", multipleOf: 0.1 }, instance }));

/** Digits and power of ten of the shortest decimal that reads back as `value`, its JSON text. */
function decimal(value: number): readonly [bigint, number] {
  const [mantissa = "", exponent = "0"] = String(Math.abs(value)).split("e");
  const [integer = "", fraction = ""] = mantissa.split(".");
  return [BigInt(integer + fraction), Number(exponent) - fraction.length];
}

/** Exact decimal oracle for `multipleOf`, independent of both validators. */
export function isDecimalMultiple(value: number, divisor: number): boolean {
  const [a, aExponent] = decimal(value);
  const [b, bExponent] = decimal(divisor);
  const scale = Math.min(aExponent, bExponent);
  return (a * 10n ** BigInt(aExponent - scale)) % (b * 10n ** BigInt(bExponent - scale)) === 0n;
}

/** A list node, each level nested under `next`. */
export const RECURSIVE = {
  $ref: "#/definitions/node",
  definitions: {
    node: {
      type: "object",
      properties: { next: { $ref: "#/definitions/node" }, name: { type: "string", maxLength: 3 } },
      additionalProperties: false,
    },
  },
};

/** An instance of `RECURSIVE` whose deepest object, `leaf`, is at level `depth`. */
export function nested(depth: number, leaf: object = {}): object {
  let instance = leaf;
  for (let level = 0; level < depth; level += 1) instance = { next: instance };
  return instance;
}

export const EXPLAINED: readonly Explained[] = [
  {
    id: "date-time-whitespace-separator",
    keyword: "format",
    accepts: "ajv",
    rule: 'Engine right: RFC 3339 §5.6 date-time = full-date "T" full-time. Ajv splits on /t|\\s/i.',
    matches: format(
      "date-time",
      /^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}(?::?\d{2})?)$/i,
    ),
    reproductions: formatReproductions("date-time", [
      "2026-11-23 10:00:00Z",
      "2026-11-23\t10:00:00Z",
      "2026-11-23\u00A010:00:00Z",
    ]),
  },
  {
    id: "date-time-short-offset",
    keyword: "format",
    accepts: "ajv",
    rule: 'Engine right: RFC 3339 §5.6 time-numoffset = ("+" / "-") time-hour ":" time-minute.',
    matches: format(
      "date-time",
      /^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}(?:\d{2})?$/i,
    ),
    reproductions: formatReproductions("date-time", [
      "2026-11-23T10:00:00+01",
      "2026-11-23T10:00:00+0100",
    ]),
  },
  {
    id: "date-time-out-of-range-time",
    keyword: "format",
    accepts: "ajv",
    rule: "Engine right: RFC 3339 §5.6 time-hour is 00-23 and time-minute 00-59. Ajv's leap second branch lets any other hour or minute through with a matching offset.",
    matches: dateTime((time) => (time.hour > 23 || time.minute > 59) && isAjvLeapSecond(time)),
    reproductions: formatReproductions("date-time", [
      "2016-12-31T24:59:60+01:00",
      "1985-04-12T23:60:00+00:01",
      "2016-12-31T30:59:00+07:00",
      "2016-12-31T24:75:00+01:16",
    ]),
  },
  {
    id: "date-time-fraction-rounding",
    keyword: "format",
    accepts: "engine",
    rule: "Engine right: RFC 3339 §5.6 time-secfrac has any number of digits. Ajv reads the seconds as a float, which rounds up to 60 or 61.",
    matches: dateTime((time) => isInRange(time) && roundsUp(time.second)),
    reproductions: formatReproductions("date-time", [
      "1985-04-12T00:59:59.999999999999999Z",
      "2016-12-31T23:59:60.999999999999999Z",
      "2026-01-01T10:00:59.999999999999997Z",
    ]),
  },
  {
    id: "uri-empty-path",
    keyword: "format",
    accepts: "engine",
    rule: "Engine right: RFC 3986 §3 hier-part may be path-empty (§3.3). Ajv requires a character.",
    matches: format("uri", /^[a-z][a-z0-9+.-]*:(?:\?[^#]*)?(?:#.*)?$/i),
    reproductions: formatReproductions("uri", ["http:", "a:", "a:?q", "a:#f"]),
  },
  {
    id: "uri-invalid-authority",
    keyword: "format",
    accepts: "ajv",
    rule: "Engine right: RFC 3986 §3.2 allows one unencoded @, and §3.2.3 digits only in the port. Ajv falls back to reading //authority as a path.",
    matches: format(
      "uri",
      new RegExp(
        String.raw`^[a-z][a-z0-9+.-]*://(?:[^/?#[\]]*@[^/?#[\]]*@[^/?#[\]]*|${USERINFO}[^/?#@[\]]*:[^/?#@[\]]*[^\d/?#@[\]][^/?#@[\]]*)(?:[/?#]|$)`,
        "i",
      ),
    ),
    reproductions: formatReproductions("uri", [
      "http://u@v@h",
      "http://a:80a/",
      "http://a:b",
      "http://@:0.0.0.0",
    ]),
  },
  {
    id: "uri-single-slash-ip-literal",
    keyword: "format",
    accepts: "ajv",
    rule: "Engine right: RFC 3986 §3 an authority follows //, and §3.3 pchar has no bracket. Ajv makes the second slash optional.",
    matches: format("uri", /^[a-z][a-z0-9+.-]*:\/(?!\/)[^/?#[\]]*\[[^/?#[\]]*\]/i),
    reproductions: formatReproductions("uri", ["http:/[::1]"]),
  },
  {
    id: "uri-ipv4-leading-zero",
    keyword: "format",
    accepts: "ajv",
    rule: "Engine right: RFC 3986 §3.2.2 dec-octet has no leading zero.",
    matches: format(
      "uri",
      new RegExp(
        String.raw`^[a-z][a-z0-9+.-]*://${USERINFO}\[[0-9a-f:]*:(?=(?:\d{1,3}\.){3}\d{1,3}\])(?:\d{1,3}\.)*0\d`,
        "i",
      ),
    ),
    reproductions: formatReproductions("uri", ["http://[::01.1.1.1]", "http://u@[::01.1.1.1]"]),
  },
  {
    id: "multiple-of-ajv-rounding",
    keyword: "multipleOf",
    accepts: "engine",
    rule: "Engine right: an exact multiple whose binary quotient is further than 1e-10 from an integer, Ajv's absolute precision.",
    matches: multiple(({ exact }) => exact),
    // 450 kW in watts: a plausible OCPP 1.6 charging limit.
    reproductions: multipleReproductions([450000.1, 450000.6]),
  },
  {
    id: "multiple-of-engine-tolerance",
    keyword: "multipleOf",
    accepts: "engine",
    rule: "Deliberate deviation from decimal multiples: the engine accepts a quotient within 4 * Number.EPSILON * abs(quotient) of an integer, Ajv within an absolute 1e-10.",
    matches: multiple(
      ({ exact, quotient, distance }) =>
        !exact &&
        Math.abs(quotient) < 2 ** 49 &&
        distance <= 4 * Number.EPSILON * Math.abs(quotient),
    ),
    reproductions: [
      { schema: { type: "number", multipleOf: 0.0001 }, instance: 76.80000000000001 },
      // 64.1 * 230 * 3, the watts of a three-phase 64.1 A limit, then another
      // non-multiple that the tolerance cannot tell from such a value.
      ...multipleReproductions([44228.99999999999, 1000000.0000000002]),
    ],
  },
  {
    id: "multiple-of-ajv-absolute-precision",
    keyword: "multipleOf",
    accepts: "ajv",
    rule: "Engine right: not a multiple, but the quotient is within 1e-10 of an integer, Ajv's absolute precision.",
    matches: multiple(({ exact, distance }) => !exact && distance <= 1e-10),
    reproductions: multipleReproductions([Number.MIN_VALUE]),
  },
  {
    id: "multiple-of-engine-saturation",
    keyword: "multipleOf",
    accepts: "engine",
    rule: "Ajv right. Known engine limit (#146): from a quotient of 2^49 the relative tolerance reaches 0.5 and every finite quotient passes.",
    matches: multiple(({ exact, quotient }) => !exact && Math.abs(quotient) >= 2 ** 49),
    reproductions: multipleReproductions([56294995342131.25]),
  },
  {
    id: "multiple-of-engine-overflow",
    keyword: "multipleOf",
    accepts: "ajv",
    rule: "Ajv right. Known engine limit (#146): a quotient that overflows to Infinity is refused.",
    matches: multiple(({ exact, quotient }) => exact && !Number.isFinite(quotient)),
    reproductions: multipleReproductions([Number.MAX_VALUE]),
  },
  {
    id: "multiple-of-engine-unsafe-integer",
    keyword: "multipleOf",
    accepts: "ajv",
    rule: "Ajv right. Known engine limit (#146): integers are compared with % on their binary values, and beyond 2^53 the binary value may differ from the JSON text (1e23 is 99999999999999991611392).",
    // Every double beyond 2^53 is an integer. The bound names the rule: up to
    // 2^53, % and the exact test agree.
    matches: multiple(
      ({ exact, value, divisor }) =>
        exact && Math.abs(value) > 2 ** 53 && Number.isInteger(divisor) && value % divisor !== 0,
    ),
    reproductions: [10, 5].map((multipleOf) => ({
      schema: { type: "number", multipleOf },
      instance: 1e23,
    })),
  },
  {
    id: "multiple-of-ajv-overflow",
    keyword: "multipleOf",
    accepts: "ajv",
    rule: "Engine right: not a multiple. Ajv's quotient overflows and its NaN distance passes.",
    matches: multiple(({ exact, quotient }) => !exact && !Number.isFinite(quotient)),
    reproductions: [{ schema: { type: "number", multipleOf: 0.123456789 }, instance: 1e308 }],
  },
  {
    id: "ajv-proto-property",
    keyword: "type",
    accepts: "ajv",
    rule: "Engine right: __proto__ is an ordinary JSON member name. Ajv skips a properties entry of that name.",
    matches: ({ instancePath }) => instancePath === "/__proto__",
    reproductions: [
      {
        schema: JSON.parse('{"properties":{"__proto__":{"type":"number"}}}') as object,
        instance: JSON.parse('{"__proto__":"x"}') as unknown,
      },
    ],
  },
  {
    id: "engine-max-depth",
    keyword: "maxDepth",
    accepts: "ajv",
    rule: "Engine bound, 64 levels by default (ADR 0004): Ajv has none and recurses until the stack overflows.",
    matches: ({ instancePath }) => instancePath.split("/").length - 1 > DEFAULT_MAX_DEPTH,
    reproductions: [{ schema: RECURSIVE, instance: nested(DEFAULT_MAX_DEPTH + 1) }],
  },
];
