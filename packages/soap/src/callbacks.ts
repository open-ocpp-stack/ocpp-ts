// The callback address a CSMS calls (ADR 0019, D3): normalized before any
// policy sees it, checked by a policy the application gives, never trusted by
// default. Not a network check: DNS rebinding is the injected fetch's.

/** Decides whether a CSMS may call `url` for `identity`. Required: there is no default. */
export type CallbackPolicy = (identity: string, url: string) => boolean | PromiseLike<boolean>;

/** Why an advertised callback address was not taken. Never the address itself. */
export type CallbackRefusal =
  /** Not an absolute URL, or one with userinfo or a fragment. */
  | "malformed"
  /** Neither `https:`, nor `http:` with `allowInsecureHttp`. */
  | "scheme"
  /** The policy said no. */
  | "policy"
  /** The policy threw or rejected: a refusal, never an acceptance. */
  | "failed";

export interface CallbackUrlOptions {
  /** Takes `http:` addresses too. Off by default: `https:` only. */
  readonly allowInsecureHttp?: boolean;
}

/**
 * The WHATWG serialization of `text`, or why it is no callback address: an
 * absolute `https:` URL (`http:` when allowed), without userinfo or fragment.
 */
export function normalizeCallback(
  text: string,
  options: CallbackUrlOptions = {},
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: CallbackRefusal } {
  if (typeof text !== "string") return { ok: false, error: "malformed" };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "malformed" };
  }
  const schemes = options.allowInsecureHttp === true ? ["https:", "http:"] : ["https:"];
  if (!schemes.includes(url.protocol)) return { ok: false, error: "scheme" };
  // An empty userinfo (`https://@host`) or fragment (`#`) serializes away: read the text.
  const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(text.trim())?.[1] ?? "";
  if (url.username !== "" || url.password !== "" || authority.includes("@")) {
    return { ok: false, error: "malformed" };
  }
  if (url.hash !== "" || text.includes("#")) return { ok: false, error: "malformed" };
  return { ok: true, value: url.href };
}

/** An origin a callback may have, and the path it must have or stay under. */
export interface CallbackOrigin {
  /** An origin, such as `https://station.example:8443`. */
  readonly origin: string;
  /** The one path the callback may have, such as `/ocpp/cp1`. Not with `pathPrefix`. */
  readonly path?: string;
  /** A path the callback must equal or stay below, segment by segment, such as `/ocpp/`. */
  readonly pathPrefix?: string;
}

/**
 * Plain path segments only: no percent-encoding (an encoded `/`, `\` or `.`
 * that a reverse proxy or the station may decode where WHATWG URL does not), no
 * `;` parameters, no empty segment. Conservative on purpose: what a server
 * behind the callback makes of anything else is not ours to predict.
 */
const PLAIN_PATH = /^(?:\/[A-Za-z0-9\-._~!$&'()*+,=:@]+)*\/?$/;

/**
 * A policy that accepts a callback whose origin is exactly one of `allowed`,
 * with its `path` or under its `pathPrefix` if it has one. With either, a path
 * that is not {@link PLAIN_PATH plain} is refused. It accepts the same
 * addresses for every identity: it does not bind an address to a station,
 * which a policy of the application's, keyed on the identity, does. An
 * allowlist alone does not prevent SSRF: the transport's other rules hold too,
 * and the network destination is the injected fetch's and the infrastructure's.
 *
 * @throws TypeError when an entry is not an origin, or a path not a plain path.
 */
export function callbackAllowlist(allowed: readonly (string | CallbackOrigin)[]): CallbackPolicy {
  if (!Array.isArray(allowed)) throw new TypeError("callbackAllowlist takes an array");
  const entries = allowed.map((entry) => {
    const given = typeof entry === "string" ? { origin: entry } : entry;
    if (typeof given?.origin !== "string") throw new TypeError("A callback origin is a string");
    let url: URL;
    try {
      url = new URL(given.origin);
    } catch {
      throw new TypeError("A callback origin is an absolute URL");
    }
    if (
      url.origin === "null" ||
      url.pathname !== "/" ||
      /[?#@]/.test(given.origin) ||
      /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*\/./.test(given.origin)
    ) {
      throw new TypeError("A callback origin has no path, query, userinfo or fragment");
    }
    const { path, pathPrefix } = given;
    if (path !== undefined && pathPrefix !== undefined) {
      throw new TypeError("A callback origin has a path or a path prefix, not both");
    }
    for (const value of [path, pathPrefix]) {
      if (
        value !== undefined &&
        (typeof value !== "string" || !PLAIN_PATH.test(value) || value === "")
      ) {
        throw new TypeError("A callback path is a plain absolute path");
      }
    }
    return { origin: url.origin, path, pathPrefix };
  });
  return (_identity, text) => {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return false;
    }
    return entries.some(({ origin, path, pathPrefix }) => {
      if (url.origin !== origin) return false;
      if (path === undefined && pathPrefix === undefined) return true;
      // Ambiguous paths are refused once a path is part of the rule.
      if (!PLAIN_PATH.test(url.pathname)) return false;
      if (path !== undefined) return url.pathname === path;
      const prefix = pathPrefix!;
      const segment = prefix.endsWith("/") ? prefix : `${prefix}/`;
      return url.pathname === prefix || url.pathname.startsWith(segment);
    });
  };
}
