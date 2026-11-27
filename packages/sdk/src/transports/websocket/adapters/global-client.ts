// The client adapter of the WHATWG `WebSocket` of the runtime (ADR 0016):
// browsers, Node 22 and later, Bun. Typed structurally. What the standard
// leaves out, and so this adapter cannot do (run C documents the matrix):
// - `permessage-deflate` cannot be refused: the runtime may offer it;
// - a refused upgrade tells no HTTP status, so it is `network`, as is a server
//   that selects a subprotocol not offered, which the runtime fails itself;
// - a message is buffered whole before it is delivered: only the bridge's own
//   check of `maxFrameBytes` bounds it, after the runtime read it;
// - no ping, no completion of a write, and no close code but 1000 and
//   3000–4999: another code closes with none.
import type { ClientAdapter, ClientOutcome } from "../core/client.js";
import type { ClientSocket, SocketListener } from "../core/socket.js";

/** The part of a WHATWG `WebSocket` that the adapter uses. */
interface WhatwgSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  readonly protocol: string;
  binaryType: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code: number; readonly wasClean: boolean }) => void,
  ): void;
}

/** The WHATWG `WebSocket` class. */
interface WhatwgSocketClass {
  new (url: string, protocols: string[]): WhatwgSocket;
}

/** Whether a WHATWG `WebSocket` lets a script close with `code`. */
const closable = (code: number): boolean => code === 1000 || (code >= 3000 && code <= 4999);

/** The core socket of a WHATWG `WebSocket`, which keeps its events until the core listens. */
function fromWhatwg(ws: WhatwgSocket): ClientSocket {
  let listener: SocketListener | undefined;
  const kept: ((to: SocketListener) => void)[] = [];
  const tell = (event: (to: SocketListener) => void): void => {
    if (listener === undefined) kept.push(event);
    else event(listener);
  };
  // Never a Blob, which would be read asynchronously: a binary frame is refused unread.
  ws.binaryType = "arraybuffer";
  ws.addEventListener("message", ({ data }) => {
    if (typeof data === "string") tell((to) => to.text(data));
    else tell((to) => to.binary());
  });
  ws.addEventListener("close", ({ code, wasClean }) => tell((to) => to.close(code, wasClean)));
  ws.addEventListener("error", () => tell((to) => to.error()));
  return {
    get readyState() {
      return ws.readyState;
    },
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    get protocol() {
      return ws.protocol;
    },
    send: (text) => ws.send(text),
    close: (code, reason) => (closable(code) ? ws.close(code, reason) : ws.close()),
    listen(next) {
      listener = next;
      for (const event of kept.splice(0)) event(next);
    },
  };
}

/**
 * The client adapter of `globalThis.WebSocket`, read when called.
 *
 * @throws TypeError when the runtime has no global `WebSocket`.
 */
export function globalClient(): ClientAdapter {
  const WebSocket = (globalThis as { readonly WebSocket?: WhatwgSocketClass }).WebSocket;
  if (typeof WebSocket !== "function") {
    throw new TypeError("The runtime has no global WebSocket: give connectWebSocket a client");
  }
  return {
    open(url, protocols, _limits, done) {
      let finished = false;
      const once = (outcome: ClientOutcome): void => {
        if (finished) return;
        finished = true;
        done(outcome);
      };
      let ws: WhatwgSocket;
      try {
        ws = new WebSocket(url, [...protocols]);
      } catch {
        // What the runtime says of the URL is not kept.
        queueMicrotask(() => once({ kind: "network" }));
        return () => void (finished = true);
      }
      const socket = fromWhatwg(ws);
      ws.addEventListener("open", () => once({ kind: "open", socket }));
      ws.addEventListener("close", () => once({ kind: "network" }));
      return () => {
        finished = true;
        ws.close();
      };
    },
  };
}
