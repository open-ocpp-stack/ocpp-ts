// The client adapter of the `ws` package (ADR 0016), typed structurally: the
// SDK imports nothing from `ws`. Relies on the `WebSocket` of ws 8
// (lib/websocket.js `initAsClient`): the options `perMessageDeflate`, which
// `false` keeps out of the request, and `maxPayload`, beyond which a frame is
// refused from its header with 1009 before being buffered (lib/receiver.js
// `haveLength`); the events `upgrade` (response), emitted before ws checks the
// subprotocol the server selected and fails the handshake when it was not
// offered, `unexpected-response` (request, response), after which ws aborts
// nothing by itself, and `open`; and the option `headers`, added to the
// upgrade request.
import type { ClientAdapter, ClientOutcome } from "../core/client.js";
import { fromWs } from "./ws-socket.js";
import type { WsSocket } from "./ws-socket.js";

/** The part of a `ws` WebSocket that the client adapter uses besides the socket. */
type WsClientSocket = WsSocket & {
  on(event: "open", listener: () => void): unknown;
  on(
    event: "upgrade",
    listener: (response: {
      readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
    }) => void,
  ): unknown;
  on(
    event: "unexpected-response",
    listener: (request: unknown, response: { readonly statusCode?: number | undefined }) => void,
  ): unknown;
};

/** The `WebSocket` class of `ws`. */
export interface WsClientClass {
  new (
    address: string,
    protocols: string[],
    options: {
      readonly perMessageDeflate: false;
      readonly maxPayload: number;
      readonly headers?: Record<string, string>;
    },
  ): WsClientSocket;
}

/**
 * The client adapter of `ws`: give it the `WebSocket` class of `ws`. It never
 * offers `permessage-deflate`, and ws refuses a frame beyond `maxFrameBytes`
 * from its header. A refused upgrade gives its HTTP status alone. It sends
 * the headers of the security profiles.
 */
export function wsClient(WebSocket: WsClientClass): ClientAdapter {
  return {
    capabilities: { headers: true },
    open(url, protocols, limits, done, options) {
      let finished = false;
      const once = (outcome: ClientOutcome): void => {
        if (finished) return;
        finished = true;
        done(outcome);
      };
      let ws: WsClientSocket;
      try {
        ws = new WebSocket(url, [...protocols], {
          perMessageDeflate: false,
          maxPayload: limits.maxFrameBytes,
          ...(options?.headers === undefined ? {} : { headers: { ...options.headers } }),
        });
      } catch {
        // What ws says of the URL is not kept.
        queueMicrotask(() => once({ kind: "network" }));
        return () => void (finished = true);
      }
      // Listens at once, `error` included: ws throws an error that no one listens to.
      const socket = fromWs(ws);
      let upgraded = false;
      let selected: string | undefined;
      ws.on("upgrade", (response) => {
        upgraded = true;
        const header = response.headers["sec-websocket-protocol"];
        selected = typeof header === "string" ? header : undefined;
      });
      ws.on("unexpected-response", (_request, response) => {
        once({ kind: "http-status", status: response.statusCode ?? 0 });
        ws.terminate();
      });
      ws.on("open", () =>
        once({ kind: "open", socket: Object.assign(socket, { protocol: ws.protocol }) }),
      );
      ws.on("close", () => once(upgraded ? { kind: "upgraded", selected } : { kind: "network" }));
      return () => {
        finished = true;
        ws.terminate();
      };
    },
  };
}
