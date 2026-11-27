// How a WebSocket connection or listener is closed. Minimal (#25): the states
// of a connector and of a listener, and the drain, are #27's, which replaces
// this module.
import type { Endpoint, Offers } from "../../rpc/endpoint.js";
import type { WebSocketConnection } from "./connect.js";
import type { WebSocketListener } from "./listen.js";

const closers = new WeakMap<object, () => Promise<void>>();

/** Makes `close(target)` call `closer` once, and give its promise every time. */
export function closable<T extends object>(target: T, closer: () => Promise<void>): T {
  let closing: Promise<void> | undefined;
  closers.set(target, () => (closing ??= closer()));
  return target;
}

/**
 * Closes a connection with code 1000, or a listener: it stops accepting,
 * aborts the handshakes in progress and closes its connections with 1000.
 * Idempotent: every call gives the same promise, which resolves once every
 * connection closed has ended.
 *
 * @throws TypeError when `target` was not given by `connectWebSocket` or
 * `listenWebSocket`.
 */
export function close(
  target: WebSocketConnection<Endpoint<"station", Offers>> | WebSocketListener,
): Promise<void> {
  const closer = closers.get(target);
  if (closer === undefined) {
    throw new TypeError("Expected a connection or a listener of a WebSocket");
  }
  return closer();
}
