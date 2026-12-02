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
import { httpsLoopback } from "./websocket-security-fixtures.js";
import { offer16, unwrap } from "./session-peer.js";
import type { TlsFixtures } from "./tls-fixtures.js";

const noPing = { pingIntervalMs: 0 };

/** The 1.6 CSMS of {@link secureCsms}. */
export type SecureCsms = ReturnType<typeof createCsms<readonly [typeof offer16]>>;

/** The connection an event of an endpoint names, if any. */
export const connectionOf = (event: EndpointEvent): string | undefined =>
  "connectionId" in event ? event.connectionId : undefined;

/** Decides on each handshake the listener authorizes. */
export type Decide = (
  request: AuthorizeRequest,
) => AuthorizeDecision | CertificateAuthorizeDecision;

/** The TLS options of an HTTPS server at `profile`: profile 3 asks for a client certificate. */
export const serverTls = (profile: 2 | 3, fixtures: TlsFixtures): ServerOptions =>
  profile === 2
    ? fixtures.server
    : { ...fixtures.server, ca: fixtures.ca, requestCert: true, rejectUnauthorized: false };

/** The events of `types` that `endpoint` tells, in order, from now on: by default, those outside its frames. */
export function recordEvents(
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
      return options.decide(request) as CertificateAuthorizeDecision;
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
 * A 1.6 station connected to `url` with `security`, which reconnects with no
 * delay once its connection is lost, closed in the next `closeAll`. `told`
 * keeps its events outside the frames, `all` every event.
 */
export async function reconnectingStation(
  url: string,
  security: WebSocketSecurity,
  identity = "AL1000",
) {
  const station = createStation({ offers: [offer16] });
  const told = recordEvents(station);
  const all = recordEvents(station, EVERY_EVENT_TYPE);
  const connection = unwrap(
    await connectWebSocket(station, {
      url,
      identity,
      client: wsClient(WebSocket),
      limits: noPing,
      security,
      reconnect: { backoff: () => 0 },
    }),
  );
  later(() => close(connection));
  return { station, connection, told, all };
}
