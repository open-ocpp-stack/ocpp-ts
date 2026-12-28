// The WebSocket transport (ADR 0016, docs/websocket.md): a station connects,
// a CSMS listens, each through the adapter of its runtime. The adapters type
// the host's objects structurally: this entry point imports no runtime.
export { bunServerAdapter } from "./adapters/bun-server.js";
export type {
  BunRequest,
  BunServer,
  BunServerAdapter,
  BunServerWebSocket,
  BunWebSocketHandler,
} from "./adapters/bun-server.js";
export { globalClient } from "./adapters/global-client.js";
export { wsClient } from "./adapters/ws-client.js";
export type { WsClientClass } from "./adapters/ws-client.js";
export { wsServerAdapter } from "./adapters/ws-server.js";
export type { WsHttpServer, WsServerClass } from "./adapters/ws-server.js";
export { setPingInterval } from "./ping-interval.js";
export { retryBackOff } from "./backoff.js";
export type { RetryBackOffOptions } from "./backoff.js";
export { close } from "./close.js";
export type { CloseOptions } from "./close.js";
export { encodeStationIdentity } from "./core/identity.js";
export type { IdentityFailure } from "./core/identity.js";
export { connectWebSocket } from "./connect.js";
export type {
  ConnectFailure,
  ConnectorState,
  ConnectWebSocketOptions,
  InvalidState,
  WebSocketClientLimits,
  WebSocketConnection,
} from "./connect.js";
export type {
  Authorize,
  AuthorizeDecision,
  AuthorizeRequest,
  CertificateAuthorize,
  CertificateAuthorizeDecision,
  WebSocketCredentials,
  WebSocketListenerSecurity,
} from "./authorize.js";
export type {
  ClientAdapter,
  ClientCapabilities,
  ClientOpenOptions,
  ClientOutcome,
  ClientTlsOptions,
} from "./core/client.js";
export type { ServerAdapter, UpgradeRequest } from "./core/server.js";
export type {
  AcceptedSocket,
  ClientSocket,
  ConnectionInfo,
  PeerCertificate,
  Socket,
  SocketListener,
} from "./core/socket.js";
export type {
  Secret,
  WebSocketClientTls,
  WebSocketConfigurationError,
  WebSocketConfigurationReason,
  WebSocketSecurity,
  WebSocketTls,
} from "./security.js";
export { listenWebSocket } from "./listen.js";
export type {
  AcceptedWebSocketConnection,
  ListenerState,
  ListenWebSocketOptions,
  WebSocketListener,
  WebSocketListenerLimits,
} from "./listen.js";
export type { HandshakeFailure, NetworkFailureReason } from "../../rpc/handshake.js";
