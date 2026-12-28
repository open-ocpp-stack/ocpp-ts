// The station identity in the path of the connection URL. The station appends
// "a '/' [...] and then a string uniquely identifying" it, "percent-encoded as
// necessary as described in [RFC3986]": J16 §3.1.1 (1.6), J201 §3.1.1 (2.0.1),
// J21 §3.1.1 (2.1).
import type { Result, Version } from "../../../model/index.js";
import { subprotocolOf } from "../../../wire/subprotocol.js";
import type { HandshakeFailure } from "../../../rpc/handshake.js";

/** Why a string is not the identity of a station, for a version of OCPP. */
export type IdentityFailure = Extract<HandshakeFailure, { readonly kind: "identity" }>;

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

/**
 * The path segment of `identity` in the URL of a connection that offers `versions`,
 * percent-encoded: what `connectWebSocket` appends to its `url`, and refuses, with the
 * same verdict. For an application that opens the socket itself, or that wants to know
 * before it does. Pure: no I/O, and no state.
 *
 * The identity must be one for every version, as the server may select any of them: the
 * failure is that of the first one, in their order, that refuses it.
 *
 * @throws TypeError when `versions` is no list, is empty or has an unknown version. All
 * are read before the identity is checked.
 */
export function encodeStationIdentity(
  identity: string,
  versions: readonly Version[],
): Result<string, IdentityFailure> {
  if (!Array.isArray(versions)) throw new TypeError("The versions of an identity are a list");
  // Without a version there is no rule, and an unknown one would get those of 1.6.
  if (versions.length === 0) throw new TypeError("An identity is checked for a version at least");
  for (const version of versions) subprotocolOf(version);
  let segment = failure("missing") as Result<string, IdentityFailure>;
  for (const version of versions) {
    segment = encodeIdentity(identity, version);
    if (!segment.ok) break;
  }
  return segment;
}
