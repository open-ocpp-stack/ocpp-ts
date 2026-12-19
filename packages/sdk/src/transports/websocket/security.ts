// The security profiles of a station connection (#26, ADR 0016): profiles 0
// to 3. A configuration that would
// lower the profile, or send credentials where they do not belong, is refused
// before any I/O with a `WebSocketConfigurationError`, never by falling back:
// no path of this module turns a configured profile into a lower one.
import type { Result, Version } from "../../model/index.js";
import { encodeBasicAuthorization } from "./core/basic-auth.js";
import type { ClientAdapter, ClientOpenOptions, ClientTlsOptions } from "./core/client.js";

/**
 * A secret: its value, or a function that gives it, called once per
 * connection attempt. Its value is never kept on any object the SDK returns.
 */
export type Secret = string | (() => string | PromiseLike<string>);

/**
 * How a station checks the TLS server of profiles 2 and 3. The server
 * certificate is always verified (SW16 A00.FR.307, P2-201 A00.FR.308): there is
 * no option to turn that off.
 *
 * The runtime checks the host name as RFC 2818 does: against the SAN dNSName
 * (or iPAddress) entries, and the CN only when there is no SAN. OCPP wants the
 * CN to match the FQDN of the CSMS (SW16 A00.FR.308, P2-201 A00.FR.309 and
 * A00.FR.510), and says a SAN dNSName SHOULD NOT be used (A00.FR.511 note).
 * The SDK leaves that check to the runtime and does not re-implement it.
 */
export interface WebSocketTls {
  /**
   * The trust anchors, as PEM, that replace the default store of the runtime:
   * the private CA of the CSMS, for instance.
   */
  readonly ca?: Secret;
  /** The host name sent as SNI and checked against the server certificate, instead of the URL's. */
  readonly servername?: string;
}

/** The TLS material of profile 3: that of profile 2, and the client certificate. */
export interface WebSocketClientTls extends WebSocketTls {
  /** The client certificate, as PEM, whose CN is the serial number of the station (A00.FR.511). */
  readonly cert: Secret;
  /** The private key of `cert`, as PEM. */
  readonly key: Secret;
}

/**
 * The security profile of a station connection: 0 (none, the default), 1
 * (Basic authentication, `ws:` or `wss:`), 2 (TLS and Basic authentication,
 * `wss:` only) or 3 (TLS with a client certificate, `wss:` only, without Basic
 * authentication). `password` is the 1.6 `AuthorizationKey` as 32 to 40
 * hexadecimal digits, or the 2.0.1 and 2.1 `BasicAuthPassword`. TLS material,
 * like a password, is a value or a provider called once per attempt.
 */
export type WebSocketSecurity =
  | { readonly profile: 0; readonly password?: never; readonly tls?: never }
  | { readonly profile: 1; readonly password: Secret; readonly tls?: never }
  | { readonly profile: 2; readonly password: Secret; readonly tls?: WebSocketTls }
  | { readonly profile: 3; readonly password?: never; readonly tls: WebSocketClientTls };

/** Why a connection was refused before any I/O. */
export type WebSocketConfigurationReason =
  /**
   * A profile the SDK does not support, or a `security` that is not one. An
   * offer of OCPP 1.2 or 1.5 supports profile 0 only: the profiles are those
   * of the 1.6 Security Whitepaper, which no 1.2 or 1.5 source has
   * (implementation policy, #90).
   */
  | "unsupported-profile"
  /** A password given with profile 0 or 3. */
  | "unexpected-password"
  /** No password given with profile 1 or 2. */
  | "missing-password"
  /** Profile 2 or 3 over `ws:`: TLS needs `wss:`. */
  | "insecure-scheme"
  /** The URL holds a username or a password: credentials go through `security` alone. */
  | "url-userinfo"
  /**
   * Offers of 1.6 and of 2.0.1 or 2.1 with Basic authentication: the header
   * is sent before the server selects a version, and their passwords differ.
   */
  | "mixed-password-encodings"
  /** An identity holding ":", which a Basic header cannot carry as its username. */
  | "identity-colon"
  /** The password is not one of the editions offered. */
  | "malformed-password"
  /** The password provider threw or rejected: nothing of its error is kept. */
  | "unavailable-password"
  /** The client adapter cannot send the headers the profile needs. */
  | "headers-unsupported"
  /**
   * TLS material given with profile 0 or 1, even over `wss:`, or a client
   * certificate with profile 2: TLS is profile 2's, a client certificate 3's.
   */
  | "unexpected-tls"
  /** Profile 3 without its client certificate or the key of it. */
  | "missing-certificate"
  /** TLS material that is not an object of PEM strings or of providers of one. */
  | "malformed-tls"
  /** A provider of TLS material threw or rejected: nothing of its error is kept. */
  | "unavailable-tls"
  /** The client adapter cannot honour the TLS material given: dropping it would widen trust. */
  | "tls-unsupported"
  /**
   * Profile 2 or 3 while `NODE_TLS_REJECT_UNAUTHORIZED` is "0", with a client
   * adapter that cannot force the check of the server certificate the
   * variable turns off (SW16 A00.FR.307, P2-201 A00.FR.308).
   */
  | "tls-verification-disabled";

/** A configuration `connectWebSocket` refuses before any I/O. Carries no secret. */
export interface WebSocketConfigurationError {
  readonly kind: "configuration";
  readonly reason: WebSocketConfigurationReason;
}

/** What the Basic header of profiles 1 and 2 needs. */
interface BasicPlan {
  readonly identity: string;
  readonly password: Secret;
  readonly family: "1.6" | "2";
}

/** The TLS material of profiles 2 and 3, not yet asked of its providers. */
type TlsPlan = Partial<WebSocketClientTls>;

/** What a connection needs to authenticate: none at profile 0. */
export interface SecurityPlan {
  readonly basic?: BasicPlan;
  readonly tls?: TlsPlan;
}

const refuse = (
  reason: WebSocketConfigurationReason,
): Result<never, WebSocketConfigurationError> => ({
  ok: false,
  error: { kind: "configuration", reason },
});

/**
 * Checks `security` against the URL, the identity, the versions offered and
 * the client adapter, before any I/O. Gives the plan of the Basic header and
 * of the TLS material, or `undefined` at profile 0.
 */
export function planSecurity(
  security: unknown,
  connection: {
    readonly url: string;
    readonly identity: string;
    readonly versions: readonly Version[];
    readonly client: ClientAdapter;
  },
): Result<SecurityPlan | undefined, WebSocketConfigurationError> {
  const profile = security === undefined ? 0 : profileOf(security);
  if (profile === undefined) return refuse("unsupported-profile");
  if (profile !== 0 && connection.versions.some(isLegacy)) return refuse("unsupported-profile");
  const { password, tls } = (security ?? {}) as {
    readonly password?: unknown;
    readonly tls?: unknown;
  };
  if ((profile === 0 || profile === 3) && password !== undefined) {
    return refuse("unexpected-password");
  }
  if (profile <= 1 && tls !== undefined) return refuse("unexpected-tls");
  const url = new URL(connection.url);
  if (url.username !== "" || url.password !== "") return refuse("url-userinfo");
  if (profile === 0) return { ok: true, value: undefined };
  if (profile >= 2 && url.protocol !== "wss:") return refuse("insecure-scheme");
  const tlsPlan = planTls(profile, tls, connection.client);
  if (tlsPlan !== undefined && !tlsPlan.ok) return tlsPlan;
  // An adapter with the `tls` capability forces the check; another one leaves
  // it to the runtime, which this variable turns off on Node.
  if (profile >= 2 && connection.client.capabilities?.tls !== true && verificationDisabled()) {
    return refuse("tls-verification-disabled");
  }
  const tlsPart = tlsPlan === undefined ? {} : { tls: tlsPlan.value };
  if (profile === 3) return { ok: true, value: tlsPart };
  if (connection.client.capabilities?.headers !== true) return refuse("headers-unsupported");
  const families = new Set(connection.versions.map((version) => (version === "1.6" ? "1.6" : "2")));
  if (families.size !== 1) return refuse("mixed-password-encodings");
  // A00.FR.204/303 (2.0.1, 2.1); for 1.6 too, as the header could not be split.
  if (connection.identity.includes(":")) return refuse("identity-colon");
  if (password === undefined) return refuse("missing-password");
  if (typeof password !== "string" && typeof password !== "function") {
    return refuse("malformed-password");
  }
  const family: BasicPlan["family"] = families.has("1.6") ? "1.6" : "2";
  const basic = {
    identity: connection.identity,
    password: password as Secret,
    family,
  };
  return { ok: true, value: { basic, ...tlsPart } };
}

/**
 * Whether `NODE_TLS_REJECT_UNAUTHORIZED` turns off the check of server
 * certificates, read from the global `process` without importing it.
 */
function verificationDisabled(): boolean {
  const scope = globalThis as {
    readonly process?: { readonly env?: Readonly<Record<string, string | undefined>> };
  };
  return scope.process?.env?.NODE_TLS_REJECT_UNAUTHORIZED === "0";
}

const isSecret = (value: unknown): boolean =>
  value === undefined || typeof value === "string" || typeof value === "function";

/**
 * The TLS plan of profile 2 or 3: `undefined` at profile 2 without `tls`,
 * which the runtime checks against its default store.
 */
function planTls(
  profile: 1 | 2 | 3,
  tls: unknown,
  client: ClientAdapter,
): Result<TlsPlan, WebSocketConfigurationError> | undefined {
  if (profile !== 3 && tls === undefined) return undefined;
  if (profile === 3 && tls === undefined) return refuse("missing-certificate");
  if (typeof tls !== "object" || tls === null) return refuse("malformed-tls");
  const { ca, cert, key, servername } = tls as Readonly<Record<keyof TlsPlan, unknown>>;
  if (profile === 3 && (cert === undefined || key === undefined)) {
    return refuse("missing-certificate");
  }
  if (profile !== 3 && (cert !== undefined || key !== undefined)) return refuse("unexpected-tls");
  if (![ca, cert, key].every(isSecret)) return refuse("malformed-tls");
  if (servername !== undefined && typeof servername !== "string") return refuse("malformed-tls");
  // An adapter that dropped `ca` would trust the default store instead.
  if (client.capabilities?.tls !== true) return refuse("tls-unsupported");
  const plan: Record<string, unknown> = {};
  for (const [name, value] of Object.entries({ ca, cert, key, servername })) {
    if (value !== undefined) plan[name] = value;
  }
  return { ok: true, value: plan as TlsPlan };
}

/** OCPP 1.2 and 1.5, which have no security profile but 0 (implementation policy, #90). */
export const isLegacy = (version: Version): boolean => version === "1.2" || version === "1.5";

/** The profile of `security`, when it is one the SDK supports. */
export function profileOf(security: unknown): 0 | 1 | 2 | 3 | undefined {
  if (typeof security !== "object" || security === null) return undefined;
  const { profile } = security as { readonly profile?: unknown };
  return profile === 0 || profile === 1 || profile === 2 || profile === 3 ? profile : undefined;
}

// 1.6: "Minimal 16-bytes long, [...] Hexadecimal represented (20 bytes maximum,
// represented as a string of up to 40 hexadecimal digits)" (SW16 A00.FR.205 /
// A00.FR.304), the 20-byte key of J16 §6.2.2.
const AUTHORIZATION_KEY = /^(?:[0-9A-Fa-f]{2}){16,20}$/;
// 2.0.1, 2.1: a passwordString (P2-201 §2.1.4) of "minimum 16 and a maximum as
// defined by the maxLimit of configuration variable BasicAuthPassword, which
// must be at least 40 characters and at most 64" (A00.FR.205 / A00.FR.304):
// 64, the largest a CSMS may configure.
const PASSWORD_STRING = new RegExp("^[a-zA-Z0-9*\\-_=:+|@.]{16,64}$");

/** The bytes of `password` for `family`, or `undefined` when it is not one. */
function passwordBytes(password: unknown, family: BasicPlan["family"]): Uint8Array | undefined {
  if (typeof password !== "string") return undefined;
  if (family === "1.6") {
    if (!AUTHORIZATION_KEY.test(password)) return undefined;
    return Uint8Array.from(password.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  }
  // "The password SHALL be sent as a UTF-8 encoded string" (A00.FR.205).
  return PASSWORD_STRING.test(password) ? new TextEncoder().encode(password) : undefined;
}

/**
 * The value of `secret`, asked of its provider now. A provider that throws or
 * rejects is `reason`: nothing of its error is kept. The value is not checked.
 */
async function resolveSecret(
  secret: Secret,
  reason: "unavailable-password" | "unavailable-tls",
): Promise<Result<unknown, WebSocketConfigurationError>> {
  try {
    return { ok: true, value: typeof secret === "function" ? await secret() : secret };
  } catch {
    return refuse(reason);
  }
}

/**
 * The headers of `plan`: its password, asked of its provider now, checked,
 * then encoded. A provider that throws or rejects is `unavailable-password`,
 * without its error.
 */
async function authorizationHeaders(
  plan: BasicPlan,
): Promise<Result<Readonly<Record<string, string>>, WebSocketConfigurationError>> {
  const password = await resolveSecret(plan.password, "unavailable-password");
  if (!password.ok) return password;
  const bytes = passwordBytes(password.value, plan.family);
  if (bytes === undefined) return refuse("malformed-password");
  return { ok: true, value: { Authorization: encodeBasicAuthorization(plan.identity, bytes) } };
}

/**
 * The TLS options of `plan`: each material asked of its provider now. A
 * provider that throws or rejects is `unavailable-tls`, without its error; one
 * that gives no string is `malformed-tls`.
 */
async function tlsOptions(
  plan: TlsPlan,
): Promise<Result<ClientTlsOptions, WebSocketConfigurationError>> {
  const options: Record<string, string> = {};
  for (const name of ["ca", "cert", "key"] as const) {
    const secret = plan[name];
    if (secret === undefined) continue;
    const value = await resolveSecret(secret, "unavailable-tls");
    if (!value.ok) return value;
    if (typeof value.value !== "string") return refuse("malformed-tls");
    options[name] = value.value;
  }
  if (plan.servername !== undefined) options.servername = plan.servername;
  return { ok: true, value: options };
}

/**
 * What `plan` adds to the handshake, asked of its providers now: the
 * `Authorization` header of profiles 1 and 2, the TLS material of profiles 2
 * and 3. Nothing of it is kept past the call to the adapter.
 */
export async function openOptions(
  plan: SecurityPlan,
): Promise<Result<ClientOpenOptions, WebSocketConfigurationError>> {
  const headers = plan.basic === undefined ? undefined : await authorizationHeaders(plan.basic);
  if (headers !== undefined && !headers.ok) return headers;
  const tls = plan.tls === undefined ? undefined : await tlsOptions(plan.tls);
  if (tls !== undefined && !tls.ok) return tls;
  return {
    ok: true,
    value: {
      ...(headers === undefined ? {} : { headers: headers.value }),
      ...(tls === undefined ? {} : { tls: tls.value }),
    },
  };
}
