// The server adapter of the `ws` package (ADR 0016), typed structurally: the
// SDK imports nothing from `ws` nor from `node:*`.
//
// It follows the "noServer" pattern of the ws 8 README ("Client
// authentication"): the adapter listens to the `upgrade` event of the HTTP
// server, answers a refusal by writing the status line to the network socket
// and destroying it, and hands an accepted request to
// `wss.handleUpgrade(request, socket, head, done)`. It builds the
// `WebSocketServer` itself, with options that lib/websocket-server.js documents:
// `noServer: true`; `perMessageDeflate`, false unless the listener accepts
// compression, then with no context takeover either way and no window of its
// own: ws answers 400 to an offer that asks for a smaller window than one it
// is given (lib/permessage-deflate.js `acceptAsServer`), so the station's
// request, at most 15 bits (RFC 7692), stands; `maxPayload`, the
// `maxFrameBytes` of the listener, which also bounds a message as it inflates
// (`inflateOnData`: 1009, and the chunk beyond is not kept); and
// `handleProtocols(protocols, request)`, whose falsy value completes the
// handshake without a Sec-WebSocket-Protocol header (`completeUpgrade`). A
// `WebSocketServer` built by the host could not guarantee either.
import type { ServerAdapter, UpgradeRequest } from "../core/server.js";
import type { AcceptedSocket, ConnectionInfo } from "../core/socket.js";
import { parseProtocols } from "../core/subprotocol.js";
import { peerCertificateOf } from "./peer-certificate.js";
import type { PeerCertificateSource } from "./peer-certificate.js";
import { fromWs } from "./ws-socket.js";
import type { WsSocket } from "./ws-socket.js";

/** The part of a Node `http.IncomingMessage` that the adapter reads. */
interface IncomingRequest {
  readonly url?: string | undefined;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  /**
   * `encrypted` is `true` on the TLS socket of an `https.Server`, whose
   * `getPeerCertificate()` and `authorized` tell the client certificate.
   */
  readonly socket: PeerCertificateSource & {
    readonly remoteAddress?: string | undefined;
    readonly encrypted?: unknown;
  };
}

/** The part of the network socket of an upgrade that the adapter uses. */
interface NetworkSocket {
  readonly readable: boolean;
  readonly writable: boolean;
  write(data: string): unknown;
  destroy(): unknown;
  on(event: "error" | "close", listener: () => void): unknown;
}

type Upgrade = (request: IncomingRequest, socket: NetworkSocket, head: unknown) => void;

/** The part of a Node `http.Server` (or `https.Server`) that the adapter uses. */
export interface WsHttpServer {
  on(event: "upgrade", listener: Upgrade): unknown;
  off(event: "upgrade", listener: Upgrade): unknown;
}

/** The `permessage-deflate` the adapter accepts: no context takeover. */
interface WsDeflateOptions {
  readonly serverNoContextTakeover: true;
  readonly clientNoContextTakeover: true;
}

interface WsServerInstance {
  handleUpgrade(
    request: IncomingRequest,
    socket: NetworkSocket,
    head: unknown,
    done: (ws: WsSocket) => void,
  ): void;
  close(): void;
}

/** The `WebSocketServer` class of `ws`. */
export interface WsServerClass {
  new (options: {
    readonly noServer: true;
    readonly perMessageDeflate: false | WsDeflateOptions;
    readonly maxPayload: number;
    readonly handleProtocols: (protocols: Set<string>, request: IncomingRequest) => string | false;
  }): WsServerInstance;
}

// The reason phrases of the statuses the core refuses with.
const reasons: Readonly<Record<number, string>> = {
  401: "Unauthorized",
  404: "Not Found",
  409: "Conflict",
  503: "Service Unavailable",
};

function header(request: IncomingRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return typeof value === "string" ? value : value?.join(", ");
}

/**
 * The server adapter of `ws`: give it the `WebSocketServer` class of `ws` and
 * the HTTP server whose upgrades it takes. It builds the `WebSocketServer`
 * itself, so that no option of the host negotiates a subprotocol or
 * `permessage-deflate` behind the core.
 */
export function wsServerAdapter(WebSocketServer: WsServerClass, http: WsHttpServer): ServerAdapter {
  // The subprotocol the core chose for a request: `handleProtocols` reads it.
  const chosen = new WeakMap<IncomingRequest, string>();
  return {
    listen(upgrade, limits) {
      // Built for the listener, which knows its limits: `maxPayload` makes ws
      // refuse a frame from its header with 1009, before buffering it
      // (lib/receiver.js `haveLength`).
      const wss = new WebSocketServer({
        noServer: true,
        perMessageDeflate: limits.compression === true && {
          serverNoContextTakeover: true,
          clientNoContextTakeover: true,
        },
        maxPayload: limits.maxFrameBytes,
        handleProtocols: (_offered, request) => chosen.get(request) ?? false,
      });
      const onUpgrade: Upgrade = (request, socket, head) => {
        // Errors of the network socket before the upgrade: the end follows.
        socket.on("error", () => {});
        const secure = request.socket.encrypted === true;
        const peerCertificate = secure ? peerCertificateOf(request.socket) : undefined;
        const connection: ConnectionInfo = Object.freeze({
          path: request.url ?? "/",
          header: (name: string) => header(request, name),
          ...(request.socket.remoteAddress !== undefined && {
            remoteAddress: request.socket.remoteAddress,
          }),
          secure,
          ...(peerCertificate !== undefined && { peerCertificate }),
        });
        let answered = false;
        const once = (): boolean => !answered && (answered = true);
        const given: UpgradeRequest = {
          connection,
          protocols: parseProtocols(header(request, "sec-websocket-protocol")),
          accept(protocol, done) {
            if (!once()) return;
            // A peer gone while the core decided (an `authorize` that took its
            // time): ws would destroy the socket without calling back
            // (lib/websocket-server.js `completeUpgrade`: "Destroy the socket
            // if the client has already sent a FIN packet."), and the
            // handshake would hold its slot until its timeout.
            if (!socket.readable || !socket.writable) {
              socket.destroy();
              return done(undefined);
            }
            if (protocol !== undefined) chosen.set(request, protocol);
            // ws may refuse the request after the core's checks (method,
            // headers, key, version, a closed server) and then never calls
            // back: it ends the network socket, whose close fails it at once.
            let settled = false;
            socket.on("close", () => {
              if (settled) return;
              settled = true;
              done(undefined);
            });
            wss.handleUpgrade(request, socket, head, (ws) => {
              if (settled) return;
              settled = true;
              const accepted: AcceptedSocket = Object.assign(fromWs(ws), { connection });
              done(accepted);
            });
          },
          refuse(status) {
            if (!once()) return;
            const reason = reasons[status] ?? "Error";
            // HTTP's rule, not OCPP's: a 401 MUST carry WWW-Authenticate
            // (RFC 7235 §3.1), and Basic requires its realm (RFC 7617 §2).
            // No charset parameter: a 1.6 AuthorizationKey need not be UTF-8.
            const challenge = status === 401 ? 'WWW-Authenticate: Basic realm="OCPP"\r\n' : "";
            socket.write(`HTTP/1.1 ${status} ${reason}\r\n${challenge}Connection: close\r\n\r\n`);
            socket.destroy();
          },
          abort() {
            if (!once()) return;
            socket.destroy();
          },
        };
        upgrade(given);
      };
      http.on("upgrade", onUpgrade);
      return () => {
        http.off("upgrade", onUpgrade);
        wss.close();
      };
    },
  };
}
