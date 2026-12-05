// A socket of the `ws` package as the core sees it, typed structurally: the
// SDK imports nothing from `ws` (ADR 0016). Relies on the `WebSocket` of ws
// 8 (README, lib/websocket.js): the events `message` (data, isBinary),
// `close` (code), `error` and `pong`, and `send(data, callback)`, `ping()`,
// `close(code)` and `terminate()`.
import { relay } from "../core/socket.js";
import type { Socket } from "../core/socket.js";

/** The part of a `ws` WebSocket that the adapters use. */
export interface WsSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  readonly protocol: string;
  /** The names of the negotiated extensions, `""` when none (ws 8 `extensions`). */
  readonly extensions: string;
  send(data: string, callback: (error?: Error) => void): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(
    event: "message",
    listener: (data: { toString(): string }, isBinary: boolean) => void,
  ): unknown;
  on(event: "close", listener: (code: number) => void): unknown;
  on(event: "error", listener: (error?: { readonly code?: unknown }) => void): unknown;
  on(event: "pong", listener: () => void): unknown;
}

/**
 * The core socket of `ws`. Its events are listened to at once, and kept until
 * the core listens: `ws` drops what no listener takes. Its `extensions` are
 * those of `ws`, which names the negotiated extensions without their
 * parameters (lib/websocket.js `extensions`).
 */
export function fromWs(ws: WsSocket): Socket {
  const { tell, listen } = relay();
  ws.on("message", (data, isBinary) => {
    if (isBinary) tell((to) => to.binary());
    else {
      const text = data.toString();
      tell((to) => to.text(text));
    }
  });
  // ws closes with 1006 when no close frame came, and 1005 when it had no code.
  ws.on("close", (code) => tell((to) => to.close(code, code !== 1006)));
  // Beyond `maxPayload`, ws closes with 1009, then emits this error (lib/receiver.js
  // `haveLength`, lib/websocket.js `receiverOnError`): only its code is read.
  ws.on("error", (error) => {
    if (error?.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH") tell((to) => to.oversized());
    else tell((to) => to.error());
  });
  ws.on("pong", () => tell((to) => to.pong()));
  return {
    get readyState() {
      return ws.readyState;
    },
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    get extensions() {
      return ws.extensions;
    },
    send: (text) => ws.send(text, () => {}),
    sendWithCompletion: (text, done) => ws.send(text, done),
    close: (code, reason) => ws.close(code, reason),
    ping: () => ws.ping(),
    terminate: () => ws.terminate(),
    listen,
  };
}
