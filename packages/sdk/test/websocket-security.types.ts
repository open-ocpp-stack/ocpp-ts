// Compiled by `check`, not run. The `security` option of `connectWebSocket`
// (#26): the profiles it takes, and the password and TLS material each one
// needs or refuses; the `security` and `authorize` of `listenWebSocket`.
import { createServer } from "node:http";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import type {
  Authorize,
  AuthorizeDecision,
  AuthorizeRequest,
  CertificateAuthorize,
  CertificateAuthorizeDecision,
  WebSocketCredentials,
} from "../src/transports/websocket/authorize.js";
import type { ClientAdapter, ClientCapabilities } from "../src/transports/websocket/core/client.js";
import type { PeerCertificate } from "../src/transports/websocket/core/socket.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { WebSocketListener } from "../src/transports/websocket/listen.js";
import type {
  Secret,
  WebSocketConfigurationError,
  WebSocketClientTls,
  WebSocketConfigurationReason,
  WebSocketSecurity,
  WebSocketTls,
} from "../src/transports/websocket/security.js";
import { offer16 } from "./session-peer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

const station = createStation({ offers: [offer16] });
const client = wsClient(WebSocket);
const base = { url: "wss://csms.example/ocpp", identity: "CP1", client } as const;
const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";

void connectWebSocket(station, base);
void connectWebSocket(station, { ...base, security: { profile: 0 } });
void connectWebSocket(station, { ...base, security: { profile: 1, password: KEY } });
void connectWebSocket(station, { ...base, security: { profile: 2, password: () => KEY } });
void connectWebSocket(station, {
  ...base,
  security: { profile: 2, password: async () => Promise.resolve(KEY) },
});

// @ts-expect-error Profile 0 sends no credentials.
void connectWebSocket(station, { ...base, security: { profile: 0, password: KEY } });
// @ts-expect-error Profile 1 needs a password.
void connectWebSocket(station, { ...base, security: { profile: 1 } });
// @ts-expect-error Profile 2 needs a password.
void connectWebSocket(station, { ...base, security: { profile: 2 } });
const CA = "-----BEGIN CERTIFICATE-----";
void connectWebSocket(station, { ...base, security: { profile: 2, password: KEY, tls: {} } });
void connectWebSocket(station, {
  ...base,
  security: { profile: 2, password: KEY, tls: { ca: CA, servername: "csms.example" } },
});
void connectWebSocket(station, {
  ...base,
  security: {
    profile: 3,
    tls: { cert: CA, key: () => "key", ca: async () => Promise.resolve(CA) },
  },
});

export type Profile2Tls = Expect<
  Equal<Extract<WebSocketSecurity, { profile: 2 }>["tls"], WebSocketTls | undefined>
>;
export type Profile3Tls = Expect<
  Equal<Extract<WebSocketSecurity, { profile: 3 }>["tls"], WebSocketClientTls>
>;
// @ts-expect-error Profile 2 takes no client certificate: that is profile 3.
export const profile2Cert: WebSocketTls = { cert: CA };

// @ts-expect-error Profile 3 needs its TLS material.
void connectWebSocket(station, { ...base, security: { profile: 3 } });
// @ts-expect-error Profile 3 needs a client certificate.
void connectWebSocket(station, { ...base, security: { profile: 3, tls: { key: "key" } } });
// @ts-expect-error Profile 3 needs the key of its client certificate.
void connectWebSocket(station, { ...base, security: { profile: 3, tls: { cert: CA } } });
void connectWebSocket(station, {
  ...base,
  // @ts-expect-error Profile 3 sends no Basic credentials.
  security: { profile: 3, password: KEY, tls: { cert: CA, key: "key" } },
});
void connectWebSocket(station, {
  ...base,
  // @ts-expect-error The server certificate is always verified: no switch turns it off.
  security: { profile: 2, password: KEY, tls: { rejectUnauthorized: false } },
});
void connectWebSocket(station, {
  ...base,
  // @ts-expect-error The server certificate is always verified, at profile 3 too.
  security: { profile: 3, tls: { cert: CA, key: "key", rejectUnauthorized: false } },
});
// @ts-expect-error Profile 0 has no TLS material.
void connectWebSocket(station, { ...base, security: { profile: 0, tls: { ca: CA } } });
void connectWebSocket(station, {
  ...base,
  // @ts-expect-error Profile 1 has no TLS material: TLS is profile 2.
  security: { profile: 1, password: KEY, tls: { ca: CA } },
});
// @ts-expect-error TLS material is a string or a function that gives one.
void connectWebSocket(station, { ...base, security: { profile: 3, tls: { cert: 1, key: "key" } } });
// @ts-expect-error No profile 4.
void connectWebSocket(station, { ...base, security: { profile: 4, password: KEY } });
// @ts-expect-error A password is a string or a function that gives one.
void connectWebSocket(station, { ...base, security: { profile: 1, password: 1234 } });
// @ts-expect-error A profile is a number.
export const named: WebSocketSecurity = { profile: "1", password: KEY };

export type Kind = Expect<Equal<WebSocketConfigurationError["kind"], "configuration">>;
export type Refusals = Expect<
  Equal<
    WebSocketConfigurationReason,
    | "unsupported-profile"
    | "unexpected-password"
    | "missing-password"
    | "insecure-scheme"
    | "url-userinfo"
    | "mixed-password-encodings"
    | "identity-colon"
    | "malformed-password"
    | "unavailable-password"
    | "headers-unsupported"
    | "unexpected-tls"
    | "missing-certificate"
    | "malformed-tls"
    | "unavailable-tls"
    | "tls-unsupported"
    | "tls-verification-disabled"
  >
>;
export type Capabilities = Expect<
  Equal<ClientAdapter["capabilities"], ClientCapabilities | undefined>
>;
export const declared: ClientCapabilities = { headers: true, tls: true };
// @ts-expect-error A capability is a boolean.
export const misdeclared: ClientCapabilities = { headers: "yes" };
// @ts-expect-error The TLS capability is a boolean too.
export const misdeclaredTls: ClientCapabilities = { tls: "yes" };
export type OpenTls = Expect<
  Equal<
    NonNullable<Parameters<ClientAdapter["open"]>[4]>["tls"],
    | {
        readonly ca?: string;
        readonly cert?: string;
        readonly key?: string;
        readonly servername?: string;
      }
    | undefined
  >
>;
export type Secrets = Expect<Equal<Secret, string | (() => string | PromiseLike<string>)>>;
// @ts-expect-error The headers an adapter is given are strings.
export const headers: Parameters<ClientAdapter["open"]>[4] = { headers: { Authorization: 1 } };

// The `security` and `authorize` options of `listenWebSocket`.
const csms = createCsms({ offers: [offer16] });
const server = wsServerAdapter(WebSocketServer, createServer());
const allow: Authorize = () => ({ ok: true });
const decide: Authorize = async (request) =>
  Promise.resolve({ ok: request.credentials?.username === request.identity });

export const plain: WebSocketListener = listenWebSocket(csms, { server });
listenWebSocket(csms, { server, security: { profile: 0 } });
listenWebSocket(csms, { server, authorize: allow });
listenWebSocket(csms, { server, security: { profile: 1 }, authorize: allow });
listenWebSocket(csms, { server, security: { profile: 2 }, authorize: decide });
// At profile 3, authorize accepts with the serial number of the station, which
// the SDK compares with the CN of its certificate (A00.FR.405).
const bySerial: CertificateAuthorize = (request) =>
  request.identity === "CP1" ? { ok: true, serialNumber: "SN-0001" } : { ok: false };
const bySerialLater: CertificateAuthorize = async () =>
  Promise.resolve({ ok: true, serialNumber: "SN-0001" });
listenWebSocket(csms, {
  server,
  security: { profile: 3 },
  authorize: bySerial,
  duplicates: "refuse",
});
listenWebSocket(csms, { server, security: { profile: 3 }, authorize: bySerialLater });
listenWebSocket(csms, {
  server,
  security: { profile: 3 },
  authorize: () => ({ ok: true, serialNumber: "SN-0001" }),
});
listenWebSocket(csms, { server, security: { profile: 3 }, authorize: () => ({ ok: false }) });
// At profiles 0 to 2, a serial number is allowed and ignored.
listenWebSocket(csms, { server, authorize: bySerial });
listenWebSocket(csms, { server, security: { profile: 1 }, authorize: bySerial });
listenWebSocket(csms, {
  server,
  security: { profile: 2 },
  authorize: () => ({ ok: true, serialNumber: "SN-0001" }),
});

// @ts-expect-error At profile 3, authorize accepts with the serial number of the station.
listenWebSocket(csms, { server, security: { profile: 3 }, authorize: allow });
// @ts-expect-error Nor does a decision that may accept without one.
listenWebSocket(csms, { server, security: { profile: 3 }, authorize: decide });
// @ts-expect-error Nor an inline authorize that accepts without one.
listenWebSocket(csms, { server, security: { profile: 3 }, authorize: () => ({ ok: true }) });
// @ts-expect-error A serial number is a string.
listenWebSocket(csms, {
  server,
  security: { profile: 3 },
  authorize: () => ({ ok: true, serialNumber: 1 }),
});
// A profile that may be 3 takes an authorize that accepts with a serial number.
declare const secured: 2 | 3;
listenWebSocket(csms, { server, security: { profile: secured }, authorize: bySerial });
// @ts-expect-error Not one that may accept without it.
listenWebSocket(csms, { server, security: { profile: secured }, authorize: allow });
// @ts-expect-error A profile 3 decision that accepts carries the serial number.
export const noSerial: CertificateAuthorizeDecision = { ok: true };
export type CertificateDecision = Expect<
  Equal<
    CertificateAuthorizeDecision,
    | { readonly ok: true; readonly serialNumber: string }
    | { readonly ok: false; readonly reason?: "unknown-identity" }
  >
>;

// An identity authorize does not know is refused with 404 (#215), at every profile.
export const unknown: AuthorizeDecision = { ok: false, reason: "unknown-identity" };
export const unknownAtProfile3: CertificateAuthorizeDecision = {
  ok: false,
  reason: "unknown-identity",
};
listenWebSocket(csms, {
  server,
  security: { profile: 1 },
  authorize: (request) =>
    request.identity === "CP1" ? { ok: true } : { ok: false, reason: "unknown-identity" },
});
listenWebSocket(csms, {
  server,
  security: { profile: 3 },
  authorize: () => ({ ok: false, reason: "unknown-identity" }),
});
// @ts-expect-error A refusal names no other reason.
export const otherReason: AuthorizeDecision = { ok: false, reason: "bad-password" };
// @ts-expect-error Nor at profile 3.
export const otherReason3: CertificateAuthorizeDecision = { ok: false, reason: "unknown" };
// @ts-expect-error An acceptance has no reason.
export const acceptedUnknown: AuthorizeDecision = { ok: true, reason: "unknown-identity" };
export const acceptedUnknown3: CertificateAuthorizeDecision = {
  ok: true,
  serialNumber: "SN-0001",
  // @ts-expect-error Nor one at profile 3.
  reason: "unknown-identity",
};

// @ts-expect-error Profile 1 needs authorize.
listenWebSocket(csms, { server, security: { profile: 1 } });
// @ts-expect-error Profile 2 needs authorize.
listenWebSocket(csms, { server, security: { profile: 2 } });
// @ts-expect-error Profile 3 needs authorize.
listenWebSocket(csms, { server, security: { profile: 3 } });
// @ts-expect-error No profile 4.
listenWebSocket(csms, { server, security: { profile: 4 }, authorize: allow });
// @ts-expect-error A decision is { ok }, not a boolean.
listenWebSocket(csms, { server, security: { profile: 1 }, authorize: () => true });

export type Credentials = Expect<
  Equal<AuthorizeRequest["credentials"], WebSocketCredentials | undefined>
>;
export type Password = Expect<Equal<WebSocketCredentials["password"], Uint8Array>>;
export type Certificate = Expect<
  Equal<AuthorizeRequest["peerCertificate"], PeerCertificate | undefined>
>;
export type Summary = Expect<
  Equal<
    PeerCertificate,
    {
      readonly subjectCN?: string;
      readonly subjectO?: string;
      readonly subjectAltNames: readonly string[];
      readonly issuerCN?: string;
      readonly serialNumber?: string;
      readonly fingerprint256: string;
      readonly validFrom?: string;
      readonly validTo?: string;
      readonly verified: boolean;
    }
  >
>;
const summary: PeerCertificate = {
  subjectCN: "SN-0001",
  subjectAltNames: [],
  fingerprint256: "AA:BB",
  verified: true,
};
export const serial: string | undefined = summary.subjectCN;
// @ts-expect-error A summary is read-only.
summary.verified = false;
// @ts-expect-error Its subjectAltName entries are read-only too.
summary.subjectAltNames.push("DNS:csms.example");
// @ts-expect-error A summary never carries the bytes of the certificate.
export const raw: PeerCertificate["raw"] = new Uint8Array();
// @ts-expect-error Nor its public key.
export const pubkey: PeerCertificate["pubkey"] = new Uint8Array();
// @ts-expect-error Nor the error of its verification.
export const reason: PeerCertificate["authorizationError"] = "UNABLE_TO_VERIFY_LEAF_SIGNATURE";
// @ts-expect-error Whether it was verified is a boolean.
export const unverified: PeerCertificate = { ...summary, verified: "no" };
export type Decision = Expect<
  Equal<
    AuthorizeDecision,
    { readonly ok: true } | { readonly ok: false; readonly reason?: "unknown-identity" }
  >
>;
// @ts-expect-error The request never carries the header.
export const header: AuthorizeRequest["authorization"] = "Basic";
