// The security profiles of a station connection (#26, ADR 0016): profiles 0
// to 2 (profile 3 comes with its TLS material). A configuration that would
// lower the profile, or send credentials where they do not belong, is refused
// before any I/O with a `WebSocketConfigurationError`, never by falling back:
// no path of this module turns a configured profile into a lower one.
import type { Result, Version } from "../../model/index.js";
import { encodeBasicAuthorization } from "./core/basic-auth.js";
import type { ClientAdapter } from "./core/client.js";

/**
 * A secret: its value, or a function that gives it, called once per
 * connection attempt. Its value is never kept on any object the SDK returns.
 */
export type Secret = string | (() => string | PromiseLike<string>);

/**
 * The security profile of a station connection: 0 (none, the default), 1
 * (Basic authentication, `ws:` or `wss:`) or 2 (TLS and Basic authentication,
 * `wss:` only). `password` is the 1.6 `AuthorizationKey` as 32 to 40
 * hexadecimal digits, or the 2.0.1 and 2.1 `BasicAuthPassword`.
 */
export type WebSocketSecurity =
  | { readonly profile: 0; readonly password?: never }
  | { readonly profile: 1 | 2; readonly password: Secret };

/** Why a connection was refused before any I/O. */
export type WebSocketConfigurationReason =
  /** A profile the SDK does not support, or a `security` that is not one. */
  | "unsupported-profile"
  /** A password given with profile 0. */
  | "unexpected-password"
  /** No password given with profile 1 or 2. */
  | "missing-password"
  /** Profile 2 over `ws:`: TLS needs `wss:`. */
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
  | "headers-unsupported";

/** A configuration `connectWebSocket` refuses before any I/O. Carries no secret. */
export interface WebSocketConfigurationError {
  readonly kind: "configuration";
  readonly reason: WebSocketConfigurationReason;
}

/** What a connection needs to authenticate: none at profile 0. */
export interface SecurityPlan {
  readonly identity: string;
  readonly password: Secret;
  readonly family: "1.6" | "2";
}

const refuse = (
  reason: WebSocketConfigurationReason,
): Result<never, WebSocketConfigurationError> => ({
  ok: false,
  error: { kind: "configuration", reason },
});

/**
 * Checks `security` against the URL, the identity, the versions offered and
 * the client adapter, before any I/O. Gives the plan of the Basic header, or
 * `undefined` at profile 0.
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
  const { password } = (security ?? {}) as { readonly password?: unknown };
  if (profile === 0 && password !== undefined) return refuse("unexpected-password");
  const url = new URL(connection.url);
  if (url.username !== "" || url.password !== "") return refuse("url-userinfo");
  if (profile === 0) return { ok: true, value: undefined };
  if (profile >= 2 && url.protocol !== "wss:") return refuse("insecure-scheme");
  if (connection.client.capabilities?.headers !== true) return refuse("headers-unsupported");
  const families = new Set(connection.versions.map((version) => (version === "1.6" ? "1.6" : "2")));
  if (families.size !== 1) return refuse("mixed-password-encodings");
  // A00.FR.204/303 (2.0.1, 2.1); for 1.6 too, as the header could not be split.
  if (connection.identity.includes(":")) return refuse("identity-colon");
  if (password === undefined) return refuse("missing-password");
  if (typeof password !== "string" && typeof password !== "function") {
    return refuse("malformed-password");
  }
  const [family] = families;
  return {
    ok: true,
    value: { identity: connection.identity, password: password as Secret, family: family ?? "2" },
  };
}

/** The profile of `security`, when it is one the SDK supports. */
function profileOf(security: unknown): 0 | 1 | 2 | undefined {
  if (typeof security !== "object" || security === null) return undefined;
  const { profile } = security as { readonly profile?: unknown };
  return profile === 0 || profile === 1 || profile === 2 ? profile : undefined;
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
function passwordBytes(password: unknown, family: SecurityPlan["family"]): Uint8Array | undefined {
  if (typeof password !== "string") return undefined;
  if (family === "1.6") {
    if (!AUTHORIZATION_KEY.test(password)) return undefined;
    return Uint8Array.from(password.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  }
  // "The password SHALL be sent as a UTF-8 encoded string" (A00.FR.205).
  return PASSWORD_STRING.test(password) ? new TextEncoder().encode(password) : undefined;
}

/**
 * The headers of `plan`: its password, asked of its provider now, checked,
 * then encoded. A provider that throws or rejects is `unavailable-password`,
 * without its error.
 */
export async function authorizationHeaders(
  plan: SecurityPlan,
): Promise<Result<Readonly<Record<string, string>>, WebSocketConfigurationError>> {
  let password: unknown;
  try {
    password = typeof plan.password === "function" ? await plan.password() : plan.password;
  } catch {
    return refuse("unavailable-password");
  }
  const bytes = passwordBytes(password, plan.family);
  if (bytes === undefined) return refuse("malformed-password");
  return { ok: true, value: { Authorization: encodeBasicAuthorization(plan.identity, bytes) } };
}
