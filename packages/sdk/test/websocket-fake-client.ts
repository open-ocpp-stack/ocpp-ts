// Fake client adapters and sockets for the WebSocket connector tests: the test
// settles each handshake, and the socket's peer answers a close.
import type { ClientAdapter, ClientOutcome } from "../src/transports/websocket/core/client.js";
import type { ClientSocket, SocketListener } from "../src/transports/websocket/core/socket.js";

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

/** A socket the server opened with `protocol`; its peer answers a close, or ends it. */
export function clientSocket(protocol = "ocpp1.6") {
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
    listen: (listener) => void (peer = listener),
  };
  return { socket, closes, ends: (code: number, clean: boolean) => peer?.close(code, clean) };
}
