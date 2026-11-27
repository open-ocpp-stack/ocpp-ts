// How a station connector or a listener of the WebSocket transport is closed:
// it stops admitting, drains its connections up to a bound, then closes them.
import type { Endpoint, Offers } from "../../rpc/endpoint.js";
import type { Scheduler } from "../../rpc/ports.js";
import type { SocketEnd } from "./core/bridge.js";
import type { WebSocketConnection } from "./connect.js";
import type { WebSocketListener } from "./listen.js";
import type { OpenConnection } from "./open.js";

/** The options of {@link close}. */
export interface CloseOptions {
  /**
   * Milliseconds to wait for the CALLs awaiting their reply and the handlers in
   * flight before the socket closes: 0 by default, which closes it at once.
   */
  readonly drain?: number;
}

const closers = new WeakMap<object, (drain: number) => Promise<void>>();

/** Makes `close(target)` call `closer` once, and give its promise every time. */
export function closable<T extends object>(target: T, closer: (drain: number) => Promise<void>): T {
  let closing: Promise<void> | undefined;
  closers.set(target, (drain) => (closing ??= closer(drain)));
  return target;
}

/**
 * Drains `connection` up to `drain` ms on `scheduler`, then closes it with
 * `code`. Resolves once it has ended. Without drain, it closes at once. A
 * drain that throws or rejects still closes it: the promise then rejects with
 * that error once it has ended.
 */
export function shutdown(
  connection: OpenConnection,
  options: { readonly drain: number; readonly scheduler: Scheduler; readonly code: number },
): Promise<SocketEnd> {
  const { drain, scheduler, code } = options;
  const closing = (): Promise<SocketEnd> => {
    connection.close(code);
    return connection.ended;
  };
  if (drain === 0) return closing();
  return new Promise<void>((resolve, reject) => {
    const cancel = scheduler.schedule(drain, resolve);
    // At once: the session takes no CALL of the application from here on.
    let draining: Promise<void>;
    try {
      draining = connection.drain();
    } catch (error) {
      draining = Promise.reject(error);
    }
    void draining.then(
      () => {
        cancel();
        resolve();
      },
      (error: unknown) => {
        cancel();
        reject(error);
      },
    );
  }).then(closing, (error: unknown) =>
    closing().then(() => {
      throw error;
    }),
  );
}

/**
 * Closes a station connector or a listener. Each first stops admitting: a
 * connector schedules no reconnection, a listener accepts no new upgrade and
 * aborts its handshakes in progress (`handshake-rejected`, `aborted`). Then,
 * while `drain` lasts, a CALL or a SEND that the application makes on a
 * connection fails as after its end (`closed`) and is not written, while the
 * CALLs that come are handled as usual; once no CALL awaits its reply and no
 * handler is in flight, or once `drain` has elapsed, the socket closes: with
 * 1000 for a connector, 1001 for the connections of a listener (implementation
 * policy: OCPP names no close code). The end of the connection then settles
 * what is left, as any end does (ADR 0012): a CALL whose reply has not come is
 * `outcome-unknown`. A peer that does not complete the closing handshake within
 * the handshake timeout is terminated; a socket without `terminate`, such as a
 * WHATWG `WebSocket`, is ended there (1006, not clean, initiator `local`) and
 * what it tells afterwards is ignored, though its runtime may keep it until it
 * gives up.
 *
 * Idempotent: every call gives the same promise, which resolves once every
 * connection closed has ended; the options of a later call are ignored.
 *
 * @throws TypeError when `target` was not given by `connectWebSocket` or
 * `listenWebSocket`, or `drain` is not a finite number of at least 0.
 */
export function close(
  target: WebSocketConnection<Endpoint<"station", Offers>> | WebSocketListener,
  options: CloseOptions = {},
): Promise<void> {
  const closer = closers.get(target);
  if (closer === undefined) {
    throw new TypeError("Expected a connection or a listener of a WebSocket");
  }
  const { drain = 0 } = options;
  if (typeof drain !== "number" || !Number.isFinite(drain) || drain < 0) {
    throw new TypeError("The drain of a close is a finite number of milliseconds from 0");
  }
  return closer(drain);
}
