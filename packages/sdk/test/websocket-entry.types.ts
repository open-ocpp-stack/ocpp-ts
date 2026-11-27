// Compiled by `check`, not run. What the `/transports/websocket` entry point
// gives, and what it keeps internal.
import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation } from "../src/index.js";
import type { Result } from "../src/model/index.js";
import type { HandshakeFailure as RpcHandshakeFailure } from "../src/rpc/index.js";
import {
  bunServerAdapter,
  close,
  connectWebSocket,
  globalClient,
  listenWebSocket,
  wsClient,
  wsServerAdapter,
} from "../src/transports/websocket/index.js";
import type {
  BunRequest,
  BunServer,
  BunServerAdapter,
  BunServerWebSocket,
  BunWebSocketHandler,
  ClientAdapter,
  ConnectWebSocketOptions,
  HandshakeFailure,
  ListenWebSocketOptions,
  ServerAdapter,
  WebSocketClientLimits,
  WebSocketConnection,
  WebSocketListener,
  WebSocketListenerLimits,
  WsClientClass,
  WsHttpServer,
  WsServerClass,
} from "../src/transports/websocket/index.js";
import * as entry from "../src/transports/websocket/index.js";
import { offer16 } from "./session-peer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type SameFailure = Expect<Equal<HandshakeFailure, RpcHandshakeFailure>>;

declare const http: WsHttpServer;
const station = createStation({ offers: [offer16] });
const csms = createCsms({ offers: [offer16] });

const client: ClientAdapter = wsClient(WebSocket satisfies WsClientClass);
export const fromGlobal: ClientAdapter = globalClient();
const connectOptions: ConnectWebSocketOptions = {
  url: "ws://h/ocpp",
  identity: "CP1",
  client,
  limits: { maxFrameBytes: 1024, handshakeTimeoutMs: 1000 } satisfies WebSocketClientLimits,
};
export const connecting: Promise<Result<WebSocketConnection<typeof station>, HandshakeFailure>> =
  connectWebSocket(station, connectOptions);

const fromWs: ServerAdapter = wsServerAdapter(WebSocketServer satisfies WsServerClass, http);
const bun: BunServerAdapter = bunServerAdapter();
export const fromBun: ServerAdapter = bun;
const listenOptions: ListenWebSocketOptions = {
  server: fromWs,
  limits: { maxConnections: 1 } satisfies WebSocketListenerLimits,
  duplicates: "replace",
};
export const listener: WebSocketListener = listenWebSocket(csms, listenOptions);
export const stopping: Promise<void> = close(listener);

// What `Bun.serve` gets.
export type Fetch = Expect<
  Equal<
    BunServerAdapter["fetch"],
    (request: BunRequest, server: BunServer) => Promise<Response | undefined>
  >
>;
export type Handler = Expect<Equal<BunServerAdapter["websocket"], BunWebSocketHandler>>;
export type Opened = Expect<Equal<Parameters<BunWebSocketHandler["open"]>[0], BunServerWebSocket>>;

// @ts-expect-error A connection option needs an identity.
export const noIdentity: ConnectWebSocketOptions = { url: "ws://h" };
// @ts-expect-error A listener needs a server adapter.
export const noServer: ListenWebSocketOptions = {};

// The modules behind the adapters stay internal.
// @ts-expect-error The session of a connection opens inside the transport.
export const opening = entry.openConnection;
// @ts-expect-error The registry of closers is internal.
export const closing = entry.closable;
// @ts-expect-error The socket bridge is internal.
export const bridging = entry.bridgeSocket;
// @ts-expect-error The default frame limit is documented, not exported.
export const limit = entry.DEFAULT_MAX_FRAME_BYTES;
// @ts-expect-error The adapter of a ws socket is internal.
export const socket = entry.fromWs;
