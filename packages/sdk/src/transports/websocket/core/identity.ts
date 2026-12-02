// The station identity in the path of the connection URL. The station appends
// "a '/' [...] and then a string uniquely identifying" it, "percent-encoded as
// necessary as described in [RFC3986]": J16 §3.1.1 (1.6), J201 §3.1.1 (2.0.1),
// J21 §3.1.1 (2.1).
import type { Result, Version } from "../../../model/index.js";
import type { HandshakeFailure } from "../../../rpc/handshake.js";

type IdentityFailure = Extract<HandshakeFailure, { readonly kind: "identity" }>;

const failure = (reason: IdentityFailure["reason"]): Result<never, IdentityFailure> => ({
  ok: false,
  error: { kind: "identity", reason },
});

/**
 * From 2.0.1, an identifierString (P2-201 §2.1.4, P2-21 §2.1.4) where "the colon
 * ':' character SHALL NOT be used", of at most 48 characters (J201 §3.1.1, J21
 * §3.1.1). 1.6 gives neither a charset nor a maximum length: none is invented,
 * but a listener can opt into a maximum (see `decodeIdentity`).
 */
// From a string: the sources keep "@" out of their code (functional-csms.test.ts).
const identifierString = new RegExp("^[A-Za-z0-9*\\-_=+|@.]*$");
const MAX_IDENTITY_LENGTH = 48;

/**
 * Implementation policy, not normative: "." and ".." are dot segments, which
 * URL parsers and runtimes remove from a path (RFC 3986 §5.2.4), "%2e" included,
 * so the CSMS would not see the identity the station sent. Refused on every
 * version.
 */
const DOT_SEGMENTS: ReadonlySet<string> = new Set([".", ".."]);

function check(identity: string, version: Version): Result<string, IdentityFailure> {
  if (identity === "") return failure("missing");
  if (DOT_SEGMENTS.has(identity)) return failure("malformed");
  if (version === "2.0.1" || version === "2.1") {
    if (!identifierString.test(identity)) return failure("malformed");
    if (identity.length > MAX_IDENTITY_LENGTH) return failure("too-long");
  }
  return { ok: true, value: identity };
}

/**
 * CSMS side: the identity of the last segment of `path`, percent-decoded, and
 * valid for `version`. What follows a `?` or a `#` is left out: no query reaches
 * an identity. A `+` stays one, as in any path. On 1.6, `maxLength` is the most
 * UTF-16 code units of the decoded identity, which the listener opts into
 * (implementation policy, #231): no maximum by default. 2.x keeps its 48.
 */
export function decodeIdentity(
  path: string,
  version: Version,
  maxLength = Number.POSITIVE_INFINITY,
): Result<string, IdentityFailure> {
  const end = path.search(/[?#]/);
  const bare = end === -1 ? path : path.slice(0, end);
  const segment = bare.slice(bare.lastIndexOf("/") + 1);
  if (segment === "") return failure("missing");
  let identity: string;
  try {
    // Throws a URIError on an invalid percent sequence or invalid UTF-8.
    identity = decodeURIComponent(segment);
  } catch {
    return failure("malformed");
  }
  const checked = check(identity, version);
  if (checked.ok && version === "1.6" && identity.length > maxLength) return failure("too-long");
  return checked;
}

/**
 * The key under which the CSMS tells the connections of one station apart: its
 * duplicate claims, histories and orphans. On a 2.x version, always the
 * identity in ASCII lowercase: from 2.0.1, an identifierString "is a
 * case-insensitive dataType" (P2-201 §2.1.4, P2-21 §2.1.4). Any other version
 * gives no case rule, so `identityCase` decides there (implementation policy):
 * `"insensitive"` (the default) folds it as on 2.x, so that one listener on 1.6
 * and 2.x keys an identity alike whatever the version of each connection, and
 * `"sensitive"` keeps it as received. Only ASCII letters fold: no Unicode case
 * mapping aliases two identities, such as U+212A KELVIN SIGN, which 1.6
 * accepts, and "k".
 */
export function identityKey(
  identity: string,
  version: Version,
  identityCase: "insensitive" | "sensitive" = "insensitive",
): string {
  if (identityCase === "sensitive" && !version.startsWith("2.")) return identity;
  return identity.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}

/**
 * Station side: the path segment of `identity`, refused as the CSMS would refuse
 * it, so that an invalid identity never reaches the network.
 */
export function encodeIdentity(
  identity: string,
  version: Version,
): Result<string, IdentityFailure> {
  const checked = check(identity, version);
  if (!checked.ok) return checked;
  try {
    // Throws a URIError on a lone surrogate, which UTF-8 cannot encode.
    return { ok: true, value: encodeURIComponent(identity) };
  } catch {
    return failure("malformed");
  }
}
