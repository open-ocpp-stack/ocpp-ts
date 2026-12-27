// The client adapter of the WHATWG `WebSocket` of the runtime (ADR 0016):
// browsers, Node 22 and later, Bun. Typed structurally. What the standard
// leaves out, and so this adapter cannot do (run C documents the matrix):
// - `permessage-deflate` cannot be refused: the runtime may offer it;
// - a refused upgrade tells no HTTP status, so it is `network`, as is a server
//   that selects a subprotocol not offered, which the runtime fails itself;
// - a message is buffered whole before it is delivered: only the bridge's own
//   check of `maxFrameBytes` bounds it, after the runtime read it;
// - no ping, so no keepalive, and no `terminate`, but on Bun, whose `WebSocket`
//   has `ping`, a `pong` event and `terminate`, which tells `close` at once with
//   1006 (probed on Bun 1.5.0, 2026-12, against a raw TCP peer);
// - no completion of a write, and no close code but 1000 and 3000–4999: another
//   code closes with none;
// - headers: the `WebSocket` of Node 22 and later (undici) and that of Bun take
//   `{ protocols, headers }` (probed on Node 26.13.1 and Bun 1.4.5, 2026-11, with
//   an `Authorization` header that reached a loopback server); a browser takes
//   none (not probed), nor does any runtime this adapter cannot tell apart;
// - client TLS options: the `WebSocket` of Node takes none (ADR 0016), so it
//   cannot pin trust anchors or present a client certificate; that of Bun takes
//   `{ tls: { ca, cert, key, servername } }` (probed on Bun 1.4.5, 2026-11,
//   over a loopback HTTPS server: a server certificate of another CA, or for
//   another host name, was refused with the CA given and accepted with the
//   servername given; the client certificate reached a server requiring it;
//   a server offering TLS 1.1 at most was refused). Bun takes
//   `NODE_TLS_REJECT_UNAUTHORIZED` too, unless `tls.rejectUnauthorized` is
//   `true`, which this adapter always gives (probed on Bun 1.4.5, 2026-11,
//   with the variable "0": a server certificate of an unknown CA completed the
//   TLS handshake without the option, and was refused with it). Node's cannot
//   be told to verify: `connectWebSocket` refuses profiles 2 and 3 over it
//   while the variable is "0". A TLS failure is `network` here, as the WHATWG
//   error event carries no code.
import type { ClientAdapter, ClientOutcome, ClientTlsOptions } from "../core/client.js";
import { relay } from "../core/socket.js";
import type { ClientSocket } from "../core/socket.js";

/** The part of a WHATWG `WebSocket` that the adapter uses. */
interface WhatwgSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  readonly protocol: string;
  /**
   * The `Sec-WebSocket-Extensions` value the runtime received, `""` before
   * open and when none: the whole value on undici and Bun, parameters
   * included (probed on Node 26.13.1, 2026-12, against a `ws` server).
   * Missing on a runtime without it.
   */
  readonly extensions?: unknown;
  binaryType: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(
    type: "close",
    listener: (event: { readonly code: number; readonly wasClean: boolean }) => void,
  ): void;
}

/** What the `WebSocket` of Bun has besides. */
interface BunSocket extends WhatwgSocket {
  ping(): void;
  terminate(): void;
  addEventListener: WhatwgSocket["addEventListener"] &
    ((type: "pong", listener: () => void) => void);
}

/** The WHATWG `WebSocket` class, with the options of undici and Bun. */
interface WhatwgSocketClass {
  new (
    url: string,
    protocols:
      | string[]
      | {
          readonly protocols: string[];
          readonly headers?: Record<string, string>;
          readonly tls?: ClientTlsOptions & { readonly rejectUnauthorized: true };
        },
  ): WhatwgSocket;
}

/** The globals that tell the runtimes apart, read without importing any. */
interface RuntimeScope {
  readonly Bun?: unknown;
  readonly Deno?: unknown;
  readonly process?: { readonly versions?: { readonly node?: unknown } };
}

/**
 * Whether the global `WebSocket` of `scope` takes headers: on Bun, and on
 * Node 22 and later. Anything else, Deno and browsers included, is refused:
 * not probed.
 */
export function globalTakesHeaders(scope: RuntimeScope): boolean {
  if (scope.Bun !== undefined) return true;
  if (scope.Deno !== undefined) return false;
  const node = scope.process?.versions?.node;
  if (typeof node !== "string") return false;
  const major = Number(/^(\d+)\./.exec(node)?.[1]);
  return major >= 22;
}

/**
 * Whether the global `WebSocket` of `scope` honours client TLS options: on
 * Bun alone. Node's takes none; anything else is not probed.
 */
export function globalTakesTls(scope: RuntimeScope): boolean {
  return scope.Bun !== undefined;
}

/** Whether a WHATWG `WebSocket` lets a script close with `code`. */
const closable = (code: number): boolean => code === 1000 || (code >= 3000 && code <= 4999);

/**
 * What `ws` has beyond the WHATWG interface, on Bun alone. Each is read apart:
 * another class may have taken the place of Bun's own, with one of them only.
 */
function bunMethods(
  ws: WhatwgSocket,
  scope: RuntimeScope,
): Pick<ClientSocket, "ping" | "terminate"> {
  if (scope.Bun === undefined) return {};
  const { ping, terminate } = ws as Partial<BunSocket>;
  return {
    ...(typeof ping === "function" && { ping: () => ping.call(ws) }),
    ...(typeof terminate === "function" && { terminate: () => terminate.call(ws) }),
  };
}

/** The core socket of a WHATWG `WebSocket`, which keeps its events until the core listens. */
function fromWhatwg(ws: WhatwgSocket, scope: RuntimeScope): ClientSocket {
  const { tell, listen } = relay();
  // Never a Blob, which would be read asynchronously: a binary frame is refused unread.
  ws.binaryType = "arraybuffer";
  ws.addEventListener("message", ({ data }) => {
    if (typeof data === "string") tell((to) => to.text(data));
    else tell((to) => to.binary());
  });
  ws.addEventListener("close", ({ code, wasClean }) => tell((to) => to.close(code, wasClean)));
  ws.addEventListener("error", () => tell((to) => to.error()));
  const socket: ClientSocket = {
    get readyState() {
      return ws.readyState;
    },
    get bufferedAmount() {
      return ws.bufferedAmount;
    },
    get protocol() {
      return ws.protocol;
    },
    send: (text) => ws.send(text),
    close: (code, reason) => (closable(code) ? ws.close(code, reason) : ws.close()),
    listen,
  };
  const methods = bunMethods(ws, scope);
  if (methods.ping) (ws as BunSocket).addEventListener("pong", () => tell((to) => to.pong()));
  return Object.assign(socket, methods);
}

/**
 * The client adapter of `globalThis.WebSocket`, read when called.
 *
 * @throws TypeError when the runtime has no global `WebSocket`.
 */
export function globalClient(): ClientAdapter {
  const WebSocket = (globalThis as { readonly WebSocket?: WhatwgSocketClass }).WebSocket;
  if (typeof WebSocket !== "function") {
    throw new TypeError("The runtime has no global WebSocket: give connectWebSocket a client");
  }
  const scope = globalThis as RuntimeScope;
  const tls = globalTakesTls(scope);
  return {
    capabilities: {
      headers: globalTakesHeaders(scope),
      ...(tls ? { tls: true } : {}),
    },
    open(url, protocols, _limits, done, options) {
      let finished = false;
      const once = (outcome: ClientOutcome): void => {
        if (finished) return;
        finished = true;
        done(outcome);
      };
      let ws: WhatwgSocket;
      try {
        ws =
          options?.headers === undefined && !tls
            ? new WebSocket(url, [...protocols])
            : new WebSocket(url, {
                protocols: [...protocols],
                ...(options?.headers === undefined ? {} : { headers: { ...options.headers } }),
                // Last, and always: Bun otherwise takes it from NODE_TLS_REJECT_UNAUTHORIZED.
                ...(tls ? { tls: { ...options?.tls, rejectUnauthorized: true } } : {}),
              });
      } catch {
        // What the runtime says of the URL is not kept.
        queueMicrotask(() => once({ kind: "network" }));
        return () => void (finished = true);
      }
      const socket = fromWhatwg(ws, scope);
      ws.addEventListener("open", () => {
        // Read once open, as before it is "": without it, the core reports unknown.
        const { extensions } = ws;
        if (typeof extensions === "string") Object.assign(socket, { extensions });
        once({ kind: "open", socket });
      });
      ws.addEventListener("close", () => once({ kind: "network" }));
      return () => {
        finished = true;
        ws.close();
      };
    },
  };
}
