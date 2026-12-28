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
  encodeStationIdentity,
  globalClient,
  listenWebSocket,
  retryBackOff,
  wsClient,
  wsServerAdapter,
} from "../src/transports/websocket/index.js";
import type {
  Authorize,
  AuthorizeDecision,
  AuthorizeRequest,
  BunRequest,
  BunServer,
  BunServerAdapter,
  BunServerWebSocket,
  BunWebSocketHandler,
  CertificateAuthorize,
  CertificateAuthorizeDecision,
  ClientAdapter,
  ClientCapabilities,
  ClientOpenOptions,
  ClientTlsOptions,
  CloseOptions,
  ConnectFailure,
  ConnectionInfo,
  ConnectorState,
  ConnectWebSocketOptions,
  HandshakeFailure,
  IdentityFailure,
  InvalidState,
  ListenerState,
  ListenWebSocketOptions,
  PeerCertificate,
  RetryBackOffOptions,
  Secret,
  ServerAdapter,
  WebSocketClientLimits,
  WebSocketClientTls,
  WebSocketConfigurationError,
  WebSocketConfigurationReason,
  WebSocketConnection,
  WebSocketCredentials,
  WebSocketListener,
  WebSocketListenerLimits,
  WebSocketListenerSecurity,
  WebSocketSecurity,
  WebSocketTls,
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

// The check of an identity, whose failure is one of the handshake.
export const segment: Result<string, IdentityFailure> = encodeStationIdentity("CP1", ["1.6"]);
export const asHandshake = (error: IdentityFailure): HandshakeFailure => error;
// @ts-expect-error An unknown version has no rules.
encodeStationIdentity("CP1", ["2.0"]);
// @ts-expect-error The versions are a list: the server may select any one offered.
encodeStationIdentity("CP1", "1.6");
// @ts-expect-error An identity is checked for a version.
encodeStationIdentity("CP1");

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
export const connecting: Promise<Result<WebSocketConnection<typeof station>, ConnectFailure>> =
  connectWebSocket(station, connectOptions);
export type Refused = Expect<
  Equal<
    WebSocketConfigurationError,
    { readonly kind: "configuration"; readonly reason: WebSocketConfigurationReason }
  >
>;

const fromWs: ServerAdapter = wsServerAdapter(WebSocketServer satisfies WsServerClass, http);
// A ws-like class of the host whose sockets lack `extensions` still fits: its
// connections report their compression as unknown.
type Without<C extends abstract new (...args: never) => unknown, K extends PropertyKey> = new (
  ...args: ConstructorParameters<C>
) => Omit<InstanceType<C>, K>;
declare const WsLikeClient: Without<WsClientClass, "extensions">;
export const toWsLike: ClientAdapter = wsClient(WsLikeClient);
const bun: BunServerAdapter = bunServerAdapter();
export const fromBun: ServerAdapter = bun;
const listenOptions: ListenWebSocketOptions = {
  server: fromWs,
  limits: { maxConnections: 1 } satisfies WebSocketListenerLimits,
  duplicates: "replace",
};
export const listener: WebSocketListener = listenWebSocket(csms, listenOptions);
export const keptLimits: WebSocketListenerLimits = { maxKeptFrames: 64, maxKeptBytes: 1_048_576 };
export const keptFramesAsText: WebSocketListenerLimits = {
  // @ts-expect-error The frames a replacement keeps are a number.
  maxKeptFrames: "64",
};
export const keptBytesAsText: WebSocketListenerLimits = {
  // @ts-expect-error The bytes a replacement keeps are a number.
  maxKeptBytes: "1048576",
};
export const identityLimits: readonly WebSocketListenerLimits[] = [
  { maxIdentityLength: 32 },
  { maxIdentityLength: Number.POSITIVE_INFINITY },
  {},
];
export const identityLengthAsText: WebSocketListenerLimits = {
  // @ts-expect-error The maximum length of a 1.6 identity is a number.
  maxIdentityLength: "32",
};
export const identityLengthAsBoolean: WebSocketListenerLimits = {
  // @ts-expect-error The maximum length of a 1.6 identity is a number, not a switch.
  maxIdentityLength: true,
};
const closeOptions: CloseOptions = { drain: 5000 };
export const stopping: Promise<void> = close(listener, closeOptions);

// The lifecycle: the states, the failures and the reconnection backoff.
export type Failures = Expect<
  Equal<ConnectFailure, HandshakeFailure | InvalidState | WebSocketConfigurationError>
>;
export type Connector = Expect<
  Equal<ConnectorState, "connecting" | "connected" | "reconnect-wait" | "closed">
>;
export type Listening = Expect<Equal<ListenerState, WebSocketListener["state"]>>;
export type Invalid = Expect<Equal<InvalidState["state"], ConnectorState>>;
const backoffOptions: RetryBackOffOptions = { waitMinimum: 1000, randomRange: 500, repeatTimes: 3 };
export const backoff: (attempt: number) => number = retryBackOff(backoffOptions);
export const reconnecting: ConnectWebSocketOptions = {
  ...connectOptions,
  reconnect: { backoff: retryBackOff(backoffOptions) },
};

// What `Bun.serve` gets.
export type Fetch = Expect<
  Equal<
    BunServerAdapter["fetch"],
    (request: BunRequest, server: BunServer) => Promise<Response | undefined>
  >
>;
export type Handler = Expect<Equal<BunServerAdapter["websocket"], BunWebSocketHandler>>;
export type Opened = Expect<Equal<Parameters<BunWebSocketHandler["open"]>[0], BunServerWebSocket>>;
export type BackpressureLimit = Expect<Equal<BunWebSocketHandler["backpressureLimit"], number>>;
export type CloseOnBackpressureLimit = Expect<
  Equal<BunWebSocketHandler["closeOnBackpressureLimit"], false>
>;
export const bunKeeps: Pick<BunWebSocketHandler, "closeOnBackpressureLimit"> = {
  closeOnBackpressureLimit: false,
};
export const bunCloses: Pick<BunWebSocketHandler, "closeOnBackpressureLimit"> = {
  // @ts-expect-error The core ends a connection beyond its bound, never Bun.
  closeOnBackpressureLimit: true,
};
export const limitText: Pick<BunWebSocketHandler, "backpressureLimit"> = {
  // @ts-expect-error A backpressure limit is a number of bytes.
  backpressureLimit: "16MB",
};

// @ts-expect-error A connection option needs an identity.
export const noIdentity: ConnectWebSocketOptions = { url: "ws://h" };
// @ts-expect-error A listener needs a server adapter.
export const noServer: ListenWebSocketOptions = {};
export const caseSensitive: ListenWebSocketOptions = { server: fromWs, identityCase: "sensitive" };
export const caseInsensitive: ListenWebSocketOptions = {
  server: fromWs,
  identityCase: "insensitive",
};
// @ts-expect-error The case of an identity is kept or folded, never raised.
export const upperCase: ListenWebSocketOptions = { server: fromWs, identityCase: "upper" };
// @ts-expect-error The case of an identity is named, not a flag.
export const caseFlag: ListenWebSocketOptions = { server: fromWs, identityCase: true };
// @ts-expect-error A drain is a number of milliseconds.
export const drainFlag: CloseOptions = { drain: true };
// @ts-expect-error A listener has no reconnect-wait.
export const waiting: ListenerState = "reconnect-wait";
// @ts-expect-error A connector is never "open": its connection is.
export const opened: ConnectorState = "open";
// @ts-expect-error A backoff needs its repeat times.
export const noRepeat: RetryBackOffOptions = { waitMinimum: 1000, randomRange: 500 };

// The modules behind the adapters stay internal.
// @ts-expect-error The session of a connection opens inside the transport.
export const opening = entry.openConnection;
// @ts-expect-error The registry of closers is internal.
export const closing = entry.closable;
// @ts-expect-error The socket bridge is internal.
export const bridging = entry.bridgeSocket;
// @ts-expect-error The default frame limit is documented, not exported.
export const limit = entry.DEFAULT_MAX_FRAME_BYTES;
// @ts-expect-error The connector behind connectWebSocket is internal.
export const connector = entry.connectStation;
// @ts-expect-error So is its attempt.
export const attempt = entry.attemptConnection;
// @ts-expect-error The state machines are internal: a state is read, never moved.
export const machine = entry.stateMachine;
// @ts-expect-error So are the transitions of a listener.
export const moves = entry.listenerTransitions;
// @ts-expect-error The adapter of a ws socket is internal.
export const socket = entry.fromWs;

// A station at a security profile, its secrets given as values or providers.
const password: Secret = () => Promise.resolve("0123456789abcdef0123456789abcdef");
const serverTls: WebSocketTls = { ca: "-----BEGIN CERTIFICATE-----", servername: "csms.example" };
const clientTls: WebSocketClientTls = { ...serverTls, cert: () => "cert", key: "key" };
export const profile2: ConnectWebSocketOptions = {
  url: "wss://csms.example/ocpp",
  identity: "CP1",
  client,
  security: { profile: 2, password, tls: serverTls } satisfies WebSocketSecurity,
};
export const profile3: WebSocketSecurity = { profile: 3, tls: clientTls };
// @ts-expect-error Profile 2 needs a password.
export const noPassword: WebSocketSecurity = { profile: 2 };
// @ts-expect-error Profile 3 authenticates with its certificate, never a password.
export const certAndPassword: WebSocketSecurity = { profile: 3, password, tls: clientTls };
// @ts-expect-error Profile 3 needs the client certificate and its key.
export const noCertificate: WebSocketSecurity = { profile: 3, tls: serverTls };
// @ts-expect-error A configuration error names a reason of the union.
export const unknownReason: WebSocketConfigurationReason = "expired-password";

// What a custom client adapter declares and is given.
export const capabilities: ClientCapabilities = { headers: true, tls: true };
export type OpenOptions = Expect<
  Equal<
    Parameters<ClientAdapter["open"]>[4],
    | { readonly headers?: Readonly<Record<string, string>>; readonly tls?: ClientTlsOptions }
    | undefined
  >
>;
export type SameOpenOptions = Expect<Equal<ClientOpenOptions["tls"], ClientTlsOptions | undefined>>;

// A listener at a profile, whose `authorize` reads the request.
const authorize: Authorize = async (request: AuthorizeRequest): Promise<AuthorizeDecision> => {
  const credentials: WebSocketCredentials | undefined = request.credentials;
  const certificate: PeerCertificate | undefined = request.peerCertificate;
  const secure: boolean = request.secure;
  return { ok: secure && (credentials !== undefined || certificate?.verified === true) };
};
const security: WebSocketListenerSecurity = { security: { profile: 2 }, authorize };
export const secured: ListenWebSocketOptions = { server: fromWs, ...security };
export const profile0: ListenWebSocketOptions = { server: fromWs, security: { profile: 0 } };
// At profile 3, `authorize` accepts with the serial number of the station.
const bySerial: CertificateAuthorize = async (request): Promise<CertificateAuthorizeDecision> =>
  Promise.resolve(
    request.peerCertificate === undefined ? { ok: false } : { ok: true, serialNumber: "SN-0001" },
  );
export const listenerProfile3: ListenWebSocketOptions = {
  server: fromWs,
  security: { profile: 3 },
  authorize: bySerial,
};
// @ts-expect-error At profile 3, an `authorize` that accepts without a serial number does not fit.
export const listenerWithoutSerial: ListenWebSocketOptions = {
  server: fromWs,
  security: { profile: 3 },
  authorize,
};
// @ts-expect-error From profile 1, a listener needs `authorize`.
export const unauthorized: ListenWebSocketOptions = { server: fromWs, security: { profile: 1 } };
export const profile4: ListenWebSocketOptions = {
  server: fromWs,
  // @ts-expect-error Profile 4 does not exist.
  security: { profile: 4 },
  authorize,
};
// @ts-expect-error A decision is `ok: true` or `ok: false`, nothing else.
export const maybe: AuthorizeDecision = { ok: "yes" };

// What a custom server adapter tells the core of a connection.
export const info: ConnectionInfo = {
  path: "/ocpp/CP1",
  header: () => undefined,
  secure: true,
  peerCertificate: undefined,
};

// The internals of the security profiles stay internal.
// @ts-expect-error The plan of a configuration is internal.
export const planning = entry.planSecurity;
// @ts-expect-error The options a handshake opens with are internal.
export const openingOptions = entry.openOptions;
// @ts-expect-error The checks of a listener are internal.
export const checking = entry.checkSecurity;
// @ts-expect-error The check of the transport is internal.
export const transport = entry.checkTransport;
// @ts-expect-error The refusal of a request is internal.
export const refusing = entry.authRefused;
// @ts-expect-error The summary of a certificate is built inside the adapters.
export const summary = entry.peerCertificateOf;
// @ts-expect-error The Basic codec is internal.
export const decoding = entry.decodeBasicAuthorization;
