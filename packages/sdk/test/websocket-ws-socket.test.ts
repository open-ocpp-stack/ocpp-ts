// The core socket of a `ws` WebSocket (ADR 0016), without a network: what
// bounds a write that never ends, `sendWithCompletion` and `terminate`, must
// stay, or the write timeout of the bridge is silently off.
import { describe, expect, it } from "vite-plus/test";

import { fromWs } from "../src/transports/websocket/adapters/ws-socket.js";
import type { WsSocket } from "../src/transports/websocket/adapters/ws-socket.js";
import { compressionOf } from "../src/transports/websocket/core/socket.js";

/** A `ws` WebSocket that records what the adapter asks of it. */
function fakeWs() {
  const sent: { readonly data: string; readonly callback: (error?: Error) => void }[] = [];
  let terminated = 0;
  const ws: WsSocket = {
    readyState: 1,
    bufferedAmount: 0,
    protocol: "ocpp1.6",
    extensions: "",
    send: (data, callback) => void sent.push({ data, callback }),
    ping: () => {},
    close: () => {},
    terminate: () => void (terminated += 1),
    on: () => ws,
  };
  return { ws, sent, terminated: () => terminated };
}

describe("the core socket of ws", () => {
  it("tells when it wrote a text, with the error ws gives", () => {
    const { ws, sent } = fakeWs();
    const socket = fromWs(ws);
    expect(socket.sendWithCompletion).toBeTypeOf("function");
    const told: unknown[] = [];
    socket.sendWithCompletion?.("[1]", (error) => told.push(error));
    socket.sendWithCompletion?.("[2]", (error) => told.push(error));
    expect(sent.map(({ data }) => data)).toEqual(["[1]", "[2]"]);
    const lost = new Error("lost");
    sent[1]?.callback(lost);
    sent[0]?.callback();
    expect(told).toEqual([lost, undefined]);
  });

  it("reports unknown compression from a ws-like socket without extensions", () => {
    const { ws } = fakeWs();
    const { extensions: _, ...withoutExtensions } = ws;
    const socket = fromWs(withoutExtensions);
    expect(socket.extensions).toBeUndefined();
    expect(compressionOf(socket.extensions)).toStrictEqual({ compression: "unknown" });
    expect(fromWs(ws).extensions).toBe("");
  });

  it("terminates the WebSocket", () => {
    const { ws, terminated } = fakeWs();
    const socket = fromWs(ws);
    expect(socket.terminate).toBeTypeOf("function");
    socket.terminate?.();
    expect(terminated()).toBe(1);
  });

  it("names the code ws closes with for each error of its receiver, and none for another error (#285)", async () => {
    const listeners: Record<string, (error?: { readonly code?: unknown }) => void> = {};
    const { ws } = fakeWs();
    const socket = fromWs({
      ...ws,
      on: ((event: string, listener: (error?: { readonly code?: unknown }) => void) => {
        listeners[event] = listener;
        return ws;
      }) as WsSocket["on"],
    });
    const told: string[] = [];
    socket.listen({
      text: () => {},
      binary: () => {},
      oversized: () => void told.push("oversized"),
      close: () => {},
      error: (closing) => void told.push(String(closing)),
      pong: () => {},
    });
    for (const code of [
      "WS_ERR_INVALID_OPCODE",
      "WS_ERR_INVALID_UTF8",
      "WS_ERR_TOO_MANY_BUFFERED_PARTS",
      "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH",
      "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH",
      "ECONNRESET",
      "toString",
      42,
      undefined,
    ]) {
      listeners.error?.(code === undefined ? undefined : { code });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(told).toStrictEqual([
      "1002",
      "1007",
      "undefined",
      "oversized",
      "oversized",
      "undefined",
      "undefined",
      "undefined",
      "undefined",
    ]);
  });
});
