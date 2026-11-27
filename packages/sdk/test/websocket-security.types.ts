// Compiled by `check`, not run. The `security` option of `connectWebSocket`
// (#26): the profiles it takes, and the password each one needs or refuses.
import WebSocket from "ws";

import { createStation } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import type { ClientAdapter, ClientCapabilities } from "../src/transports/websocket/core/client.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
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
