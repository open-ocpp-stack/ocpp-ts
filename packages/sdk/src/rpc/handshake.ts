// Why a connection gave no session (ADR 0016). Declared here, not by a
// transport: the endpoint events name it, and `rpc/` imports no transport.

/**
 * Why a handshake gave no session. A failure carries no header, URL query,
 * userinfo, certificate body or message of the runtime.
 */
export type HandshakeFailure =
  /** The peer offered, or selected, no subprotocol. */
  | { readonly kind: "subprotocol-absent" }
  /**
   * No subprotocol of `offered` is acceptable or, on the station side, the
   * server selected `selected`, which is none of them. On the CSMS side,
   * `offered` keeps at most 8 of the station's tokens, those of at most 32
   * characters of the token charset.
   */
  | {
      readonly kind: "subprotocol-mismatch";
      readonly offered: readonly string[];
      readonly selected?: string;
    }
  /**
   * The station identity of the connection URL is absent, or not one, or
   * (`unknown`) one that `authorize` does not know.
   */
  | {
      readonly kind: "identity";
      readonly reason: "missing" | "malformed" | "too-long" | "unknown";
    }
  /** Station side: the server refused the upgrade with this HTTP status. */
  | { readonly kind: "http-status"; readonly status: number }
  | { readonly kind: "auth-refused" }
  | { readonly kind: "tls"; readonly reason: "certificate" | "identity-mismatch" | "protocol" }
  | { readonly kind: "timeout" }
  | { readonly kind: "aborted" }
  | { readonly kind: "limit"; readonly bound: "handshakes" | "connections" }
  /**
   * The identity already has a connection, and the listener refuses a second
   * one: implementation policy, as no edition says what to do (ADR 0016).
   */
  | { readonly kind: "duplicate-identity" }
  /** The connection failed: no detail of the runtime is kept. */
  | { readonly kind: "network" };
