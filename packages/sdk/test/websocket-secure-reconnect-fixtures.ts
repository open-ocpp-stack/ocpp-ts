// A CSMS of this SDK listening over TLS on the loopback at profile 2 or 3,
// which can drop the connections it accepted from its side, and a station
// that reconnects to it with no delay (#223). The caller gives the security
// options of both sides, so that their secrets may be providers that change
// between connections. Node and the ws adapters only: Bun cannot serve
// profile 3.
import type { ServerOptions } from "node:https";

import WebSocket, { WebSocketServer } from "ws";

import { createCsms, createStation, onEvent } from "../src/index.js";
import type { Endpoint, EndpointEvent, Middleware, Offers } from "../src/index.js";
import { wsClient } from "../src/transports/websocket/adapters/ws-client.js";
import { wsServerAdapter } from "../src/transports/websocket/adapters/ws-server.js";
import type {
  AuthorizeDecision,
  AuthorizeRequest,
  CertificateAuthorizeDecision,
} from "../src/transports/websocket/authorize.js";
import { close } from "../src/transports/websocket/close.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { Socket } from "../src/transports/websocket/core/socket.js";
import { listenWebSocket } from "../src/transports/websocket/listen.js";
import type { AcceptedWebSocketConnection } from "../src/transports/websocket/listen.js";
import type { WebSocketSecurity } from "../src/transports/websocket/security.js";
import { EVERY_EVENT_TYPE } from "./secret-leaks.js";
import { later, tapServer } from "./websocket-loopback.js";
import { fromHex, httpsLoopback } from "./websocket-security-fixtures.js";
import { offer16, unwrap } from "./session-peer.js";
import { CLIENT_SERIAL } from "./tls-fixtures.js";
import type { TlsFixtures } from "./tls-fixtures.js";

const noPing = { pingIntervalMs: 0 };

/** The 1.6 CSMS of {@link secureCsms}. */
export type SecureCsms = ReturnType<typeof createCsms<readonly [typeof offer16]>>;

/** The connection an event of an endpoint names, if any. */
export const connectionOf = (event: EndpointEvent): string | undefined =>
  "connectionId" in event ? event.connectionId : undefined;

type Decision = AuthorizeDecision | CertificateAuthorizeDecision;

/** The types of the events of `told` on connection `connectionId`, in order. */
export const ofConnection = (told: readonly EndpointEvent[], connectionId: string | undefined) =>
  told.filter((event) => connectionOf(event) === connectionId).map(({ type }) => type);

/** The connection ids `told` opened, in order. */
export const opened = (told: readonly EndpointEvent[]) =>
  told.filter(({ type }) => type === "connection-opened").map(connectionOf);

/** Decides on each handshake the listener authorizes, at once or later. */
export type Decide = (request: AuthorizeRequest) => Decision | PromiseLike<Decision>;

/** A 1.6 AuthorizationKey, in hexadecimal. */
export const KEY = "0001020304050607FFFFFFFFFFFFFFFFFFFFFFFF";

/** A profile, what its listener decides for the station, and the security of the station. */
export interface SecuredProfile {
  readonly profile: 2 | 3;
  readonly decide: Decide;
  readonly security: WebSocketSecurity;
}

/**
 * Profiles 2 and 3 for station AL1000: at 2 the listener lets in {@link KEY},
 * at 3 the serial number of `fixtures.client`, which the station presents.
 */
export const securedProfiles = (fixtures: TlsFixtures): readonly SecuredProfile[] => [
  {
    profile: 2,
    decide: (request) =>
      request.credentials?.password.join() === fromHex(KEY).join() ? { ok: true } : { ok: false },
    security: { profile: 2, password: () => KEY, tls: { ca: fixtures.ca } },
  },
  {
    profile: 3,
    decide: () => ({ ok: true, serialNumber: CLIENT_SERIAL }),
    security: {
      profile: 3,
      tls: { ca: fixtures.ca, cert: fixtures.client.cert, key: () => fixtures.client.key },
    },
  },
];

/** The TLS options of an HTTPS server at `profile`: profile 3 asks for a client certificate. */
export const serverTls = (profile: 2 | 3, fixtures: TlsFixtures): ServerOptions =>
  profile === 2
    ? fixtures.server
    : { ...fixtures.server, ca: fixtures.ca, requestCert: true, rejectUnauthorized: false };

/** The events of `types` that `endpoint` tells, in order, from now on: by default, those outside its frames. */
function recordEvents(
  endpoint: Endpoint<"station" | "csms", Offers>,
  types: readonly EndpointEvent["type"][] = EVENT_TYPES,
): EndpointEvent[] {
  const told: EndpointEvent[] = [];
  for (const type of types) onEvent(endpoint, type, (event) => void told.push(event));
  return told;
}

// The events of an endpoint outside its sessions' frames, which the scenarios assert.
const EVENT_TYPES = [
  "handshake-rejected",
  "connection-opened",
  "session-opened",
  "session-ended",
  "connection-closed",
  "reconnect-scheduled",
] as const;

/**
 * A 1.6 CSMS listening over TLS on the loopback at `profile`, closed in the
 * next `closeAll`. `told` keeps its events outside the frames, `all` every
 * event, `asked` each request `authorize` was called with,
 * `frames` each text the accepted sockets received, and `drop` terminates
 * the sockets accepted so far from the server side.
 */
export async function secureCsms(options: {
  readonly profile: 2 | 3;
  readonly tls: ServerOptions;
  readonly decide: Decide;
  readonly middleware?: readonly Middleware[];
  readonly onConnection?: (connection: AcceptedWebSocketConnection<SecureCsms>) => void;
}) {
  const { https, url } = await httpsLoopback(options.tls);
  const csms: SecureCsms = createCsms({
    offers: [offer16],
    middleware: [...(options.middleware ?? [])],
  });
  const told = recordEvents(csms);
  const all = recordEvents(csms, EVERY_EVENT_TYPE);
  const asked: AuthorizeRequest[] = [];
  const frames: string[] = [];
  const sockets: Socket[] = [];
  const server = tapServer(wsServerAdapter(WebSocketServer, https), (socket) => {
    sockets.push(socket);
    const listen = socket.listen.bind(socket);
    socket.listen = (next) =>
      listen({
        ...next,
        text: (data) => {
          frames.push(data);
          next.text(data);
        },
      });
  });
  const listener = listenWebSocket(csms, {
    server,
    limits: noPing,
    security: { profile: options.profile },
    authorize: (request) => {
      asked.push(request);
      return options.decide(request) as
        | CertificateAuthorizeDecision
        | PromiseLike<CertificateAuthorizeDecision>;
    },
    ...(options.onConnection !== undefined && { onConnection: options.onConnection }),
  });
  later(() => close(listener));
  const drop = (): void => {
    for (const socket of sockets.splice(0)) socket.terminate?.();
  };
  return { csms, listener, url: `${url}/ocpp`, told, all, asked, frames, drop };
}

/**
 * A 1.6 station connecting to `url` with `security` as `identity`, and the
 * result of its connection, closed in the next `closeAll` once connected.
 * With `reconnect`, it reconnects after the delays of `backoff` (none by
 * default) once its connection is lost. `told` keeps its events outside the
 * frames, `all` every event.
 */
export async function secureStation(
  url: string,
  security: WebSocketSecurity,
  options: {
    readonly identity?: string;
    readonly reconnect?: boolean;
    readonly backoff?: (attempt: number) => number;
  } = {},
) {
  const { identity = "AL1000", reconnect = true, backoff = () => 0 } = options;
  const station = createStation({ offers: [offer16] });
  const told = recordEvents(station);
  const all = recordEvents(station, EVERY_EVENT_TYPE);
  const result = await connectWebSocket(station, {
    url,
    identity,
    client: wsClient(WebSocket),
    limits: noPing,
    security,
    ...(reconnect && { reconnect: { backoff } }),
  });
  if (result.ok) later(() => close(result.value));
  return { station, result, told, all };
}

/**
 * A 1.6 station connected to `url` with `security`, which reconnects with no
 * delay once its connection is lost, closed in the next `closeAll`. `told`
 * keeps its events outside the frames, `all` every event.
 */
export async function reconnectingStation(
  url: string,
  security: WebSocketSecurity,
  identity = "AL1000",
) {
  const { result, ...station } = await secureStation(url, security, { identity });
  return { ...station, connection: unwrap(result) };
}
