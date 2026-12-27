// A WebSocket as the core sees it. Typed structurally, importing no runtime: an
// adapter makes one of the socket of its host (`ws`, `Bun.serve`, the WHATWG
// `WebSocket`), which expose the same operations under other shapes.
import type { ConnectionLife } from "../../../rpc/events.js";

/** The codes a runtime fails a connection with over a frame it refused (RFC 6455 §7.4.1). */
export type FailureCode = 1002 | 1007;

/** What a socket tells the core. An adapter calls it from the events of its host. */
export interface SocketListener {
  /** A text frame arrived. */
  text(data: string): void;
  /** A binary frame arrived: what it holds is never read. */
  binary(): void;
  /**
   * The runtime refused a frame beyond the most bytes it was given (as `ws`
   * does with `maxPayload`), before reading it, and closes with 1009.
   */
  oversized(): void;
  /**
   * The connection ended, once. `code` is the one received, 1005 without one and
   * 1006 when no close frame came; `clean` when the peer's close frame was received.
   */
  close(code: number, clean: boolean): void;
  /**
   * The runtime reported an error: what it says is never kept. `closing` when
   * it failed the connection over a frame it refused (RFC 6455 §7.1.7) and
   * sent a close frame with that code: 1002 for a protocol error, 1007 for a
   * text that is not UTF-8. An adapter gives it only from a reason of its
   * runtime that it knows; a frame beyond the bytes it takes is `oversized`
   * instead, and any other error gives none.
   */
  error(closing?: FailureCode): void;
  /** A pong arrived. */
  pong(): void;
}

/** One WebSocket connection, open or not. */
export interface Socket {
  /** 1 while the socket is open, as `OPEN` of `ws` and of the WHATWG `WebSocket`. */
  readonly readyState: number;
  /** The bytes queued and not sent yet, when the runtime tells. */
  readonly bufferedAmount?: number;
  /**
   * The `Sec-WebSocket-Extensions` value the handshake actually negotiated, as
   * the runtime exposes it: `""` when nothing was negotiated. A socket without
   * it cannot tell, and its connection reports its compression as `unknown`.
   * Read once, when the connection opens.
   */
  readonly extensions?: string;
  /** Queues a text frame. Throws when it cannot. */
  send(text: string): void;
  /**
   * Queues a text frame, and calls `done` once the runtime wrote it, or with an
   * error when it could not: `ws` has it, the WHATWG `WebSocket` does not. A
   * `NotTransmittedError` says that no byte of the text left, as an adapter
   * that holds texts back (a simulated link) can prove: the CALL then fails as
   * `transport`, not `outcome-unknown`. Any other error leaves it unknown.
   */
  sendWithCompletion?(text: string, done: (error?: unknown) => void): void;
  /** Starts the closing handshake. */
  close(code: number, reason?: string): void;
  /** Sends a ping: a socket without it has no keepalive. */
  ping?(): void;
  /** Drops the connection without a closing handshake. */
  terminate?(): void;
  /** Sets the listener of the socket, once. */
  listen(listener: SocketListener): void;
}

/** What a CSMS knows of a connection that a station opens. */
export interface ConnectionInfo {
  /** The path of the request, from which the station identity is decoded. */
  readonly path: string;
  /** A header of the request, read-only. */
  header(name: string): string | undefined;
  readonly remoteAddress?: string;
  /**
   * Whether the connection runs over TLS. Only `true` counts: an adapter that
   * does not tell is taken as insecure, and refused from security profile 2.
   */
  readonly secure?: boolean | undefined;
  /**
   * A summary of the client certificate the peer presented, when it presented
   * one. Only `verified: true` counts: security profile 3 refuses a connection
   * without it.
   */
  readonly peerCertificate?: PeerCertificate | undefined;
}

/**
 * The metadata of a client certificate, frozen: never its bytes, its public
 * key nor the error of its verification. A name the subject or the issuer
 * holds several times, or not as text, is left out.
 */
export interface PeerCertificate {
  /** The CN of the subject: the serial number of a charging station (A00.FR.511). */
  readonly subjectCN?: string;
  /** The O of the subject, which holds the name of the CPO (A00.FR.404). */
  readonly subjectO?: string;
  /** The subjectAltName entries, as the runtime prints them (`DNS:host`, `IP Address:…`). */
  readonly subjectAltNames: readonly string[];
  readonly issuerCN?: string;
  /** The serial number of the certificate, in hexadecimal. */
  readonly serialNumber?: string;
  /** The SHA-256 fingerprint, as colon-separated hexadecimal pairs. */
  readonly fingerprint256: string;
  /** The start of the validity, ISO 8601. */
  readonly validFrom?: string;
  /** The end of the validity, ISO 8601. */
  readonly validTo?: string;
  /** Whether the TLS layer verified the certification path against its trust anchors. */
  readonly verified: boolean;
}

/** A socket a station opened: the server selected `protocol`, or none (""). */
export interface ClientSocket extends Socket {
  readonly protocol: string;
}

/** A socket a CSMS accepted. */
export interface AcceptedSocket extends Socket {
  readonly connection: ConnectionInfo;
}

/** The compression of a connection, as its `connection-opened` event reports it. */
type Compression = Pick<
  Extract<ConnectionLife, { readonly type: "connection-opened" }>,
  "compression"
>;

const UNKNOWN: Compression = Object.freeze({ compression: "unknown" });
const NONE: Compression = Object.freeze({ compression: "none" });
const DEFLATE: Compression = Object.freeze({ compression: "permessage-deflate" });

// RFC 9110 §5.6.2 `token`, and the `quoted-string` of an extension parameter
// (RFC 6455 §9.1), whose unescaped value must be a token.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const QUOTED = /^"((?:[^"\\]|\\.)*)"$/;

/** Whether a parameter of an extension parses: a token, with a token or quoted-string value. */
function parses(part: string): boolean {
  const equals = part.indexOf("=");
  if (equals < 0) return TOKEN.test(part.trim());
  const raw = part.slice(equals + 1).trim();
  const value = QUOTED.exec(raw)?.[1]?.replace(/\\(.)/g, "$1") ?? raw;
  return TOKEN.test(part.slice(0, equals).trim()) && TOKEN.test(value);
}

/**
 * The compression a `Sec-WebSocket-Extensions` value negotiated: `unknown` when
 * the socket cannot tell (`undefined`) or the value does not parse (RFC 6455
 * §9.1), `none` without a `permessage-deflate` element. The parameters are
 * checked, never kept: no text of the value is ever reported.
 */
export function compressionOf(extensions: string | undefined): Compression {
  if (extensions === undefined) return UNKNOWN;
  let deflate = false;
  for (const element of extensions.split(",")) {
    if (element.trim() === "") continue;
    const [name = "", ...parts] = element.split(";");
    const token = name.trim();
    if (!TOKEN.test(token) || !parts.every(parses)) return UNKNOWN;
    deflate ||= token.toLowerCase() === "permessage-deflate";
  }
  return deflate ? DEFLATE : NONE;
}

/**
 * Relays the events of a socket to a listener set later. What is told before
 * `listen` is kept, then handed to that listener in order, synchronously, within
 * `listen`; what is told after goes to it at once. `listening` tells whether a
 * listener is set: the adapters keep their host's events this way, which the
 * host drops when nothing listens yet.
 */
export function relay(): {
  readonly tell: (event: (to: SocketListener) => void) => void;
  readonly listen: (listener: SocketListener) => void;
  readonly listening: () => boolean;
} {
  let listener: SocketListener | undefined;
  const kept: ((to: SocketListener) => void)[] = [];
  return {
    tell(event) {
      if (listener === undefined) kept.push(event);
      else event(listener);
    },
    listen(next) {
      listener = next;
      for (const event of kept.splice(0)) event(next);
    },
    listening: () => listener !== undefined,
  };
}
