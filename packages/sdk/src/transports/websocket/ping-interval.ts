// The interval of the pings of a station connector, changed while it lives: the
// `WebSocketPingInterval` that a CSMS sets (J16 §7, J201 §8.4).
import type { Endpoint, Offers } from "../../rpc/endpoint.js";
import type { WebSocketConnection } from "./connect.js";
import { checkDelay } from "./core/limits.js";

const setters = new WeakMap<object, (ms: number) => void>();

/** Makes `setPingInterval(connection, ms)` call `setter`. */
export function pinged(connection: object, setter: (ms: number) => void): void {
  setters.set(connection, setter);
}

/**
 * Changes the interval of the pings of a station connector, `pingIntervalMs` of
 * its `limits`, without closing its connection: the next ping leaves `ms` after
 * this call, and 0 sends no more of them, as a `WebSocketPingInterval` of 0
 * does. A ping already sent still waits for its pong. The connections that a
 * reconnection opens later have this interval too, also when it is given while
 * the connector is not connected. Nothing happens on a closed connector, nor on a
 * socket that cannot ping, such as that of `globalClient` outside Bun.
 *
 * @throws TypeError when `connection` was not given by `connectWebSocket`, or
 * `ms` is not a finite number from 0.
 */
export function setPingInterval(
  connection: WebSocketConnection<Endpoint<"station", Offers>>,
  ms: number,
): void {
  const setter = setters.get(connection);
  if (setter === undefined) throw new TypeError("Expected a connection of a station");
  // An interval left undefined is an error here, where a limit has a default.
  checkDelay(ms ?? Number.NaN, "The ping interval", 0);
  setter(ms);
}
