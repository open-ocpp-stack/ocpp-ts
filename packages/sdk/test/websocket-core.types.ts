// Compiled by `check`, not run. The types of the WebSocket core (ADR 0016): the
// sockets it takes, structurally, and why a handshake gave no session.
import type { HandshakeFailure } from "../src/index.js";
import type { HandshakeFailure as RpcHandshakeFailure } from "../src/rpc/index.js";
import type {
  AcceptedSocket,
  ClientSocket,
  ConnectionInfo,
  Socket,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

export type SameFailure = Expect<Equal<HandshakeFailure, RpcHandshakeFailure>>;
export type Kinds = Expect<
  Equal<
    HandshakeFailure["kind"],
    | "subprotocol-absent"
    | "subprotocol-mismatch"
    | "identity"
    | "http-status"
    | "auth-refused"
    | "tls"
    | "timeout"
    | "aborted"
    | "limit"
    | "network"
    | "duplicate-identity"
  >
>;

export const mismatch: HandshakeFailure = {
  kind: "subprotocol-mismatch",
  offered: ["ocpp1.6"],
  selected: "ocpp2.1",
};
export const identity: HandshakeFailure = { kind: "identity", reason: "too-long" };
export type IdentityReasons = Expect<
  Equal<
    Extract<HandshakeFailure, { kind: "identity" }>["reason"],
    "missing" | "malformed" | "too-long" | "unknown"
  >
>;
// An identity authorize does not know (#215).
export const unknownIdentity: HandshakeFailure = { kind: "identity", reason: "unknown" };
// @ts-expect-error The reason is the failure's, not authorize's.
export const authorizeReason: HandshakeFailure = { kind: "identity", reason: "unknown-identity" };
// @ts-expect-error An identity failure says why.
export const noReason: HandshakeFailure = { kind: "identity" };
export const duplicate: HandshakeFailure = { kind: "duplicate-identity" };
// @ts-expect-error A duplicate names no other connection.
export const withOther: HandshakeFailure = { kind: "duplicate-identity", connectionId: "c1" };
// @ts-expect-error A failure carries no message of the runtime.
export const withMessage: HandshakeFailure = { kind: "network", message: "ECONNRESET" };

export const withReason: HandshakeFailure = { kind: "network", reason: "refused" };
// @ts-expect-error A reason is one of a closed list.
export const withCode: HandshakeFailure = { kind: "network", reason: "ECONNRESET" };

// A WHATWG socket: no completion, no ping.
export const whatwg: ClientSocket = {
  readyState: 1,
  protocol: "ocpp2.1",
  send: (text: string) => void text,
  close: () => {},
  listen: () => {},
};
// A `ws` socket: completion, ping and terminate.
export const ws: Socket = {
  readyState: 1,
  bufferedAmount: 0,
  send: () => {},
  sendWithCompletion: (text, done) => done(),
  close: (code, reason) => void [code, reason],
  ping: () => {},
  terminate: () => {},
  listen: (listener: SocketListener) => listener.text("[]"),
};
export const info: ConnectionInfo = {
  path: "/ocpp/CP1",
  header: () => undefined,
};
export const accepted: AcceptedSocket = { ...ws, connection: info };
// An adapter may write the optional fields as undefined: read as not secure.
export const undecided: ConnectionInfo = { ...info, secure: undefined, peerCertificate: undefined };
// @ts-expect-error A certificate is summarized, not given as a subject line.
export const certified: ConnectionInfo = { ...info, peerCertificate: { subject: "CN=CP1" } };
// @ts-expect-error A socket sends text only.
export const binary: Socket = { ...ws, send: (data: Uint8Array) => void data };
