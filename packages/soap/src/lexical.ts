// The lexical and value spaces of the XSD primitives the dialects use, shared by
// the codec and the OCPP-S validation. Internal: not an entry point.

/** The value space of `xsd:int` (XML Schema Part 2 §3.3.17). */
export const isInt32 = (value: number) => value >= -2_147_483_648 && value <= 2_147_483_647;

// The lexical space of xsd:dateTime (XML Schema Part 2 §3.2.7.1), with 24:00:00.
const DATE_TIME =
  /^(-?)((?:[1-9][0-9]{4,}|[0-9]{4}))-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]+)?|24:00:00(?:\.0+)?)(?:Z|[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00))?$/;

/**
 * An `xsd:dateTime` of XSD 1.0, whose date exists: no year 0000, which 1.0
 * forbids, and no day past its month's, 29 February only in a leap year. 1.0
 * has no year zero, so year -0001 is the year before 0001, a leap year of the
 * proleptic Gregorian calendar, as is every year -(4n + 1).
 */
export function isDateTime(text: string): boolean {
  const parts = DATE_TIME.exec(text);
  if (parts === null) return false;
  const [, sign, digits, month, day] = parts;
  const year = BigInt(digits!);
  if (year === 0n) return false;
  const astronomical = sign === "-" ? 1n - year : year;
  const leap =
    astronomical % 4n === 0n && (astronomical % 100n !== 0n || astronomical % 400n === 0n);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(month) - 1]!;
  return Number(day) <= days;
}

/**
 * A finite number in the lexical space of `xsd:decimal`, which has no exponent:
 * the digits of its shortest round-trip form, the point moved by the exponent,
 * so that `Number` reads the same value back however small or large it is.
 */
export function plainDecimal(value: number): string {
  const text = String(Object.is(value, -0) ? 0 : value);
  const parts = /^(-?)([0-9])(?:\.([0-9]+))?e([+-][0-9]+)$/.exec(text);
  if (parts === null) return text;
  const [, sign, lead, fraction = "", exponent] = parts;
  const digits = lead! + fraction;
  const point = 1 + Number(exponent);
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return sign + digits + "0".repeat(point - digits.length);
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}
