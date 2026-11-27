// A WebSocket as the core sees it. Typed structurally, importing no runtime: an
// adapter makes one of the socket of its host (`ws`, `Bun.serve`, the WHATWG
// `WebSocket`), which expose the same operations under other shapes.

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
  /** The runtime reported an error: what it says is never kept. */
  error(): void;
  /** A pong arrived. */
  pong(): void;
}

/** One WebSocket connection, open or not. */
export interface Socket {
  /** 1 while the socket is open, as `OPEN` of `ws` and of the WHATWG `WebSocket`. */
  readonly readyState: number;
  /** The bytes queued and not sent yet, when the runtime tells. */
  readonly bufferedAmount?: number;
  /** Queues a text frame. Throws when it cannot. */
  send(text: string): void;
  /**
   * Queues a text frame, and calls `done` once the runtime wrote it, or with an
   * error when it could not: `ws` has it, the WHATWG `WebSocket` does not.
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
