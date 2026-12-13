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

/** An origin a callback may have, and the path it must stay under. */
export interface CallbackOrigin {
  /** An origin, such as `https://station.example:8443`. */
  readonly origin: string;
  /** A path the callback must equal or stay below, segment by segment, such as `/ocpp/`. */
  readonly pathPrefix?: string;
}

/**
 * A policy that accepts a callback whose origin is exactly one of `allowed`,
 * under its path prefix if it has one, whatever the identity. An allowlist of
 * origins alone does not prevent SSRF: the transport's other rules still hold.
 *
 * @throws TypeError when an entry is not an origin, or a prefix not a path.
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
    const prefix = given.pathPrefix;
    if (prefix !== undefined && (typeof prefix !== "string" || !prefix.startsWith("/"))) {
      throw new TypeError("A callback path prefix starts with /");
    }
    return { origin: url.origin, prefix };
  });
  return (_identity, text) => {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return false;
    }
    return entries.some(({ origin, prefix }) => {
      if (url.origin !== origin) return false;
      if (prefix === undefined) return true;
      const segment = prefix.endsWith("/") ? prefix : `${prefix}/`;
      return url.pathname === prefix || url.pathname.startsWith(segment);
    });
  };
}
