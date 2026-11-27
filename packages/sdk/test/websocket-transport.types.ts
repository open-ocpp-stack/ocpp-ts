// Compiled by `check`, not run. The functions of the WebSocket transport
// (ADR 0016): what they take, and the connection a station gets.
import type { Server } from "node:http";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation } from "../src/index.js";
import type { HandshakeFailure, Result } from "../src/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { WebSocketConnection } from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type {
  AcceptedWebSocketConnection,
  WebSocketListener,
} from "../src/transports/websocket/listen.js";
import type { WebSocketConfigurationError } from "../src/transports/websocket/security.js";
import { offer16, offer21 } from "./session-peer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

declare const http: Server;
const station = createStation({ offers: [offer21, offer16] });
const csms = createCsms({ offers: [offer16] });
const csms21 = createCsms({ offers: [offer21] });

const connecting = connectWebSocket(station, {
  url: "wss://csms.example/ocpp",
  identity: "CP1",
  client: wsClient(WebSocket),
  limits: { maxFrameBytes: 65_536, handshakeTimeoutMs: 5000, pingIntervalMs: 0 },
});
type Connection = WebSocketConnection<typeof station>;
export type Connects = Expect<
  Equal<
    typeof connecting,
    Promise<Result<Connection, HandshakeFailure | WebSocketConfigurationError>>
  >
>;
declare const connection: Connection;
export type Versions = Expect<Equal<Connection["session"]["version"], "2.1" | "1.6">>;
export type Id = Expect<Equal<Connection["connectionId"], string>>;
export const closing: Promise<void> = close(connection);

void connectWebSocket(station, { url: "ws://h", identity: "CP1", client: globalClient() });
// @ts-expect-error A CSMS does not connect.
void connectWebSocket(csms, { url: "ws://h", identity: "CP1" });
// @ts-expect-error A station connects as an identity.
void connectWebSocket(station, { url: "ws://h" });
// @ts-expect-error A client is an adapter, not the class of ws.
void connectWebSocket(station, { url: "ws://h", identity: "CP1", client: WebSocket });

const listener: WebSocketListener = listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  limits: { maxConnections: 10, maxPendingHandshakes: 4, handshakeTimeoutMs: 1000 },
  duplicates: "refuse",
});
export const stopping: Promise<void> = close(listener);
// @ts-expect-error A station does not listen.
listenWebSocket(station, { server: wsServerAdapter(WebSocketServer, http) });
listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  onConnection(accepted) {
    type Given = typeof accepted;
    type Typed = Expect<Equal<Given["session"]["version"], "1.6">>;
    type Fields = Expect<Equal<keyof Given, "connectionId" | "identity" | "session">>;
    const checks: [Typed, Fields] = [true, true];
    void checks;
    // @ts-expect-error The connection is read-only.
    accepted.identity = "CP2";
  },
});
// What it returns is ignored: an async function is one too.
listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  onConnection: async () => {},
});
// @ts-expect-error A CSMS of 1.6 gives no session of 2.1.
listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  onConnection: (accepted: AcceptedWebSocketConnection<typeof csms21>) => void accepted,
});
listenWebSocket(csms, { server: wsServerAdapter(WebSocketServer, http), compression: false });
// @ts-expect-error Compression is accepted or not.
listenWebSocket(csms, { server: wsServerAdapter(WebSocketServer, http), compression: "off" });
// @ts-expect-error onConnection is a function.
listenWebSocket(csms, { server: wsServerAdapter(WebSocketServer, http), onConnection: true });
// @ts-expect-error Duplicates are replaced or refused.
listenWebSocket(csms, { server: wsServerAdapter(WebSocketServer, http), duplicates: "keep" });
// @ts-expect-error The adapter takes the HTTP server whose upgrades it answers.
wsServerAdapter(WebSocketServer);
// @ts-expect-error wsClient takes the WebSocket class of ws, not its server.
wsClient(WebSocketServer);

// @ts-expect-error A connection is one connectWebSocket gave, not a copy.
void close({ connectionId: connection.connectionId, session: connection.session });
// @ts-expect-error Neither is a session.
void close(connection.session);
