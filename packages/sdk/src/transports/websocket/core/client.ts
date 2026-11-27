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

/** What a client adapter can do beyond the WHATWG `WebSocket`. Absent: it cannot. */
export interface ClientCapabilities {
  /** It sends the `headers` given to `open`, as the security profiles 1 and 2 need. */
  readonly headers?: boolean;
}

/** What `connectWebSocket` adds to a handshake. */
export interface ClientOpenOptions {
  /** Headers of the upgrade request: `Authorization` at profiles 1 and 2. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** The client side of a runtime, as `connectWebSocket` takes it. */
export interface ClientAdapter {
  /**
   * What the adapter can do: `connectWebSocket` refuses a configuration that
   * needs a capability the adapter does not declare.
   */
  readonly capabilities?: ClientCapabilities;
  /**
   * Opens a WebSocket to `url`, offering `protocols` in their order, never
   * `permessage-deflate` where the runtime allows it. A runtime that can refuse
   * a frame from its header refuses those beyond `limits.maxFrameBytes`, before
   * buffering them. It sends `options.headers`, when it declares the
   * `headers` capability. `done` is called once, unless the core aborts first.
   * @returns Aborts the handshake: `done` is not called after it.
   */
  open(
    url: string,
    protocols: readonly string[],
    limits: { readonly maxFrameBytes: number },
    done: (outcome: ClientOutcome) => void,
    options?: ClientOpenOptions,
  ): () => void;
}
