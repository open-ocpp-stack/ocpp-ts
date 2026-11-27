// The security profiles of a listener (#26, ADR 0016): the transport security
// and the Basic header a request needs before `authorize` is asked. One
// profile per listener: "there is only one security profile in use per port"
// (SW16 A00.FR.006, P2-201 A00.FR.006).
import type { Version } from "../../model/index.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { decodeBasicAuthorization } from "./core/basic-auth.js";
import type { ConnectionInfo, PeerCertificate } from "./core/socket.js";

/** The decoded Basic credentials of a request: the password stays bytes, as a 1.6 key is not UTF-8. */
export interface WebSocketCredentials {
  readonly username: string;
  readonly password: Uint8Array;
}

/**
 * What `authorize` is told of a request to upgrade, built for that call only.
 * Never the `Authorization` header itself.
 */
export interface AuthorizeRequest {
  /** The station identity of the connection URL, decoded. */
  readonly identity: string;
  /** The version of the negotiated subprotocol. */
  readonly version: Version;
  readonly subprotocol: string;
  /** The Basic credentials, when the request has a well-formed Basic header. */
  readonly credentials?: WebSocketCredentials;
  /** Whether the connection runs over TLS, as its adapter tells. */
  readonly secure: boolean;
  /**
   * A summary of the client certificate, when the peer presented one. At
   * profile 3 it is always there and verified; the SDK checks nothing else of
   * it: comparing its CN with the serial number of the station is
   * `authorize`'s part (A00.FR.405).
   */
  readonly peerCertificate?: PeerCertificate;
  readonly remoteAddress?: string;
}

/** What `authorize` decides: anything but `{ ok: true }` refuses. */
export type AuthorizeDecision = { readonly ok: true } | { readonly ok: false };

/** Decides whether a request that passed every check of its profile gets a connection. */
export type Authorize = (
  request: AuthorizeRequest,
) => AuthorizeDecision | PromiseLike<AuthorizeDecision>;

/**
 * The security of a listener: profile 0 (none, the default), 1 (Basic
 * authentication), 2 (TLS and Basic authentication) or 3 (TLS with client
 * certificates). From profile 1, `authorize` is required.
 */
export type WebSocketListenerSecurity =
  | { readonly security?: { readonly profile: 0 }; readonly authorize?: Authorize }
  | { readonly security: { readonly profile: 1 | 2 | 3 }; readonly authorize: Authorize };

/** The checked security of a listener. */
export interface ListenerSecurity {
  readonly profile: 0 | 1 | 2 | 3;
  readonly authorize?: Authorize;
}

/**
 * Checks the security options of a listener.
 *
 * @throws TypeError when `security` is not a profile from 0 to 3, `authorize`
 * is given and not a function, or missing from profile 1.
 */
export function checkListenerSecurity(options: {
  readonly security?: unknown;
  readonly authorize?: unknown;
}): ListenerSecurity {
  const { security, authorize } = options;
  const profile =
    security === undefined
      ? 0
      : typeof security === "object" && security !== null
        ? (security as { readonly profile?: unknown }).profile
        : undefined;
  if (profile !== 0 && profile !== 1 && profile !== 2 && profile !== 3) {
    throw new TypeError("The security of a listener is a profile from 0 to 3");
  }
  if (authorize !== undefined && typeof authorize !== "function") {
    throw new TypeError("The authorize of a listener is a function");
  }
  if (profile >= 1 && authorize === undefined) {
    throw new TypeError("A listener needs authorize from security profile 1");
  }
  return { profile, ...(authorize !== undefined && { authorize: authorize as Authorize }) };
}

/** Why a request is refused before any session: with no HTTP answer when `status` is absent. */
export interface SecurityRefusal {
  readonly failure: HandshakeFailure;
  readonly status?: number;
}

// 401 is implementation policy: only the sequence diagrams of the editions
// show "HTTP/401 Authorization Required" (SW16 Fig. 1, P2-201 and P2-21
// Fig. 2); no normative text names a status for a refused authentication.
const UNAUTHORIZED = 401;

/** The refusal of an authentication that failed: 401, `auth-refused`. */
export const authRefused: SecurityRefusal = Object.freeze({
  failure: Object.freeze({ kind: "auth-refused" }),
  status: UNAUTHORIZED,
});

/**
 * Checks the transport of a request against the profile of its listener,
 * before its subprotocol and identity are looked at, so that a peer refused
 * here gets no HTTP answer at all and learns nothing of the listener:
 * - from profile 2, a connection its adapter does not tell `secure` is
 *   dropped: "The CSMS SHALL terminate the connection" (P2-201 A00.FR.002;
 *   SW16 A00.FR.002 "SHALL reject the connection");
 * - at profile 3, a connection whose client certificate is absent, or was not
 *   verified by the TLS layer, is dropped: "If the Charging Station does not
 *   own a valid certificate, or if the certification path is invalid → The
 *   CSMS SHALL terminate the connection" (P2-201 A00.FR.407, SW16 A00.FR.407).
 *
 * Gives the failure of a request to drop with no answer, or `undefined`.
 */
export function checkTransport(
  security: ListenerSecurity,
  connection: ConnectionInfo,
): HandshakeFailure | undefined {
  const { profile } = security;
  if (profile >= 2 && connection.secure !== true) return { kind: "tls", reason: "protocol" };
  if (profile === 3 && connection.peerCertificate?.verified !== true) {
    return { kind: "tls", reason: "certificate" };
  }
  return undefined;
}

/**
 * Checks a request whose transport passed {@link checkTransport} against the
 * profile of its listener, after its subprotocol and identity, in this order:
 * - at profiles 1 and 2, a request with no well-formed Basic header, or whose
 *   username is not the identity, is refused with 401: the CSMS "SHALL
 *   validate that Charging Station identity and the Basic Authentication
 *   password match with username and password in the authorization header"
 *   (P2-201 A00.FR.207 / A00.FR.324, SW16 alike); `authorize` checks the password;
 * - then `authorize`, when the listener has one, is asked, once.
 *
 * Gives the refusal, or the answer of `authorize` (`undefined` without one),
 * which never rejects: a throw, a rejection or anything but `{ ok: true }` is
 * `false`, and nothing of an error is kept.
 */
export function checkSecurity(
  security: ListenerSecurity,
  connection: ConnectionInfo,
  negotiated: {
    readonly identity: string;
    readonly version: Version;
    readonly subprotocol: string;
  },
):
  | { readonly ok: false; readonly error: SecurityRefusal }
  | {
      readonly ok: true;
      readonly value: Promise<boolean> | undefined;
    } {
  const { profile, authorize } = security;
  const secure = connection.secure === true;
  const { peerCertificate } = connection;
  const header = connection.header("authorization");
  const credentials = header === undefined ? undefined : decodeBasicAuthorization(header);
  if ((profile === 1 || profile === 2) && credentials?.username !== negotiated.identity) {
    return { ok: false, error: authRefused };
  }
  if (authorize === undefined) return { ok: true, value: undefined };
  const request: AuthorizeRequest = {
    ...negotiated,
    ...(credentials !== undefined && { credentials: redacted(credentials) }),
    secure,
    ...(peerCertificate !== undefined && { peerCertificate }),
    ...(connection.remoteAddress !== undefined && { remoteAddress: connection.remoteAddress }),
  };
  return { ok: true, value: ask(authorize, Object.freeze(request)) };
}

// The symbol of Node's `util.inspect`, from the global registry: no `node:`
// import, and runtimes without it ignore it.
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/**
 * Credentials that read their password but never render it: the password is
 * not enumerable, so that keys, values, spreads and JSON leave it out, and
 * `util.inspect` (so `console.log`) shows it redacted.
 */
function redacted(credentials: WebSocketCredentials): WebSocketCredentials {
  const { username, password } = credentials;
  return Object.freeze(
    Object.defineProperties(
      { username },
      {
        password: { value: password },
        toJSON: { value: () => ({ username }) },
        [INSPECT]: { value: () => ({ username, password: "[redacted]" }) },
      },
    ),
  ) as WebSocketCredentials;
}

/** Asks `authorize`: `true` only for `{ ok: true }`. */
function ask(authorize: Authorize, request: AuthorizeRequest): Promise<boolean> {
  try {
    return Promise.resolve(authorize(request)).then(
      (decision: unknown) =>
        typeof decision === "object" &&
        decision !== null &&
        (decision as { readonly ok?: unknown }).ok === true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}
