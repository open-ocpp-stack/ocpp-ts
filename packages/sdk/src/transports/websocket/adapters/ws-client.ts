// The client adapter of the `ws` package (ADR 0016), typed structurally: the
// SDK imports nothing from `ws`. Relies on the `WebSocket` of ws 8
// (lib/websocket.js `initAsClient`): the options `perMessageDeflate`, which
// `false` keeps out of the request, and `maxPayload`, beyond which a frame is
// refused from its header with 1009 before being buffered (lib/receiver.js
// `haveLength`); the events `upgrade` (response), emitted before ws checks the
// subprotocol the server selected and fails the handshake when it was not
// offered, `unexpected-response` (request, response), after which ws aborts
// nothing by itself, `error`, before `close`, and `open`; the option
// `headers`, added to the upgrade request; and, for `wss:`, the options of
// Node's `tls.connect` it passes through: `ca`, `cert`, `key`, `servername`
// (both SNI and the name `checkServerIdentity` checks), `minVersion` and
// `rejectUnauthorized`, always `true`, which `NODE_TLS_REJECT_UNAUTHORIZED`
// would otherwise set.
import type { NetworkFailureReason } from "../../../rpc/handshake.js";
import type { ClientAdapter, ClientOutcome } from "../core/client.js";
import { fromWs } from "./ws-socket.js";
import type { WsSocket } from "./ws-socket.js";

/** The part of a `ws` WebSocket that the client adapter uses besides the socket. */
type WsClientSocket = WsSocket & {
  on(event: "open", listener: () => void): unknown;
  on(
    event: "upgrade",
    listener: (response: {
      readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
    }) => void,
  ): unknown;
  on(
    event: "unexpected-response",
    listener: (request: unknown, response: { readonly statusCode?: number | undefined }) => void,
  ): unknown;
};

/** The `WebSocket` class of `ws`. */
export interface WsClientClass {
  new (
    address: string,
    protocols: string[],
    options: {
      readonly perMessageDeflate: false;
      readonly maxPayload: number;
      readonly headers?: Record<string, string>;
      readonly minVersion: "TLSv1.2";
      readonly ca?: string;
      readonly cert?: string;
      readonly key?: string;
      readonly servername?: string;
      readonly rejectUnauthorized: true;
    },
  ): WsClientSocket;
}

type TlsReason = (ClientOutcome & { readonly kind: "tls" })["reason"];

// The codes of Node's TLS errors, which Bun's are too. Those of a failed path
// validation are OpenSSL's `X509_V_ERR_*` names, as Node 26 gives them; those
// of an alert or a protocol error are `ERR_SSL_` and OpenSSL's reason. Probed
// on Node 26.13.1 over the loopback: UNABLE_TO_VERIFY_LEAF_SIGNATURE (unknown
// CA), ERR_TLS_CERT_ALTNAME_INVALID (other host name),
// ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED (no client certificate) and
// EPROTO (TLS 1.1 server, or no TLS at all); the others are not probed.
const CERTIFICATE = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_SIGNATURE_FAILURE",
  "CERT_REVOKED",
  "CERT_UNTRUSTED",
  "CERT_REJECTED",
  "CERT_CHAIN_TOO_LONG",
  "INVALID_CA",
  "INVALID_PURPOSE",
  "PATH_LENGTH_EXCEEDED",
  "UNABLE_TO_DECRYPT_CERT_SIGNATURE",
  "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY",
  "ERROR_IN_CERT_NOT_BEFORE_FIELD",
  "ERROR_IN_CERT_NOT_AFTER_FIELD",
]);
const CERTIFICATE_ALERT =
  /^ERR_SSL_(?:SSLV3|TLSV1|TLSV13)_ALERT_(?:BAD_CERTIFICATE|UNSUPPORTED_CERTIFICATE|CERTIFICATE_[A-Z_]+|UNKNOWN_CA)$/;
const IDENTITY = new Set(["ERR_TLS_CERT_ALTNAME_INVALID", "ERR_TLS_CERT_ALTNAME_FORMAT"]);
const PROTOCOL = new Set([
  "EPROTO",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  "ERR_SSL_UNSUPPORTED_PROTOCOL",
  "ERR_SSL_NO_PROTOCOLS_AVAILABLE",
  "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION",
  "ERR_TLS_INVALID_PROTOCOL_VERSION",
]);

/** The TLS failure of a runtime error `code`, or `undefined` when it is none. */
export function tlsFailureOf(code: unknown): TlsReason | undefined {
  if (typeof code !== "string") return undefined;
  if (IDENTITY.has(code)) return "identity-mismatch";
  if (CERTIFICATE.has(code) || CERTIFICATE_ALERT.test(code)) return "certificate";
  return PROTOCOL.has(code) ? "protocol" : undefined;
}

// The codes of Node's network errors that say why a connection was not made. Probed
// with ws 8 on Node 26.15.1 and Bun 1.5.0, which give the same: ECONNREFUSED,
// ENOTFOUND, ENETUNREACH, and ECONNRESET, also for a server that ends the connection
// before it answers; the others are not probed.
const NETWORK: ReadonlyMap<unknown, NetworkFailureReason> = new Map([
  ["ECONNREFUSED", "refused"],
  ["ENOTFOUND", "name-not-resolved"],
  ["EAI_AGAIN", "name-not-resolved"],
  ["ENETUNREACH", "unreachable"],
  ["EHOSTUNREACH", "unreachable"],
  ["ETIMEDOUT", "unreachable"],
  ["ECONNRESET", "reset"],
  ["EPIPE", "reset"],
]);

/** Why a connection failed with a runtime error of this `code`, if it says so. */
export const networkReasonOf = (code: unknown): NetworkFailureReason | undefined =>
  NETWORK.get(code);

/**
 * The client adapter of `ws`: give it the `WebSocket` class of `ws`. It never
 * offers `permessage-deflate`, and ws refuses a frame beyond `maxFrameBytes`
 * from its header. A refused upgrade gives its HTTP status alone. It sends
 * the headers of the security profiles, takes their TLS material, never a TLS
 * version below 1.2 (SW16 A00.FR.312, P2-201 A00.FR.313), and tells a TLS
 * failure, or why a connection failed, from the code of its error, never its message.
 */
export function wsClient(WebSocket: WsClientClass): ClientAdapter {
  return {
    capabilities: { headers: true, tls: true },
    open(url, protocols, limits, done, options) {
      let finished = false;
      const once = (outcome: ClientOutcome): void => {
        if (finished) return;
        finished = true;
        done(outcome);
      };
      let ws: WsClientSocket;
      try {
        ws = new WebSocket(url, [...protocols], {
          perMessageDeflate: false,
          maxPayload: limits.maxFrameBytes,
          ...(options?.headers === undefined ? {} : { headers: { ...options.headers } }),
          minVersion: "TLSv1.2",
          ...options?.tls,
          // Last, and always: Node otherwise takes it from NODE_TLS_REJECT_UNAUTHORIZED.
          rejectUnauthorized: true,
        });
      } catch {
        // What ws says of the URL is not kept.
        queueMicrotask(() => once({ kind: "network" }));
        return () => void (finished = true);
      }
      // Listens at once, `error` included: ws throws an error that no one listens to.
      const socket = fromWs(ws);
      let upgraded = false;
      let selected: string | undefined;
      // ws emits the error of the TLS socket, then `close`.
      let tls: TlsReason | undefined;
      let reason: NetworkFailureReason | undefined;
      ws.on("error", (error) => (reason ??= networkReasonOf(error?.code)));
      if (url.startsWith("wss:")) ws.on("error", (error) => (tls ??= tlsFailureOf(error?.code)));
      ws.on("upgrade", (response) => {
        upgraded = true;
        const header = response.headers["sec-websocket-protocol"];
        selected = typeof header === "string" ? header : undefined;
      });
      ws.on("unexpected-response", (_request, response) => {
        once({ kind: "http-status", status: response.statusCode ?? 0 });
        ws.terminate();
      });
      ws.on("open", () =>
        once({ kind: "open", socket: Object.assign(socket, { protocol: ws.protocol }) }),
      );
      ws.on("close", () => {
        if (tls !== undefined) once({ kind: "tls", reason: tls });
        else if (upgraded) once({ kind: "upgraded", selected });
        else once({ kind: "network", ...(reason !== undefined && { reason }) });
      });
      return () => {
        finished = true;
        ws.terminate();
      };
    },
  };
}
