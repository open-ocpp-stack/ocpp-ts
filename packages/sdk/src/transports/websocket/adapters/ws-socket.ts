// A socket of the `ws` package as the core sees it, typed structurally: the
// SDK imports nothing from `ws` (ADR 0016). Relies on the `WebSocket` of ws
// 8 (README, lib/websocket.js): the events `message` (data, isBinary),
// `close` (code), `error` and `pong`, and `send(data, callback)`, `ping()`,
// `close(code)` and `terminate()`.
import { relay } from "../core/socket.js";
import type { FailureCode, Socket } from "../core/socket.js";

/**
 * The errors of ws 8's receiver, each with the code it closes with
 * (lib/receiver.js `createError`), exactly those that the framing faults of
 * #285 draw from ws 8.23.1 with the options the adapters give it: an
 * allowlist, held to that matrix by `lower-layer-adapter.test.ts`, so that a
 * runtime that moves fails a test rather than a connection. Any other error,
 * `WS_ERR_TOO_MANY_BUFFERED_PARTS` included (off unless `maxFragments` or
 * `maxBufferedChunks` is set), fails no connection by name: its end stays
 * 1006 and `network`. The lengths are {@link wsOversized}.
 */
export const wsFailures: Readonly<Record<string, FailureCode>> = {
  WS_ERR_EXPECTED_FIN: 1002,
  WS_ERR_EXPECTED_MASK: 1002,
  WS_ERR_INVALID_CLOSE_CODE: 1002,
  WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH: 1002,
  WS_ERR_INVALID_OPCODE: 1002,
  WS_ERR_UNEXPECTED_MASK: 1002,
  WS_ERR_UNEXPECTED_RSV_1: 1002,
  WS_ERR_UNEXPECTED_RSV_2_3: 1002,
  WS_ERR_INVALID_UTF8: 1007,
};

/**
 * Beyond `maxPayload`, and a length past 2^53 - 1, which no `maxPayload`
 * takes: both close with 1009, as Bun's one reason for both does.
 */
export const wsOversized: ReadonlySet<string> = new Set([
  "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH",
  "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH",
]);

/** The part of a `ws` WebSocket that the adapters use. */
export interface WsSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  readonly protocol: string;
  /**
   * The names of the negotiated extensions, `""` when none (ws 8
   * `extensions`); a ws-like socket may lack it.
   */
  readonly extensions?: string;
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
 * parameters (lib/websocket.js `extensions`); `undefined`, which the core
 * reports as `unknown`, for a ws-like socket without them.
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
  // On a frame its receiver refuses, ws closes with the code of the error, then
  // emits it (lib/websocket.js `receiverOnError`): beyond `maxPayload`, 1009
  // (lib/receiver.js `haveLength`). Only its code is read.
  ws.on("error", (error) => {
    const code = error?.code;
    if (typeof code === "string" && wsOversized.has(code)) tell((to) => to.oversized());
    else if (typeof code === "string" && Object.hasOwn(wsFailures, code)) {
      const closing = wsFailures[code];
      tell((to) => to.error(closing));
    } else tell((to) => to.error());
  });
  ws.on("pong", () => tell((to) => to.pong()));
  const socket: Socket = {
    get readyState() {
      return ws.readyState;
    },
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    send: (text) => ws.send(text, () => {}),
    sendWithCompletion: (text, done) => ws.send(text, done),
    close: (code, reason) => ws.close(code, reason),
    ping: () => ws.ping(),
    terminate: () => ws.terminate(),
    listen,
  };
  // Read when asked: a client's ws knows its extensions only once open.
  if ("extensions" in ws) {
    Object.defineProperty(socket, "extensions", { get: () => ws.extensions, enumerable: true });
  }
  return socket;
}
