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
   * with no extension but `permessage-deflate` when the listener accepts it. `done` gets the socket, or nothing when the connection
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
   * frame from its header refuses those beyond `options.maxFrameBytes`, before
   * buffering them. With `options.compression`, it accepts the
   * `permessage-deflate` a station offers (RFC 7692), and refuses with 1009 a
   * message that inflates beyond `maxFrameBytes`, keeping no more of it: an
   * adapter that cannot bound it negotiates none. `options.maxBufferedBytes`
   * is the bound of the bytes a socket may hold unsent, which the core checks
   * before each text: a runtime with a limit of its own that drops frames sets
   * it above that bound, so that the core refuses first. @returns Stops
   * giving them.
   */
  listen(
    upgrade: (request: UpgradeRequest) => void,
    options: {
      readonly maxFrameBytes: number;
      readonly maxBufferedBytes?: number;
      readonly compression?: boolean;
    },
  ): () => void;
}
