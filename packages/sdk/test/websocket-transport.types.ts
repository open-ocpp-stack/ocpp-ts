// Compiled by `check`, not run. The functions of the WebSocket transport
// (ADR 0016): what they take, and the connection a station gets.
import type { Server } from "node:http";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation, onCall } from "../src/index.js";
import type { HandshakeFailure, Result } from "../src/index.js";
import { globalClient } from "../src/transports/websocket/adapters/global-client.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import { retryBackOff } from "../src/transports/websocket/backoff.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type {
  ConnectFailure,
  ConnectorState,
  InvalidState,
  WebSocketConnection,
} from "../src/transports/websocket/connect.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type {
  AcceptedWebSocketConnection,
  ListenerState,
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
  Equal<typeof connecting, Promise<Result<Connection, ConnectFailure>>>
>;
export type Failures = Expect<
  Equal<ConnectFailure, HandshakeFailure | InvalidState | WebSocketConfigurationError>
>;
export type States = Expect<
  Equal<ConnectorState, "connecting" | "connected" | "reconnect-wait" | "closed">
>;
// Each session of the station, typed by its offers.
void connectWebSocket(station, {
  url: "wss://csms.example/ocpp",
  identity: "CP1",
  onSession(session) {
    type Given = typeof session;
    const same: Expect<Equal<Given, Connection["session"]>> = true;
    void same;
    if (session.version === "1.6") onCall(session, "Reset", () => ({ status: "Accepted" }));
    // @ts-expect-error A station does not receive a Heartbeat.
    if (session.version === "1.6") onCall(session, "Heartbeat", () => ({}));
  },
});
declare const connection: Connection;
export type Versions = Expect<Equal<Connection["session"]["version"], "2.1" | "1.6">>;
export type Id = Expect<Equal<Connection["connectionId"], string>>;
export const closing: Promise<void> = close(connection);
export const state: ConnectorState = connection.state;
// @ts-expect-error The state of a connector moves only by itself.
connection.state = "closed";
// @ts-expect-error The session is that of the current connection, never set.
connection.session = {} as Connection["session"];
// @ts-expect-error So is its connection id.
connection.connectionId = "c1";

declare const connected: Awaited<typeof connecting>;
if (!connected.ok) {
  // @ts-expect-error Only an invalid-state failure has a state.
  void connected.error.state;
  if (connected.error.kind === "invalid-state") {
    const held: ConnectorState = connected.error.state;
    void held;
  } else {
    // @ts-expect-error The other failures are those of a handshake.
    const other: InvalidState = connected.error;
    void other;
  }
}

void connectWebSocket(station, { url: "ws://h", identity: "CP1", client: globalClient() });
void connectWebSocket(station, { url: "ws://h", identity: "CP1", signal: AbortSignal.abort() });
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  signal: new AbortController().signal,
});
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  reconnect: { backoff: retryBackOff({ waitMinimum: 1000, randomRange: 0, repeatTimes: 3 }) },
});
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  reconnect: { backoff: (attempt) => attempt * 1000 },
});
// @ts-expect-error A reconnection needs its backoff.
void connectWebSocket(station, { url: "ws://h", identity: "CP1", reconnect: {} });
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  // @ts-expect-error A backoff gives a delay, not a promise of one.
  reconnect: { backoff: async () => 1000 },
});
// @ts-expect-error A signal is an AbortSignal, not its controller.
void connectWebSocket(station, { url: "ws://h", identity: "CP1", signal: new AbortController() });
// @ts-expect-error Nor a flag.
void connectWebSocket(station, { url: "ws://h", identity: "CP1", signal: true });
// @ts-expect-error A CSMS does not connect.
void connectWebSocket(csms, { url: "ws://h", identity: "CP1" });
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  limits: { writeTimeoutMs: 5000 },
});
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  // @ts-expect-error A write timeout is a number of milliseconds, not a string.
  limits: { writeTimeoutMs: "5s" },
});
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  limits: { maxBufferedBytes: 4 * 1024 * 1024 },
});
void connectWebSocket(station, {
  url: "ws://h",
  identity: "CP1",
  // @ts-expect-error a string bound: maxBufferedBytes is a number of bytes.
  limits: { maxBufferedBytes: "4 MiB" },
});
// @ts-expect-error A station connects as an identity.
void connectWebSocket(station, { url: "ws://h" });
// @ts-expect-error A client is an adapter, not the class of ws.
void connectWebSocket(station, { url: "ws://h", identity: "CP1", client: WebSocket });

const listener: WebSocketListener = listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  limits: {
    maxConnections: 10,
    maxPendingHandshakes: 4,
    handshakeTimeoutMs: 1000,
    writeTimeoutMs: 5000,
  },
  duplicates: "refuse",
});
void listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  // @ts-expect-error A write timeout is a number of milliseconds, not a string.
  limits: { writeTimeoutMs: "5s" },
});
void listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  limits: { maxBufferedBytes: 65_536 },
});
void listenWebSocket(csms, {
  server: wsServerAdapter(WebSocketServer, http),
  // @ts-expect-error a string bound: maxBufferedBytes is a number of bytes.
  limits: { maxBufferedBytes: "64 KiB" },
});
export const stopping: Promise<void> = close(listener);
export type Listens = Expect<Equal<WebSocketListener["state"], ListenerState>>;
export type ListenerStates = Expect<Equal<ListenerState, "listening" | "closing" | "closed">>;
// @ts-expect-error The state of a listener moves only by itself.
listener.state = "closed";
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

const backoff = retryBackOff({ waitMinimum: 1000, randomRange: 500, repeatTimes: 3 });
export type Backoff = Expect<Equal<typeof backoff, (attempt: number) => number>>;
void retryBackOff({ waitMinimum: 0, randomRange: 0, repeatTimes: 0, random: () => 0.5 });
// @ts-expect-error Each of the three keys is given: OCPP has no default.
void retryBackOff({ waitMinimum: 1000, randomRange: 500 });
// @ts-expect-error The random part is drawn by a function, not given.
void retryBackOff({ waitMinimum: 0, randomRange: 0, repeatTimes: 0, random: 0.5 });
// @ts-expect-error Milliseconds are numbers, not strings.
void retryBackOff({ waitMinimum: "1s", randomRange: 0, repeatTimes: 0 });

// @ts-expect-error A connection is one connectWebSocket gave, not a copy.
void close({ connectionId: connection.connectionId, session: connection.session });
// @ts-expect-error Neither is a session.
void close(connection.session);

// The drain of a close, in milliseconds: optional, on a connector or a listener.
export const draining: Promise<void> = close(connection, { drain: 5000 });
void close(listener, { drain: 0 });
void close(listener, {});
// @ts-expect-error Milliseconds are numbers, not strings.
void close(listener, { drain: "5s" });
// @ts-expect-error A close takes no other option.
void close(connection, { code: 1001 });
