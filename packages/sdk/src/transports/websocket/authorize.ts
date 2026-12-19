// The security profiles of a listener (#26, ADR 0016): the transport security
// and the Basic header a request needs before `authorize` is asked. One
// profile per listener: "there is only one security profile in use per port"
// (SW16 A00.FR.006, P2-201 A00.FR.006).
import type { Result, Version } from "../../model/index.js";
import type { HandshakeFailure } from "../../rpc/handshake.js";
import { decodeBasicAuthorization } from "./core/basic-auth.js";
import type { BasicCredentials } from "./core/basic-auth.js";
import type { ConnectionInfo, PeerCertificate } from "./core/socket.js";
import { isLegacy, profileOf } from "./security.js";

/** The decoded Basic credentials of a request: the password stays bytes, as a 1.6 key is not UTF-8. */
export type WebSocketCredentials = BasicCredentials;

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
   * profile 3 it is always there and verified, and the SDK compares its
   * `subjectCN` with the `serialNumber` that `authorize` accepts with
   * (A00.FR.405): see {@link CertificateAuthorize}.
   */
  readonly peerCertificate?: PeerCertificate;
  readonly remoteAddress?: string;
}

/**
 * What `authorize` decides: anything but `{ ok: true }` refuses, with 401,
 * which does not tell a peer whether the identity exists (implementation
 * policy). A refusal with exactly `reason: "unknown-identity"` says the
 * application does not know the station identity, and opts into the 404
 * that J16 §3.2, J201 §3.2 and J21 §3.3 ask for ("SHOULD").
 */
export type AuthorizeDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason?: "unknown-identity" };

/** Decides whether a request that passed every check of its profile gets a connection. */
export type Authorize = (
  request: AuthorizeRequest,
) => AuthorizeDecision | PromiseLike<AuthorizeDecision>;

/**
 * What `authorize` decides at profile 3: it accepts with the serial number
 * of the station of `identity`, as the application knows it. Anything but
 * `{ ok: true, serialNumber }` refuses, with 401, or with 404 for
 * `reason: "unknown-identity"`, as {@link AuthorizeDecision} does.
 */
export type CertificateAuthorizeDecision =
  | { readonly ok: true; readonly serialNumber: string }
  | { readonly ok: false; readonly reason?: "unknown-identity" };

/**
 * The `authorize` of a profile 3 listener. Once it accepts, the SDK drops
 * the connection, with no HTTP answer, unless its `serialNumber` is exactly
 * the `subjectCN` of the verified client certificate: "The CSMS SHALL verify
 * that the certificate belongs to this Charging Station by checking that the
 * CN (commonName) RDN in the subject field of the certificate contains the
 * unique serial number of the Charging Station" (P2-201 A00.FR.405; SW16
 * A00.FR.405). Exact, case-sensitive equality is this SDK's interpretation of
 * "consists of" (P2-201 A00.FR.511; SW16 A00.FR.511).
 */
export type CertificateAuthorize = (
  request: AuthorizeRequest,
) => CertificateAuthorizeDecision | PromiseLike<CertificateAuthorizeDecision>;

/**
 * The security of a listener: profile 0 (none, the default), 1 (Basic
 * authentication), 2 (TLS and Basic authentication) or 3 (TLS with client
 * certificates). From profile 1, `authorize` is required; at profile 3 it
 * accepts with the serial number of the station ({@link CertificateAuthorize}),
 * which profiles 1 and 2 ignore.
 */
export type WebSocketListenerSecurity =
  | { readonly security?: { readonly profile: 0 }; readonly authorize?: Authorize }
  | { readonly security: { readonly profile: 1 | 2 }; readonly authorize: Authorize }
  | {
      readonly security: { readonly profile: 1 | 2 | 3 };
      readonly authorize: CertificateAuthorize;
    };

/** The checked security of a listener. */
export interface ListenerSecurity {
  readonly profile: 0 | 1 | 2 | 3;
  readonly authorize?: Authorize | CertificateAuthorize;
}

/**
 * Checks the security options of a listener.
 *
 * @throws TypeError when `security` is not a profile from 0 to 3, `authorize`
 * is given and not a function, or missing from profile 1.
 */
export function checkListenerSecurity(
  options: {
    readonly security?: unknown;
    readonly authorize?: unknown;
  },
  versions: readonly Version[],
): ListenerSecurity {
  const { security, authorize } = options;
  const profile = security === undefined ? 0 : profileOf(security);
  if (profile === undefined) {
    throw new TypeError("The security of a listener is a profile from 0 to 3");
  }
  if (profile !== 0 && versions.some(isLegacy)) {
    throw new TypeError("A listener that offers OCPP 1.2 or 1.5 has security profile 0 only");
  }
  if (authorize !== undefined && typeof authorize !== "function") {
    throw new TypeError("The authorize of a listener is a function");
  }
  if (profile >= 1 && authorize === undefined) {
    throw new TypeError("A listener needs authorize from security profile 1");
  }
  return { profile, ...(authorize !== undefined && { authorize: authorize as Authorize }) };
}

/** A refusal: the failure told, and the HTTP status answered, or none to drop the connection. */
export interface Refusal {
  readonly failure: HandshakeFailure;
  readonly status?: number;
}

/**
 * The refusal of an authentication that failed: 401, `auth-refused`. 401 is
 * implementation policy: only the sequence diagrams of the editions show
 * "HTTP/401 Authorization Required" (SW16 Fig. 1, P2-201 and P2-21 Fig. 2);
 * no normative text names a status for a refused authentication.
 */
export const authRefused = Object.freeze({
  failure: Object.freeze({ kind: "auth-refused" }),
  status: 401,
});

/**
 * The refusal of an identity `authorize` does not know: 404, `identity` /
 * `unknown`, as a malformed identity gets. Only when `authorize` says so: a
 * 404 tells which identities exist.
 */
const unknownIdentity: Refusal = Object.freeze({
  failure: Object.freeze({ kind: "identity", reason: "unknown" }),
  status: 404,
});

/**
 * The refusal of a profile 3 certificate that does not belong to the
 * station: dropped with no HTTP answer, as a certificate that fails
 * verification is (A00.FR.407), `tls` / `identity-mismatch`.
 */
const identityMismatch: Refusal = Object.freeze({
  failure: Object.freeze({ kind: "tls", reason: "identity-mismatch" }),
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
 * - then `authorize`, when the listener has one, is asked, once;
 * - at profile 3, once `authorize` accepted, its `serialNumber` must be a
 *   non-empty string equal to the `subjectCN` of the client certificate
 *   (A00.FR.405, A00.FR.511), or the connection is dropped.
 *
 * Gives the refusal, or what `authorize` answers (`undefined` without one):
 * a promise of the refusal, or of `undefined` when it accepts, which never
 * rejects: a throw, a rejection or anything but `{ ok: true }` refuses with
 * 401, or with 404 for exactly `{ ok: false, reason: "unknown-identity" }`,
 * and nothing of an error is kept.
 */
export function checkSecurity(
  security: ListenerSecurity,
  connection: ConnectionInfo,
  negotiated: {
    readonly identity: string;
    readonly version: Version;
    readonly subprotocol: string;
  },
): Result<Promise<Refusal | undefined> | undefined, HandshakeFailure> {
  const { profile, authorize } = security;
  const secure = connection.secure === true;
  const { peerCertificate } = connection;
  const header = connection.header("authorization");
  const credentials = header === undefined ? undefined : decodeBasicAuthorization(header);
  if ((profile === 1 || profile === 2) && credentials?.username !== negotiated.identity) {
    return { ok: false, error: authRefused.failure };
  }
  if (authorize === undefined) return { ok: true, value: undefined };
  const request: AuthorizeRequest = {
    ...negotiated,
    ...(credentials !== undefined && { credentials: redacted(credentials) }),
    secure,
    ...(peerCertificate !== undefined && { peerCertificate }),
    ...(connection.remoteAddress !== undefined && { remoteAddress: connection.remoteAddress }),
  };
  const decide = (decision: unknown): Refusal | undefined => {
    if (typeof decision !== "object" || decision === null) return authRefused;
    const { ok, serialNumber, reason } = decision as {
      readonly ok?: unknown;
      readonly serialNumber?: unknown;
      readonly reason?: unknown;
    };
    if (ok !== true) {
      return ok === false && reason === "unknown-identity" ? unknownIdentity : authRefused;
    }
    if (profile !== 3) return undefined;
    const cn = peerCertificate?.subjectCN;
    return typeof serialNumber === "string" && serialNumber !== "" && serialNumber === cn
      ? undefined
      : identityMismatch;
  };
  return { ok: true, value: ask(authorize, Object.freeze(request), decide) };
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

/**
 * Asks `authorize`, and `decide` of its answer: a throw or a rejection, of
 * either, refuses with 401.
 */
function ask(
  authorize: Authorize | CertificateAuthorize,
  request: AuthorizeRequest,
  decide: (decision: unknown) => Refusal | undefined,
): Promise<Refusal | undefined> {
  try {
    return Promise.resolve(authorize(request))
      .then(decide)
      .catch(() => authRefused);
  } catch {
    return Promise.resolve(authRefused);
  }
}
