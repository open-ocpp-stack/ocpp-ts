/**
 * `format` checks of the subset. Each one scans its input once, char code by
 * char code, without regular expressions, so its cost is linear in the length
 * of the string.
 */

const isDigit = (code: number) => code >= 0x30 && code <= 0x39;
const isAlpha = (code: number) => (code | 0x20) >= 0x61 && (code | 0x20) <= 0x7a;
const isHexDigit = (code: number) =>
  isDigit(code) || ((code | 0x20) >= 0x61 && (code | 0x20) <= 0x66);

/** Reads `count` ASCII digits at `start` as a number, or -1. */
function digits(value: string, start: number, count: number): number {
  let result = 0;
  for (let index = start; index < start + count; index += 1) {
    const code = value.charCodeAt(index);
    if (!isDigit(code)) return -1;
    result = result * 10 + code - 0x30;
  }
  return result;
}

/** RFC 3339 Appendix C: leap years, then the days of each month. */
function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/**
 * RFC 3339 §5.6 `date-time` (`full-date "T" full-time`). `T` and `Z` may be
 * lower case (§5.6 NOTE); the day must exist in its month, leap years included
 * (Appendix C); second 60 is a leap second, accepted only when the time
 * converted to UTC is 23:59 (§5.7).
 */
function isDateTime(value: string): boolean {
  const year = digits(value, 0, 4);
  const month = digits(value, 5, 2);
  const day = digits(value, 8, 2);
  const hour = digits(value, 11, 2);
  const minute = digits(value, 14, 2);
  const second = digits(value, 17, 2);
  if (
    value[4] !== "-" ||
    value[7] !== "-" ||
    (value[10] !== "T" && value[10] !== "t") ||
    value[13] !== ":" ||
    value[16] !== ":" ||
    year < 0 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 60
  ) {
    return false;
  }
  let index = 19;
  if (value[index] === ".") {
    index += 1;
    const fractionStart = index;
    while (isDigit(value.charCodeAt(index))) index += 1;
    if (index === fractionStart) return false;
  }
  let offset = 0;
  if (value[index] === "Z" || value[index] === "z") {
    index += 1;
  } else if (value[index] === "+" || value[index] === "-") {
    const offsetHour = digits(value, index + 1, 2);
    const offsetMinute = digits(value, index + 4, 2);
    if (
      value[index + 3] !== ":" ||
      offsetHour < 0 ||
      offsetHour > 23 ||
      offsetMinute < 0 ||
      offsetMinute > 59
    ) {
      return false;
    }
    offset = (value[index] === "+" ? 1 : -1) * (offsetHour * 60 + offsetMinute);
    index += 6;
  } else {
    return false;
  }
  if (index !== value.length) return false;
  const utcMinutes = (((hour * 60 + minute - offset) % 1440) + 1440) % 1440;
  return second !== 60 || utcMinutes === 23 * 60 + 59;
}

const UNRESERVED_MARKS = "-._~";
const SUB_DELIMS = "!$&'()*+,;=";

/** RFC 3986 §2.3 unreserved / §2.2 sub-delims, plus the `extra` characters. */
const isPlain = (value: string, index: number, extra: string) => {
  const char = value[index] ?? "";
  const code = value.charCodeAt(index);
  return (
    isAlpha(code) ||
    isDigit(code) ||
    (char !== "" &&
      (UNRESERVED_MARKS.includes(char) || SUB_DELIMS.includes(char) || extra.includes(char)))
  );
};

/**
 * Whether `value[start, end)` is a run of unreserved, sub-delims, `extra`
 * characters and `%HH` triplets (RFC 3986 §2.1).
 */
function isEncoded(value: string, start: number, end: number, extra: string): boolean {
  for (let index = start; index < end; index += 1) {
    if (value[index] === "%") {
      if (
        index + 2 >= end ||
        !isHexDigit(value.charCodeAt(index + 1)) ||
        !isHexDigit(value.charCodeAt(index + 2))
      ) {
        return false;
      }
      index += 2;
    } else if (!isPlain(value, index, extra)) {
      return false;
    }
  }
  return true;
}

/** Whether `value[start, end)` is a non-empty run of hex digits. */
function isHexRun(value: string, start: number, end: number): boolean {
  if (start >= end) return false;
  for (let index = start; index < end; index += 1) {
    if (!isHexDigit(value.charCodeAt(index))) return false;
  }
  return true;
}

/** RFC 3986 §3.2.2 `dec-octet "." dec-octet "." dec-octet "." dec-octet`. */
function isIPv4(value: string): boolean {
  const octets = value.split(".");
  return (
    octets.length === 4 &&
    octets.every(
      (octet) =>
        octet.length > 0 &&
        octet.length <= 3 &&
        digits(octet, 0, octet.length) >= 0 &&
        digits(octet, 0, octet.length) <= 255 &&
        (octet.length === 1 || octet[0] !== "0"),
    )
  );
}

/** RFC 3986 §3.2.2 `IPv6address`: 8 units of 16 bits, `::` once, an IPv4 tail as 2 units. */
function isIPv6(value: string): boolean {
  const halves = value.split("::");
  if (halves.length > 2) return false;
  let units = 0;
  for (const [halfIndex, half] of halves.entries()) {
    if (half === "") continue;
    const groups = half.split(":");
    for (const [groupIndex, group] of groups.entries()) {
      const isLast = halfIndex === halves.length - 1 && groupIndex === groups.length - 1;
      if (isLast && group.includes(".")) {
        if (!isIPv4(group)) return false;
        units += 2;
      } else if (group.length <= 4 && isHexRun(group, 0, group.length)) {
        units += 1;
      } else {
        return false;
      }
    }
  }
  return halves.length === 2 ? units <= 7 : units === 8;
}

/** RFC 3986 §3.2.2 `IP-literal`: `IPv6address / IPvFuture` between brackets. */
function isIPLiteral(value: string): boolean {
  if (value[0] === "v" || value[0] === "V") {
    // IPvFuture = "v" 1*HEXDIG "." 1*( unreserved / sub-delims / ":" ), no pct-encoded.
    const dot = value.indexOf(".");
    return (
      isHexRun(value, 1, dot) &&
      dot < value.length - 1 &&
      !value.includes("%") &&
      isEncoded(value, dot + 1, value.length, ":")
    );
  }
  return isIPv6(value);
}

/** RFC 3986 §3.2 `authority = [ userinfo "@" ] host [ ":" port ]`. */
function isAuthority(value: string, start: number, end: number): boolean {
  const at = value.indexOf("@", start);
  let hostStart = start;
  if (at !== -1 && at < end) {
    if (!isEncoded(value, start, at, ":")) return false;
    hostStart = at + 1;
  }
  let hostEnd: number;
  if (value[hostStart] === "[") {
    const close = value.indexOf("]", hostStart);
    if (close === -1 || close >= end || !isIPLiteral(value.slice(hostStart + 1, close)))
      return false;
    hostEnd = close + 1;
    if (hostEnd < end && value[hostEnd] !== ":") return false;
  } else {
    const colon = value.indexOf(":", hostStart);
    hostEnd = colon === -1 || colon >= end ? end : colon;
    // IPv4address is a subset of reg-name, so one check covers both.
    if (!isEncoded(value, hostStart, hostEnd, "")) return false;
  }
  for (let index = hostEnd + 1; index < end; index += 1) {
    if (!isDigit(value.charCodeAt(index))) return false;
  }
  return true;
}

/**
 * RFC 3986 §3 `URI = scheme ":" hier-part [ "?" query ] [ "#" fragment ]`, the
 * absolute form only (§4.3): a relative reference is not a `uri`. The path
 * (§3.3), query (§3.4) and fragment (§3.5) allow `pchar`, plus `/` and `?`
 * after the path; any other character, including a space, non-ASCII or a lone
 * `%`, is invalid.
 */
function isUri(value: string): boolean {
  const colon = value.indexOf(":");
  if (colon < 1 || !isAlpha(value.charCodeAt(0))) return false;
  for (let index = 1; index < colon; index += 1) {
    const code = value.charCodeAt(index);
    if (!isAlpha(code) && !isDigit(code) && !"+-.".includes(value[index] ?? "")) return false;
  }
  const hash = value.indexOf("#", colon);
  const fragmentStart = hash === -1 ? value.length : hash;
  const question = value.indexOf("?", colon);
  const queryStart = question === -1 || question > fragmentStart ? fragmentStart : question;
  let pathStart = colon + 1;
  if (value.startsWith("//", pathStart)) {
    let authorityEnd = value.indexOf("/", pathStart + 2);
    if (authorityEnd === -1 || authorityEnd > queryStart) authorityEnd = queryStart;
    if (!isAuthority(value, pathStart + 2, authorityEnd)) return false;
    pathStart = authorityEnd;
  }
  return (
    isEncoded(value, pathStart, queryStart, ":@/") &&
    isEncoded(value, queryStart + 1, fragmentStart, ":@/?") &&
    isEncoded(value, fragmentStart + 1, value.length, ":@/?")
  );
}

/** Supported `format` values; any other value is refused at compile time. */
export const FORMATS: Readonly<Record<string, (value: string) => boolean>> = {
  "date-time": isDateTime,
  uri: isUri,
};
