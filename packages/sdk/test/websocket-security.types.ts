// Compiled by `check`, not run. The `security` option of `connectWebSocket`
// (#26): the profiles it takes, and the password each one needs or refuses;
// the `security` and `authorize` of `listenWebSocket`.
import { createServer } from "node:http";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import type {
  Authorize,
  AuthorizeDecision,
  AuthorizeRequest,
  WebSocketCredentials,
} from "../src/transports/websocket/authorize.js";
import type { ClientAdapter, ClientCapabilities } from "../src/transports/websocket/core/client.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { WebSocketListener } from "../src/transports/websocket/listen.js";
import type {
  Secret,
  WebSocketConfigurationError,
  WebSocketConfigurationReason,
  WebSocketSecurity,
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
// @ts-expect-error Profile 3 is not supported yet.
void connectWebSocket(station, { ...base, security: { profile: 3 } });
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
  >
>;
export type Capabilities = Expect<
  Equal<ClientAdapter["capabilities"], ClientCapabilities | undefined>
>;
export const declared: ClientCapabilities = { headers: true };
// @ts-expect-error A capability is a boolean.
export const misdeclared: ClientCapabilities = { headers: "yes" };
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
listenWebSocket(csms, {
  server,
  security: { profile: 3 },
  authorize: decide,
  duplicates: "refuse",
});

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
export type Certificate = Expect<Equal<AuthorizeRequest["peerCertificate"], undefined>>;
export type Decision = Expect<
  Equal<AuthorizeDecision, { readonly ok: true } | { readonly ok: false }>
>;
// @ts-expect-error The request never carries the header.
export const header: AuthorizeRequest["authorization"] = "Basic";
