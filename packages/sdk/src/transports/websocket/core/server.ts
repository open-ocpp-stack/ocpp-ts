// What a server adapter gives the core: the requests to upgrade a connection,
// which the core accepts or refuses. Typed structurally, importing no runtime.
import type { AcceptedSocket, ConnectionInfo } from "./socket.js";

/** A request to upgrade a connection to a WebSocket, not answered yet. */
export interface UpgradeRequest {
  readonly connection: ConnectionInfo;
  /** The subprotocols the station offered, in its order. */
  readonly protocols: readonly string[];
  /**
   * Completes the handshake, selecting `protocol` or, when undefined, none,
   * with no extension. `done` gets the socket, or nothing when the connection
   * was lost meanwhile.
   */
  accept(protocol: string | undefined, done: (socket: AcceptedSocket | undefined) => void): void;
  /** Refuses the upgrade with an HTTP status, and nothing else. */
  refuse(status: number): void;
  /** Drops the connection without an answer. */
  abort(): void;
}

/** The server side of a runtime, as `listenWebSocket` takes it. */
export interface ServerAdapter {
  /**
   * Gives each request to upgrade to `upgrade`. A runtime that can refuse a
   * frame from its header refuses those beyond `limits.maxFrameBytes`, before
   * buffering them. @returns Stops giving them.
   */
  listen(
    upgrade: (request: UpgradeRequest) => void,
    limits: { readonly maxFrameBytes: number },
  ): () => void;
}
