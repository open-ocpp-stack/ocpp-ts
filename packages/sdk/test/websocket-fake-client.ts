// Fake client adapters and sockets for the WebSocket connector tests: the test
// settles each handshake, and the socket's peer answers a close.
import { createStation } from "../src/index.js";
import type { EndpointEvent } from "../src/index.js";
import { endpointInternals } from "../src/rpc/endpoint.js";
import type { IdGenerator, Scheduler } from "../src/rpc/ports.js";
import { createVirtualTime } from "../src/testing/index.js";
import { connectWebSocket } from "../src/transports/websocket/connect.js";
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ServerAdapter, UpgradeRequest } from "../src/transports/websocket/core/server.js";
import { relay } from "../src/transports/websocket/core/socket.js";
import type {
  AcceptedSocket,
  ClientSocket,
  ConnectionInfo,
  SocketListener,
} from "../src/transports/websocket/core/socket.js";
import { offer16 } from "./session-peer.js";

/** A handshake the fake client started. */
interface Opened {
  readonly url: string;
  readonly protocols: readonly string[];
  readonly done: (outcome: ClientOutcome) => void;
  aborted: boolean;
}

/** An adapter whose handshakes a test settles. */
export function fakeClient() {
  const opened: Opened[] = [];
  const client: ClientAdapter = {
    open(url, protocols, _limits, done) {
      const entry: Opened = { url, protocols, done, aborted: false };
      opened.push(entry);
      return () => void (entry.aborted = true);
    },
  };
  return { client, opened };
}

/**
 * A socket the server opened with `protocol`, whose peer sent `first` with its answer to
 * the handshake; the peer answers a close, or ends it.
 */
export function clientSocket(protocol = "ocpp1.6", first: readonly string[] = []) {
  let peer: SocketListener | undefined;
  const closes: number[] = [];
  const socket: ClientSocket = {
    readyState: 1,
    protocol,
    send: () => {},
    close(code) {
      closes.push(code);
      queueMicrotask(() => peer?.close(code, true));
    },
    listen(listener) {
      peer = listener;
      for (const text of first) listener.text(text);
    },
  };
  return { socket, closes, ends: (code: number, clean: boolean) => peer?.close(code, clean) };
}

/**
 * A client adapter wired to a server adapter in memory. A handshake the client
 * opens reaches the listener on the next microtask, and the listener's answer
 * settles it: refused with its status, aborted as a network failure, or
 * accepted, which pairs two sockets. What one side sends or closes reaches
 * the other side on a later microtask, and a ping its pong, so a test on
 * virtual time only flushes it. `drop(path)` ends the open pairs whose path
 * starts with `path` (all by default) on both sides, unclean with 1006, as a
 * lost network would.
 */
export function memoryWire() {
  let upgrade: ((request: UpgradeRequest) => void) | undefined;
  const server: ServerAdapter = {
    listen(next) {
      upgrade = next;
      return () => void (upgrade = undefined);
    },
  };
  const open = new Map<() => void, string>();
  const pair = (path: string, connection: ConnectionInfo, protocol: string) => {
    const sides = [relay(), relay()] as const;
    let closed = false;
    const end = (code: number, clean: boolean): void => {
      if (closed) return;
      closed = true;
      open.delete(drop);
      queueMicrotask(() => {
        for (const side of sides) side.tell((to) => to.close(code, clean));
      });
    };
    const drop = () => end(1006, false);
    open.set(drop, path);
    const socket = (own: 0 | 1) => ({
      get readyState() {
        return closed ? 3 : 1;
      },
      send(text: string) {
        if (!closed) queueMicrotask(() => sides[1 - own]?.tell((to) => to.text(text)));
      },
      close: (code: number) => end(code, true),
      terminate: () => end(1006, false),
      // Answered at once by the other side.
      ping() {
        if (!closed) queueMicrotask(() => sides[own].tell((to) => to.pong()));
      },
      listen: sides[own].listen,
    });
    return {
      accepted: { ...socket(0), connection } satisfies AcceptedSocket,
      client: { ...socket(1), protocol } satisfies ClientSocket,
    };
  };
  const client: ClientAdapter = {
    open(url, protocols, _limits, done) {
      let settled = false;
      const settle = (outcome: ClientOutcome): void => {
        if (settled) return;
        settled = true;
        done(outcome);
      };
      const { pathname: path } = new URL(url);
      const connection: ConnectionInfo = { path, header: () => undefined };
      queueMicrotask(() => {
        if (settled) return;
        if (upgrade === undefined) return settle({ kind: "network" });
        upgrade({
          connection,
          protocols,
          accept(protocol, next) {
            if (settled) return next(undefined);
            const made = pair(path, connection, protocol ?? "");
            next(made.accepted);
            settle(
              protocol === undefined
                ? { kind: "upgraded", selected: undefined }
                : { kind: "open", socket: made.client },
            );
          },
          refuse: (status) => settle({ kind: "http-status", status }),
          abort: () => settle({ kind: "network" }),
        });
      });
      return () => void (settled = true);
    },
  };
  const drop = (path = "/"): void => {
    for (const [end, at] of Array.from(open)) if (at.startsWith(path)) end();
  };
  return { client, server, drop };
}

/**
 * A 1.6 station on virtual time, whose `connect` makes a connector of CP1
 * over {@link fakeClient} that reconnects after the delays of `backoff`
 * (attempt × 1 s by default). `open(index)` opens handshake `index` with a
 * new {@link clientSocket}; `told` keeps every event of the station.
 */
export function reconnectingConnector(
  options: {
    readonly backoff?: (attempt: number) => number;
    readonly ids?: IdGenerator;
    /** In place of that of the virtual time, given that one. */
    readonly scheduler?: (scheduler: Scheduler) => Scheduler;
    readonly onSession?: (
      session: unknown,
      connection: { readonly connectionId: string },
    ) => unknown;
    /** What the peer sends on each connection with its answer to the handshake. */
    readonly first?: readonly string[];
  } = {},
) {
  const time = createVirtualTime();
  const { backoff = (attempt: number) => attempt * 1000, ids, onSession } = options;
  const station = createStation({
    offers: [offer16],
    ...time,
    ...(ids !== undefined && { ids }),
    ...(options.scheduler !== undefined && { scheduler: options.scheduler(time.scheduler) }),
  });
  const told: EndpointEvent[] = [];
  endpointInternals(station, "station").events.on((event) => told.push(event));
  const { client, opened } = fakeClient();
  const connect = () =>
    connectWebSocket(station, {
      url: "ws://h",
      identity: "CP1",
      client,
      reconnect: { backoff },
      ...(onSession !== undefined && { onSession: onSession as never }),
    });
  /** Opens the handshake `index` with a new socket. */
  const open = (index: number) => {
    const made = clientSocket(undefined, options.first);
    opened[index]?.done({ kind: "open", socket: made.socket });
    return made;
  };
  const flush = () => time.advance(0);
  const scheduled = () => told.filter(({ type }) => type === "reconnect-scheduled");
  const opens = () =>
    told.flatMap((event) => (event.type === "connection-opened" ? [event.connectionId] : []));
  return { station, time, told, opened, connect, open, flush, scheduled, opens };
}

/** A {@link reconnectingConnector} whose first connection opened. */
export async function connectedConnector(
  options: Parameters<typeof reconnectingConnector>[0] = {},
) {
  const context = reconnectingConnector(options);
  const connecting = context.connect();
  const socket = context.open(0);
  const result = await connecting;
  if (!result.ok) throw new Error("Not connected");
  return { ...context, connection: result.value, socket };
}
