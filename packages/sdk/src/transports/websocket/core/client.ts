// What a client adapter gives the core: the outcome of one handshake, which
// the core checks. Typed structurally, importing no runtime.
import type { ClientSocket } from "./socket.js";

/** How a handshake ended, as the runtime tells it, never with its message. */
export type ClientOutcome =
  /** The handshake completed: the core checks `socket.protocol`. */
  | { readonly kind: "open"; readonly socket: ClientSocket }
  /**
   * The server answered the upgrade, selecting `selected` or none, and the
   * runtime refused it for its subprotocol, as `ws` does.
   */
  | { readonly kind: "upgraded"; readonly selected: string | undefined }
  /** The server refused the upgrade with this HTTP status. */
  | { readonly kind: "http-status"; readonly status: number }
  /** The connection failed, or the runtime cannot tell why. */
  | { readonly kind: "network" };

/** The client side of a runtime, as `connectWebSocket` takes it. */
export interface ClientAdapter {
  /**
   * Opens a WebSocket to `url`, offering `protocols` in their order, never
   * `permessage-deflate` where the runtime allows it. A runtime that can refuse
   * a frame from its header refuses those beyond `limits.maxFrameBytes`, before
   * buffering them. `done` is called once, unless the core aborts first.
   * @returns Aborts the handshake: `done` is not called after it.
   */
  open(
    url: string,
    protocols: readonly string[],
    limits: { readonly maxFrameBytes: number },
    done: (outcome: ClientOutcome) => void,
  ): () => void;
}
