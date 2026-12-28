// Compiled by `check`, not run. A custom client adapter and a custom server
// adapter, written against the `/transports/websocket` entry point only.
import { createCsms, createStation } from "../src/index.js";
import { connectWebSocket, listenWebSocket } from "../src/transports/websocket/index.js";
import type {
  AcceptedSocket,
  ClientAdapter,
  ClientOutcome,
  ClientSocket,
  ConnectionInfo,
  ServerAdapter,
  Socket,
  SocketListener,
  UpgradeRequest,
} from "../src/transports/websocket/index.js";
import { offer16 } from "./session-peer.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

// The names are those the adapter signatures reach.
export type OpenDone = Expect<
  Equal<Parameters<Parameters<ClientAdapter["open"]>[3]>[0], ClientOutcome>
>;
export type Upgrade = Expect<
  Equal<Parameters<Parameters<ServerAdapter["listen"]>[0]>[0], UpgradeRequest>
>;
export type Accepted = Expect<
  Equal<Parameters<Parameters<UpgradeRequest["accept"]>[1]>[0], AcceptedSocket | undefined>
>;
export type Listened = Expect<Equal<Parameters<Socket["listen"]>[0], SocketListener>>;
export type Sockets = Expect<
  [ClientSocket, AcceptedSocket] extends [Socket, Socket] ? true : false
>;

// A socket over a host's object, relaying its events to the core's listener.
function hostSocket(): Socket {
  let listener: SocketListener | undefined;
  return {
    readyState: 1,
    send: () => undefined,
    close: (code) => listener?.close(code, true),
    listen: (next) => {
      listener = next;
    },
  };
}

// A client adapter that always opens, selecting `ocpp1.6`.
const client: ClientAdapter = {
  capabilities: { headers: true },
  open(_url, protocols, _limits, done) {
    const socket: ClientSocket = { ...hostSocket(), protocol: protocols[0] ?? "" };
    const outcome: ClientOutcome = { kind: "open", socket };
    done(outcome);
    return () => undefined;
  },
};
const station = createStation({ offers: [offer16] });
export const connecting = connectWebSocket(station, {
  url: "ws://h/ocpp",
  identity: "CP1",
  client,
});

// A server adapter that accepts every request with the first subprotocol.
const connection: ConnectionInfo = { path: "/ocpp/CP1", header: () => undefined };
const server: ServerAdapter = {
  listen(upgrade) {
    const request: UpgradeRequest = {
      connection,
      protocols: ["ocpp1.6"],
      accept: (_protocol, done) => {
        const accepted: AcceptedSocket = { ...hostSocket(), connection };
        done(accepted);
      },
      refuse: () => undefined,
      abort: () => undefined,
    };
    upgrade(request);
    return () => undefined;
  },
};
const csms = createCsms({ offers: [offer16] });
export const listening = listenWebSocket(csms, { server });

// The core hands an adapter the bound of the bytes a socket holds unsent.
export const bounded: ServerAdapter = {
  listen(_upgrade, options) {
    const bound: number | undefined = options.maxBufferedBytes;
    return () => void bound;
  },
};
export const boundedOptions: Parameters<ServerAdapter["listen"]>[1] = {
  maxFrameBytes: 1024,
  maxBufferedBytes: 4096,
};
export const unboundedOptions: Parameters<ServerAdapter["listen"]>[1] = { maxFrameBytes: 1024 };
export const wrongBound: Parameters<ServerAdapter["listen"]>[1] = {
  maxFrameBytes: 1024,
  // @ts-expect-error The bound is a number of bytes.
  maxBufferedBytes: "4 MiB",
};

// A client adapter gets the bound too, from `connectWebSocket` only: a caller of its own
// `open`, as the Lab, may give none.
type ClientLimits = Parameters<ClientAdapter["open"]>[2];
export const boundedClient: ClientAdapter = {
  open(_url, _protocols, { maxBufferedBytes }) {
    const bound: number | undefined = maxBufferedBytes;
    // @ts-expect-error The bound may be absent.
    const always: number = maxBufferedBytes;
    return () => void [bound, always];
  },
};
export const clientLimits: ClientLimits[] = [
  { maxFrameBytes: 1024, maxBufferedBytes: 4096 },
  { maxFrameBytes: 1024 },
];
// @ts-expect-error The bound is a number of bytes.
export const wrongClientBound: ClientLimits = { maxFrameBytes: 1024, maxBufferedBytes: "4 MiB" };

// What an adapter cannot hand the core.
// @ts-expect-error An open outcome carries its socket.
export const noSocket: ClientOutcome = { kind: "open" };
// @ts-expect-error The outcome kinds are those of the union.
export const closedOutcome: ClientOutcome = { kind: "closed" };
// @ts-expect-error A TLS failure names a reason of the union.
export const expired: ClientOutcome = { kind: "tls", reason: "expired" };
export const wrongOutcome: ClientAdapter = {
  open(_url, _protocols, _limits, done) {
    // @ts-expect-error `open` resolves a `ClientOutcome`, not a socket.
    done(hostSocket());
    return () => undefined;
  },
};
// @ts-expect-error A client socket tells the subprotocol the server selected.
export const noProtocol: ClientSocket = hostSocket();
// @ts-expect-error An accepted socket carries its connection.
export const noConnection: AcceptedSocket = hostSocket();
// @ts-expect-error An upgrade request can be refused.
export const notRefusable: UpgradeRequest = {
  connection,
  protocols: [],
  accept: () => undefined,
  abort: () => undefined,
};
// @ts-expect-error A socket listener handles a pong.
export const noPong: SocketListener = {
  text: () => undefined,
  binary: () => undefined,
  oversized: () => undefined,
  close: () => undefined,
  error: () => undefined,
};
// @ts-expect-error A socket can be listened to.
export const deaf: Socket = { readyState: 1, send: () => undefined, close: () => undefined };
