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
  /** What is told of each text held, by the timer that holds it. */
  const waiting = new Map<ReturnType<typeof setTimeout>, (error?: unknown) => void>();
  const take = (text: string, done: (error?: unknown) => void): void => {
    const timer = setTimeout(() => {
      waiting.delete(timer);
      release(text, done);
    }, ms);
    waiting.set(timer, done);
  };
  /** The connection ends: no text held can leave any more. Each is told once. */
  const drop = (): void => {
    for (const [timer, done] of waiting) {
      clearTimeout(timer);
      waiting.delete(timer);
      done(new NotTransmittedError("Closed while held"));
    }
  };
  const release = (text: string, done: (error?: unknown) => void): void => {
    if (socket.readyState !== 1) return done(new NotTransmittedError("Closed while held"));
    // A socket that tells when it wrote is bounded by `writeTimeoutMs`.
    if (socket.sendWithCompletion) return socket.sendWithCompletion(text, done);
    // As the SDK does: a socket that holds nothing takes one text whatever its size, so
    // `max` bounds what piles up, not one text.
    const held = socket.bufferedAmount ?? 0;
    if (held > 0 && held + new TextEncoder().encode(text).byteLength > max) {
      done(new NotTransmittedError("Too many bytes unsent"));
      // As the SDK ends such a connection. Without it, only this text fails.
      drop();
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
    // The SDK uses `sendWithCompletion`. For any other caller: held and bounded alike.
    send: (text) => take(text, () => {}),
    sendWithCompletion: take,
    close(code, reason) {
      drop();
      socket.close(code, reason);
    },
    ...(socket.ping && { ping: () => socket.ping?.() }),
    ...(socket.terminate && {
      terminate() {
        drop();
        socket.terminate?.();
      },
    }),
    listen: (listener) =>
      socket.listen({
        ...listener,
        close(code, clean) {
          drop();
          listener.close(code, clean);
        },
      }),
  };
}
