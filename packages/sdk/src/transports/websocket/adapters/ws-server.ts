// The server adapter of the `ws` package (ADR 0016), typed structurally: the
// SDK imports nothing from `ws` nor from `node:*`.
//
// It follows the "noServer" pattern of the ws 8 README ("Client
// authentication"): the adapter listens to the `upgrade` event of the HTTP
// server, answers a refusal by writing the status line to the network socket
// and destroying it, and hands an accepted request to
// `wss.handleUpgrade(request, socket, head, done)`. It builds the
// `WebSocketServer` itself, with options that lib/websocket-server.js documents:
// `noServer: true`; `perMessageDeflate: false`, so that it is never negotiated;
// `maxPayload`, the `maxFrameBytes` of the listener; and
// `handleProtocols(protocols, request)`, whose falsy value completes the
// handshake without a Sec-WebSocket-Protocol header (`completeUpgrade`). A
// `WebSocketServer` built by the host could not guarantee either.
import type { ServerAdapter, UpgradeRequest } from "../core/server.js";
import type { AcceptedSocket, ConnectionInfo } from "../core/socket.js";
import { fromWs } from "./ws-socket.js";
import type { WsSocket } from "./ws-socket.js";

/** The part of a Node `http.IncomingMessage` that the adapter reads. */
interface IncomingRequest {
  readonly url?: string | undefined;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly socket: { readonly remoteAddress?: string | undefined };
}

/** The part of the network socket of an upgrade that the adapter uses. */
interface NetworkSocket {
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
    readonly perMessageDeflate: false;
    readonly maxPayload: number;
    readonly handleProtocols: (protocols: Set<string>, request: IncomingRequest) => string | false;
  }): WsServerInstance;
}

// The reason phrases of the statuses the core refuses with.
const reasons: Readonly<Record<number, string>> = {
  404: "Not Found",
  409: "Conflict",
  503: "Service Unavailable",
};

function header(request: IncomingRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return typeof value === "string" ? value : value?.join(", ");
}

/** The tokens of a Sec-WebSocket-Protocol header, in order. */
function protocolsOf(request: IncomingRequest): readonly string[] {
  const value = header(request, "sec-websocket-protocol");
  if (value === undefined) return [];
  return value
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token !== "");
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
        perMessageDeflate: false,
        maxPayload: limits.maxFrameBytes,
        handleProtocols: (_offered, request) => chosen.get(request) ?? false,
      });
      const onUpgrade: Upgrade = (request, socket, head) => {
        // Errors of the network socket before the upgrade: the end follows.
        socket.on("error", () => {});
        const connection: ConnectionInfo = Object.freeze({
          path: request.url ?? "/",
          header: (name: string) => header(request, name),
          ...(request.socket.remoteAddress !== undefined && {
            remoteAddress: request.socket.remoteAddress,
          }),
          peerCertificate: undefined,
        });
        let answered = false;
        const once = (): boolean => !answered && (answered = true);
        const given: UpgradeRequest = {
          connection,
          protocols: protocolsOf(request),
          accept(protocol, done) {
            if (!once()) return;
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
            socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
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
