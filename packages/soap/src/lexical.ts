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

// XML Schema Part 2 §4.3.6, `collapse`: every primitive but string, anyURI's included.
export const collapse = (text: string) => text.replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, "");

/**
 * The fraction digits of an `xsd:decimal` in the lexical space, counted in its
 * value (XML Schema Part 2 §4.3.12): trailing zeros of the fraction are not
 * digits of the value, so `1.50` has one. Read from the text, before a number
 * rounds it.
 */
export function fractionDigitsOf(lexical: string): number {
  const point = lexical.indexOf(".");
  if (point < 0) return 0;
  // One backward scan: a regular expression anchored at the end, such as
  // /0+$/, retries from every zero of a run that a non-zero digit ends, which
  // is quadratic in the length of the run (#350).
  // The point is no zero: the scan stops at it at the latest.
  let end = lexical.length;
  while (lexical.charCodeAt(end - 1) === 0x30) end -= 1;
  return end - point - 1;
}

/*
 * xsd:anyURI, XSD 1.0 (XML Schema Part 2 §3.2.17): the lexical space is the
 * strings that, once escaped by XLink 1.0 §5.4, are URI references of RFC 2396
 * §4.3 as RFC 2732 amends it. The escaping turns every non-ASCII character, the
 * controls, the space and the RFC 2396 §2.4.3 excluded characters other than
 * `#`, `%`, `[` and `]` into `%HH`: an escaped octet wherever the grammar takes
 * one. What it leaves is checked against the RFC 2396 Appendix A grammar.
 */
const ALPHANUM = "A-Za-z0-9";
const UNRESERVED = `${ALPHANUM}\\-_.!~*'()`;
// RFC 2396 §2.4.1: an escaped octet is "%" hex hex.
const ESCAPED = "%[0-9A-Fa-f]{2}";
// The ASCII characters the XLink escaping turns into an escaped octet (§5.4), with
// the controls and every non-ASCII one.
const EXCLUDED = new Set(' "<>\\^`{|}');
/** `text` escaped as XLink 1.0 §5.4 says, every octet it escapes written `%25`. */
const escapeXlink = (text: string) =>
  [...text]
    .map((char) => {
      const code = char.codePointAt(0)!;
      return code < 0x20 || code >= 0x7f || EXCLUDED.has(char) ? "%25" : char;
    })
    .join("");
const many = (chars: string) => new RegExp(`^(?:[${chars}]|${ESCAPED})*$`);
// reg_name (§3.2.1), and userinfo (§3.2.2), without the 1* and the @.
const REG_NAME = many(`${UNRESERVED}$,;:@&=+`);
const USERINFO = many(`${UNRESERVED};:&=+$,`);
// rel_segment (§5): no ":" so that it is never read as a scheme.
const REL_SEGMENT = many(`${UNRESERVED};@&=+$,`);
// path_segments (§3.3): pchar, ";" before each param, "/" between segments.
const PATH = many(`${UNRESERVED}:@&=+$,;/`);
// uric (§2), with "[" and "]" in reserved (RFC 2732 §3).
const URIC = many(`${UNRESERVED};/?:@&=+$,\\[\\]`);
// uric_no_slash (§3): enumerated, so RFC 2732 adds no bracket to it.
const URIC_NO_SLASH = new RegExp(`^(?:[${UNRESERVED};?:@&=+$,]|${ESCAPED})`);
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const PORT = /^[0-9]*$/;

/** Whether `text` is in the lexical space of `xsd:anyURI` (XSD 1.0). */
export function isAnyUri(text: string): boolean {
  const escaped = escapeXlink(text);
  // URI-reference = [ absoluteURI | relativeURI ] [ "#" fragment ]
  const hash = escaped.indexOf("#");
  const reference = hash < 0 ? escaped : escaped.slice(0, hash);
  if (hash >= 0 && !URIC.test(escaped.slice(hash + 1))) return false;
  if (reference === "") return true;
  const scheme = SCHEME.exec(reference);
  if (scheme !== null) {
    const rest = reference.slice(scheme[0].length);
    // absoluteURI = scheme ":" ( hier_part | opaque_part )
    if (rest.startsWith("/")) return isHierarchical(rest);
    return URIC_NO_SLASH.test(rest) && URIC.test(rest);
  }
  // relativeURI = ( net_path | abs_path | rel_path ) [ "?" query ]
  if (reference.startsWith("/")) return isHierarchical(reference);
  const question = reference.indexOf("?");
  const path = question < 0 ? reference : reference.slice(0, question);
  if (question >= 0 && !URIC.test(reference.slice(question + 1))) return false;
  const slash = path.indexOf("/");
  const segment = slash < 0 ? path : path.slice(0, slash);
  // rel_path = rel_segment [ abs_path ], rel_segment = 1*( ... ). A query alone
  // has no rel_path in the grammar, but §5.2 resolves it and Appendix C.1 takes
  // "?y" as a reference: refusing it would refuse what RFC 2396 itself uses.
  if (path === "") return question >= 0;
  return segment !== "" && REL_SEGMENT.test(segment) && PATH.test(path.slice(segment.length));
}

/** `( net_path | abs_path ) [ "?" query ]`, `text` starting with "/". */
function isHierarchical(text: string): boolean {
  const question = text.indexOf("?");
  const path = question < 0 ? text : text.slice(0, question);
  if (question >= 0 && !URIC.test(text.slice(question + 1))) return false;
  if (!path.startsWith("//")) return PATH.test(path);
  // net_path = "//" authority [ abs_path ]
  const slash = path.indexOf("/", 2);
  const authority = slash < 0 ? path.slice(2) : path.slice(2, slash);
  return isAuthority(authority) && (slash < 0 || PATH.test(path.slice(slash)));
}

/** authority = server | reg_name (§3.2), with RFC 2732's IPv6reference host. */
function isAuthority(text: string): boolean {
  if (!text.includes("[") && !text.includes("]")) return REG_NAME.test(text);
  // Only a server has a bracket: [ userinfo "@" ] "[" IPv6address "]" [ ":" port ]
  const at = text.lastIndexOf("@", text.indexOf("["));
  if (at >= 0 && !USERINFO.test(text.slice(0, at))) return false;
  const host = text.slice(at + 1);
  const close = host.indexOf("]");
  if (!host.startsWith("[") || close < 0) return false;
  const after = host.slice(close + 1);
  if (after !== "" && !(after.startsWith(":") && PORT.test(after.slice(1)))) return false;
  return isIpv6(host.slice(1, close));
}

const HEX4 = /^[0-9A-Fa-f]{1,4}$/;
// RFC 2373 Appendix B: 1*3DIGIT per part, each the decimal value of an octet (§2.2).
const isIpv4 = (text: string) => {
  const parts = text.split(".");
  return (
    parts.length === 4 && parts.every((part) => /^[0-9]{1,3}$/.test(part) && Number(part) <= 255)
  );
};

/**
 * An IPv6 address of RFC 2373 §2.2, which RFC 2732 §3 cites: eight 16-bit
 * pieces, a run of them compressed once by "::", the last two as an IPv4
 * address in dotted decimal: one to three digits per octet (Appendix B), each
 * at most 255.
 */
function isIpv6(text: string): boolean {
  const halves = text.split("::");
  if (halves.length > 2) return false;
  const groups = (half: string) => (half === "" ? [] : half.split(":"));
  const pieces = halves.flatMap(groups);
  let units = 0;
  for (const [index, piece] of pieces.entries()) {
    if (HEX4.test(piece)) units += 1;
    // The IPv4 address ends the address: after it, not even "::".
    else if (index === pieces.length - 1 && !text.endsWith(":") && isIpv4(piece)) units += 2;
    else return false;
  }
  return halves.length === 2 ? units <= 7 : units === 8;
}
