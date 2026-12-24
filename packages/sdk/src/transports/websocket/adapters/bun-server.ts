// The server adapter of `Bun.serve` (ADR 0016), typed structurally: the SDK
// imports nothing from `bun`. Give `Bun.serve` its `fetch` and `websocket`.
//
// Relies on, per https://bun.com/docs/runtime/http/websockets (Bun 1.4.5):
// - `server.upgrade(request, { headers, data })`, which answers 101 with
//   `headers` added, returns false when it cannot, and leaves `fetch` to
//   resolve to `undefined`; `ws.data` is that `data`;
// - the `websocket` options `maxPayloadLength` (16 MB by default; beyond, Bun
//   closes with 1009), `perMessageDeflate` (true when the listener accepts
//   compression, else false: never negotiated),
//   `idleTimeout` (0: neither Bun's idle close nor its own pings, so that the
//   core alone keeps the connection alive), `sendPings`, `backpressureLimit`
//   (16 MB by default; beyond, `send` drops) and `closeOnBackpressureLimit`
//   (false: the core ends the connection itself);
// - the handlers `open`, `message` (a string for a text frame), `pong`, `close`
//   (code, reason), and `send` returning 0 when it dropped the frame, and -1
//   when it took it with backpressure, which says nothing of its writing.
// What the documentation does not say, and probes of Bun 1.4.5 showed
// (pinned by `websocket-bun-runtime.ts`):
// - with no Sec-WebSocket-Protocol in `headers`, the 101 echoes the first
//   subprotocol offered, which OCPP forbids (J16 §3.2, J201 §3.2, J21 §3.3);
//   an empty value writes no header at all;
// - Bun reads `maxPayloadLength` once, in `Bun.serve`;
// - `send` drops a frame only when `getBufferedAmount()` before it is beyond
//   `backpressureLimit`, never at it, and takes one frame of any size below
//   it; that count holds the frame headers and the pings (2 bytes for an
//   empty one), which `ping` drops beyond the limit as `send` does; Bun reads
//   `backpressureLimit` once, in `Bun.serve`; and the default
//   applies to an absent or undefined `backpressureLimit` (16,777,216 bytes,
//   to the byte), where 0 means none (a probe with a station that never
//   reads, #283);
// - beyond it, the `close` handler gets 1006 and "Received too big message",
//   and the station 1009, for a compressed message too once it inflates
//   beyond it, which reaches no `message` handler;
// - `perMessageDeflate: true` negotiates no context takeover either way, and
//   declines, without refusing the handshake, an offer it cannot honour;
// - `fetch` cannot drop a connection without an answer: a throw or
//   `Response.error()` both answer 500;
// - the URL `fetch` gets has its dot segments resolved, even percent-encoded
//   (`/ocpp/CP1/..` is `/ocpp/`), where `ws` gives the path as it was sent:
//   the identity of such a path differs between the two adapters;
// - the URL `fetch` gets is `https:` under `Bun.serve({ tls })` and `http:`
//   without, whatever the Host or X-Forwarded-Proto headers say (probe of Bun
//   1.4.5, 2026-11-27, a self-signed certificate on the loopback).
import { BASIC_CHALLENGE } from "../core/basic-auth.js";
import type { ServerAdapter, UpgradeRequest } from "../core/server.js";
import { relay } from "../core/socket.js";
import { parseProtocols } from "../core/subprotocol.js";
import type {
  AcceptedSocket,
  ConnectionInfo,
  FailureCode,
  Socket,
  SocketListener,
} from "../core/socket.js";

/** The part of a `Request` that the adapter reads. */
export interface BunRequest {
  readonly url: string;
  readonly headers: { get(name: string): string | null };
}

/** The part of the `Server` of `Bun.serve` that the adapter uses. */
export interface BunServer {
  upgrade(
    request: BunRequest,
    options: { readonly headers: Readonly<Record<string, string>>; readonly data: unknown },
  ): boolean;
  requestIP(request: BunRequest): { readonly address: string } | null;
}

/** The part of a `ServerWebSocket` of Bun that the adapter uses. */
export interface BunServerWebSocket {
  readonly data: unknown;
  readonly readyState: number;
  send(text: string): number;
  close(code?: number, reason?: string): void;
  ping(): unknown;
  terminate(): void;
  getBufferedAmount(): number;
}

/** The `websocket` options and handlers to give `Bun.serve`. */
export interface BunWebSocketHandler {
  /** The `maxFrameBytes` of the listener. @throws TypeError before it listens. */
  readonly maxPayloadLength: number;
  /** Whether the listener accepts compression. @throws TypeError before it listens. */
  readonly perMessageDeflate: boolean;
  /**
   * Above the listener's `maxBufferedBytes`, so that the core refuses a text
   * before Bun drops it. @throws TypeError before it listens.
   */
  readonly backpressureLimit: number;
  /** The core ends a connection beyond its bound itself. */
  readonly closeOnBackpressureLimit: false;
  readonly idleTimeout: 0;
  readonly sendPings: false;
  open(ws: BunServerWebSocket): void;
  message(ws: BunServerWebSocket, message: string | object): void;
  pong(ws: BunServerWebSocket): void;
  close(ws: BunServerWebSocket, code: number, reason: string): void;
}

/** A server adapter for `listenWebSocket` that `Bun.serve` takes too. */
export interface BunServerAdapter extends ServerAdapter {
  /**
   * The `fetch` of `Bun.serve`: it answers each request, 426 to one that is
   * not a WebSocket upgrade, and 503 while nothing listens. A host that serves
   * other requests calls it for the upgrades only.
   */
  fetch(request: BunRequest, server: BunServer): Promise<Response | undefined>;
  /** The `websocket` of `Bun.serve`, given once `listenWebSocket` listens. */
  readonly websocket: BunWebSocketHandler;
}

/** What Bun gives the `close` handler beyond `maxPayloadLength` (probe, Bun 1.4.5). */
export const TOO_BIG = "Received too big message";

/**
 * The reasons Bun gives the `close` handler, with 1006, when it failed the
 * connection over a frame it refused, each with the code it sent: exactly
 * those that the framing faults of #285 draw from Bun 1.5.0 (and 1.4.4, 1.4.5). An
 * allowlist, held to that matrix by `websocket-framing-faults.test.ts`, so that
 * a Bun that moves fails a test rather than a connection. Any other reason
 * fails no connection by name: its end stays 1006 and `network`. A 64-bit
 * length with its top bit set is {@link TOO_BIG}, which tells `oversized`.
 */
export const bunFailures: Readonly<Record<string, FailureCode>> = {
  "Received invalid opcode": 1002,
  "Received unexpected RSV1 bit": 1002,
  "Received unexpected RSV2 or RSV3 bit": 1002,
  "Received an incorrectly masked frame": 1002,
  "Received fragmented control frame": 1002,
  "Received too big control frame": 1002,
  "Received continuation frame outside a fragmented message": 1002,
  "Received new message inside a fragmented message": 1002,
  "Received invalid close payload": 1002,
  "Received invalid close code": 1002,
  "Received invalid UTF-8": 1007,
};

/** Bun's own `backpressureLimit`, when `listen` gives no bound (bun-v1.4.5 `serve.d.ts`). */
const BUN_BACKPRESSURE_LIMIT = 1024 * 1024 * 16;

/**
 * What `backpressureLimit` adds to the listener's bound. The core hands Bun a
 * text only while `getBufferedAmount()`, Bun's own count, is within the bound
 * before it (a text on a socket that holds nothing passes whatever its size),
 * and Bun drops a frame only when its count before it is beyond its limit
 * (probe above): no text the core hands over is dropped, even with no margin.
 * The margin is for what Bun counts that the core does not check, so that a
 * ping still passes after a text that took the count to the bound: that
 * text's header (10 bytes at most) and the pings (2 bytes each). A text on
 * an empty socket larger than the bound plus the margin takes the count past
 * the limit, where Bun drops the core's pings without a word (`ping` ignores
 * what Bun returns): with no text after it, such a connection ends at the
 * pong timeout, not at the bound. A bound of at most 2^31 - 1 plus the margin
 * stays within Bun's range, up to 2^32 - 1, and is never 0, which Bun takes
 * as no limit.
 */
const BACKPRESSURE_MARGIN = 1024;

/** One upgraded connection, until and after Bun opens its socket. */
interface Upgraded {
  readonly connection: ConnectionInfo;
  readonly done: (socket: AcceptedSocket | undefined) => void;
  /**
   * Whether Bun may have negotiated permessage-deflate: the listener accepts
   * it and the request offered it. Bun tells nothing of what it answered.
   */
  readonly mayDeflate: boolean;
  /** What tells the core, once the socket opened. */
  tell?: (event: (to: SocketListener) => void) => void;
}

/** The core socket of a Bun socket, which keeps its events until the core listens. */
function fromBun(ws: BunServerWebSocket, upgraded: Upgraded): AcceptedSocket {
  const { tell, listen } = relay();
  upgraded.tell = tell;
  const socket: Socket = {
    get readyState() {
      return ws.readyState;
    },
    get bufferedAmount() {
      return ws.getBufferedAmount();
    },
    send(text) {
      // -1 is a frame Bun took with backpressure, not one it wrote.
      if (ws.send(text) === 0) throw new Error("The socket dropped the frame");
    },
    close: (code, reason) => ws.close(code, reason),
    ping: () => void ws.ping(),
    terminate: () => ws.terminate(),
    listen,
    // None when nothing could be negotiated; else unknown, as Bun may decline an offer.
    ...(!upgraded.mayDeflate && { extensions: "" }),
  };
  return Object.assign(socket, { connection: upgraded.connection });
}

/**
 * Whether a `Sec-WebSocket-Extensions` value offers permessage-deflate: the
 * name of one of its elements, the parameters left unread (RFC 6455 §9.1).
 */
const offersDeflate = (header: string | null): boolean =>
  header !== null &&
  header
    .split(",")
    .some((element) => element.split(";")[0]?.trim().toLowerCase() === "permessage-deflate");

/** An answer that ends the connection: Bun cannot end one without answering. */
const answer = (status: number, headers: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { Connection: "close", ...headers } });

/**
 * The server adapter of `Bun.serve`. Call `listenWebSocket` with it before
 * `Bun.serve`, which reads `maxPayloadLength`, `perMessageDeflate` and
 * `backpressureLimit` once:
 *
 * ```ts
 * const server = bunServerAdapter();
 * const listener = listenWebSocket(csms, { server });
 * Bun.serve({ port, fetch: server.fetch, websocket: server.websocket });
 * ```
 */
export function bunServerAdapter(): BunServerAdapter {
  let upgrade: ((request: UpgradeRequest) => void) | undefined;
  let maxFrameBytes: number | undefined;
  let backpressureLimit = BUN_BACKPRESSURE_LIMIT;
  let compression = false;
  // Keyed by the `data` given to `server.upgrade`, which Bun hands back as `ws.data`.
  const upgrades = new WeakMap<object, Upgraded>();
  const tell = (ws: BunServerWebSocket, event: (to: SocketListener) => void): void => {
    const upgraded = typeof ws.data === "object" && ws.data !== null && upgrades.get(ws.data);
    if (upgraded) upgraded.tell?.(event);
  };

  const websocket: BunWebSocketHandler = {
    get maxPayloadLength() {
      if (maxFrameBytes === undefined) {
        throw new TypeError("Call listenWebSocket with the adapter before Bun.serve");
      }
      return maxFrameBytes;
    },
    get perMessageDeflate() {
      if (maxFrameBytes === undefined) {
        throw new TypeError("Call listenWebSocket with the adapter before Bun.serve");
      }
      return compression;
    },
    get backpressureLimit() {
      if (maxFrameBytes === undefined) {
        throw new TypeError("Call listenWebSocket with the adapter before Bun.serve");
      }
      return backpressureLimit;
    },
    closeOnBackpressureLimit: false,
    idleTimeout: 0,
    sendPings: false,
    open(ws) {
      const upgraded = typeof ws.data === "object" && ws.data !== null && upgrades.get(ws.data);
      if (upgraded) upgraded.done(fromBun(ws, upgraded));
    },
    message(ws, message) {
      if (typeof message === "string") tell(ws, (to) => to.text(message));
      else tell(ws, (to) => to.binary());
    },
    pong: (ws) => tell(ws, (to) => to.pong()),
    close(ws, code, reason) {
      if (code === 1006 && reason === TOO_BIG) tell(ws, (to) => to.oversized());
      else if (code === 1006 && Object.hasOwn(bunFailures, reason)) {
        const closing = bunFailures[reason];
        tell(ws, (to) => to.error(closing));
      }
      // Bun gives 1006 when no close frame came, and 1005 when it had no code.
      tell(ws, (to) => to.close(code, code !== 1006));
    },
  };

  return {
    listen(next, options) {
      upgrade = next;
      maxFrameBytes = options.maxFrameBytes;
      backpressureLimit =
        options.maxBufferedBytes === undefined
          ? BUN_BACKPRESSURE_LIMIT
          : options.maxBufferedBytes + BACKPRESSURE_MARGIN;
      compression = options.compression === true;
      return () => {
        upgrade = undefined;
        maxFrameBytes = undefined;
        backpressureLimit = BUN_BACKPRESSURE_LIMIT;
        compression = false;
      };
    },
    websocket,
    fetch(request, server) {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return Promise.resolve(answer(426, { Upgrade: "websocket" }));
      }
      if (upgrade === undefined) return Promise.resolve(answer(503));
      const given = upgrade;
      return new Promise((resolve) => {
        const url = new URL(request.url);
        const ip = server.requestIP(request);
        const connection: ConnectionInfo = Object.freeze({
          path: url.pathname + url.search,
          header: (name: string) => request.headers.get(name) ?? undefined,
          ...(ip !== null && { remoteAddress: ip.address }),
          // Bun serves TLS itself: the scheme of the URL is its own (probe above).
          secure: url.protocol === "https:",
          // Bun does not give the client certificate: profile 3 needs the `ws` adapter.
          peerCertificate: undefined,
        });
        // A boolean: the station's header is never kept.
        const mayDeflate =
          compression && offersDeflate(request.headers.get("sec-websocket-extensions"));
        let answered = false;
        const once = (): boolean => !answered && (answered = true);
        given({
          connection,
          protocols: parseProtocols(request.headers.get("sec-websocket-protocol")),
          accept(protocol, done) {
            if (!once()) return;
            const data = {};
            upgrades.set(data, { connection, done, mayDeflate });
            // An empty value, unlike none, makes Bun write no header (probe above).
            const headers = { "Sec-WebSocket-Protocol": protocol ?? "" };
            if (server.upgrade(request, { headers, data })) return resolve(undefined);
            resolve(answer(400));
            done(undefined);
          },
          refuse(status) {
            if (!once()) return;
            // A 401 carries its challenge, as the ws adapter writes it.
            resolve(answer(status, status === 401 ? { "WWW-Authenticate": BASIC_CHALLENGE } : {}));
          },
          // Implementation policy: the closest Bun allows to dropping it.
          abort() {
            if (once()) resolve(answer(503));
          },
        });
      });
    },
  };
}
