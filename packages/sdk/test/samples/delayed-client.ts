import { NotTransmittedError } from "../../src/rpc/index.js";
import type { ClientAdapter, ClientSocket } from "../../src/transports/websocket/index.js";

/** Holds each text `ms` milliseconds before `inner` sends it. */
export function delayed(inner: ClientAdapter, ms: number): ClientAdapter {
  return {
    ...inner,
    open: (url, protocols, limits, done, options) =>
      inner.open(
        url,
        protocols,
        limits,
        (outcome) =>
          done(
            outcome.kind === "open"
              ? { kind: "open", socket: hold(outcome.socket, ms, limits.maxBufferedBytes) }
              : outcome,
          ),
        options,
      ),
  };
}

function hold(socket: ClientSocket, ms: number, max = Number.POSITIVE_INFINITY): ClientSocket {
  const release = (text: string, done: (error?: unknown) => void): void => {
    if (socket.readyState !== 1) return done(new NotTransmittedError("Closed while held"));
    // A socket that tells when it wrote is bounded by `writeTimeoutMs`.
    if (socket.sendWithCompletion) return socket.sendWithCompletion(text, done);
    const held = socket.bufferedAmount ?? 0;
    if (held > 0 && held + new TextEncoder().encode(text).byteLength > max) {
      done(new NotTransmittedError("Too many bytes unsent"));
      // As the SDK ends such a connection. Without it, only this text fails.
      if (socket.terminate) socket.terminate();
      else socket.close(1001);
      return;
    }
    try {
      socket.send(text);
    } catch (error) {
      return done(error);
    }
    done();
  };
  return {
    get readyState() {
      return socket.readyState;
    },
    protocol: socket.protocol,
    ...(socket.extensions !== undefined && { extensions: socket.extensions }),
    send: (text) => socket.send(text),
    sendWithCompletion: (text, done) => void setTimeout(() => release(text, done), ms),
    close: (code, reason) => socket.close(code, reason),
    ...(socket.ping && { ping: () => socket.ping?.() }),
    ...(socket.terminate && { terminate: () => socket.terminate?.() }),
    listen: (listener) => socket.listen(listener),
  };
}
