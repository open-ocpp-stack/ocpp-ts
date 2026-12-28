// What a client adapter gives the core: the outcome of one handshake, which
// the core checks. Typed structurally, importing no runtime.
import type { HandshakeFailure, NetworkFailureReason } from "../../../rpc/handshake.js";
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
  /**
   * TLS failed: the server certificate was not trusted or the server
   * refused the client one (`certificate`), it is not that of the host
   * (`identity-mismatch`), or no TLS version of 1.2 or above was agreed
   * (`protocol`). Told from the runtime's error code, never its message.
   */
  | {
      readonly kind: "tls";
      readonly reason: "certificate" | "identity-mismatch" | "protocol";
    }
  /**
   * The connection failed. `reason` says why, when the runtime tells it by a code:
   * absent otherwise, never guessed. Any other value is dropped.
   */
  | { readonly kind: "network"; readonly reason?: NetworkFailureReason };

const REASONS: ReadonlySet<unknown> = new Set<NetworkFailureReason>([
  "refused",
  "name-not-resolved",
  "unreachable",
  "reset",
]);

/** The failure of a `network` outcome: a reason of an adapter that is none is dropped. */
export function networkFailure({
  reason,
}: ClientOutcome & { readonly kind: "network" }): HandshakeFailure & { readonly kind: "network" } {
  return REASONS.has(reason) && reason !== undefined
    ? { kind: "network", reason }
    : { kind: "network" };
}

/** What a client adapter can do beyond the WHATWG `WebSocket`. Absent: it cannot. */
export interface ClientCapabilities {
  /** It sends the `headers` given to `open`, as the security profiles 1 and 2 need. */
  readonly headers?: boolean;
  /**
   * It honours every member of the `tls` given to `open` (the trust anchors,
   * the client certificate and its key, the servername), always verifies the
   * server certificate, and uses no TLS version below 1.2, as the security
   * profiles 2 and 3 need.
   */
  readonly tls?: boolean;
}

/** The TLS material of a handshake, asked of its providers: PEM strings. */
export interface ClientTlsOptions {
  /** The trust anchors that replace the default store of the runtime. */
  readonly ca?: string;
  /** The client certificate of profile 3. */
  readonly cert?: string;
  /** The private key of `cert`. */
  readonly key?: string;
  /** The host name of SNI and of the check of the server certificate. */
  readonly servername?: string;
}

/** What `connectWebSocket` adds to a handshake. */
export interface ClientOpenOptions {
  /** Headers of the upgrade request: `Authorization` at profiles 1 and 2. */
  readonly headers?: Readonly<Record<string, string>>;
  /** TLS material of profiles 2 and 3, given only to an adapter with the `tls` capability. */
  readonly tls?: ClientTlsOptions;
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
   * buffering them. `limits.maxBufferedBytes` is the bound of the bytes a
   * socket may hold unsent, which `connectWebSocket` always gives, its default
   * included: the core checks it before each text it hands to a socket without
   * `sendWithCompletion`. An adapter that gives such a socket one, to delay its
   * texts, checks it itself when it hands each text over. Without it, as from
   * the Lab, there is no such bound. The adapter sends `options.headers`, when it
   * declares the `headers` capability, and uses `options.tls`, when it declares
   * the `tls` one. `done` is called once, unless the core aborts first.
   * @returns Aborts the handshake: `done` is not called after it.
   */
  open(
    url: string,
    protocols: readonly string[],
    limits: { readonly maxFrameBytes: number; readonly maxBufferedBytes?: number },
    done: (outcome: ClientOutcome) => void,
    options?: ClientOpenOptions,
  ): () => void;
}
