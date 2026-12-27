// From a WebSocket to the `Transport` of a session (ADR 0016). The limits, the
// close codes and the keepalive are implementation policy: OCPP names no close
// code and no transport size limit (J16, J201, J21: none found), and gives no
// default ping interval (J16 §7, J201 §8.4); no pong timeout was found
// (unverified). RFC 6455 was not consulted.
import type { Initiator, LimitBound } from "../../../rpc/events.js";
import type { HandshakeFailure } from "../../../rpc/handshake.js";
import { NotTransmittedError } from "../../../rpc/ports.js";
import type { Scheduler, Transport, TransportListener } from "../../../rpc/ports.js";
import type { Socket } from "./socket.js";

/** The limits of a connection. */
export interface SocketLimits {
  /** The most UTF-8 bytes a text received may have: 1 MiB by default. Beyond, close 1009. */
  readonly maxFrameBytes?: number;
  /**
   * Milliseconds between two pings, 30,000 by default; 0 disables them, as a
   * `WebSocketPingInterval` of 0 does (J16 §7, J201 §8.4). A socket without
   * `ping` has no keepalive.
   */
  readonly pingIntervalMs?: number;
  /** Milliseconds to wait for a pong before dropping the connection: 10,000 by default. */
  readonly pongTimeoutMs?: number;
  /**
   * Milliseconds a write may stay pending, 30,000 by default. Beyond, a `limit`
   * event names the bound `write` and the connection is terminated without a
   * close frame (the peer sees 1006). Only a socket that tells when it wrote
   * (`sendWithCompletion`, the `ws` adapter) is bounded so.
   */
  readonly writeTimeoutMs?: number;
  /**
   * The most UTF-8 bytes a socket that does not tell when it wrote may hold
   * unsent, as it reports them in `bufferedAmount`: 4 MiB by default. A text
   * that would take them beyond is not handed over: a `limit` event names
   * the bound `write` and the connection ends as at `writeTimeoutMs`. A
   * socket that holds none takes one text whatever its size. A socket with
   * `sendWithCompletion`, bounded by `writeTimeoutMs`, or that reports no
   * `bufferedAmount`, is not bounded so. A bound of what this SDK lets pile
   * up, not of the memory of the runtime.
   */
  readonly maxBufferedBytes?: number;
}

/** How a connection ended. */
export interface SocketEnd {
  /** The close code: ours when we closed it, else the one received. */
  readonly code: number;
  /** Whether the peer's close frame was received. */
  readonly clean: boolean;
  readonly initiator: Initiator;
}

/**
 * Why this side ended a connection. `protocol`: its runtime failed the
 * connection over a frame it refused (RFC 6455 §7.1.7), and sent the code.
 */
type Ours = "local" | "limit" | "pong-timeout" | "protocol";

/** A limit that closed a connection: those of a `limit` event that refuse no handshake. */
type FrameBound = Exclude<
  LimitBound,
  Extract<HandshakeFailure, { readonly kind: "limit" }>["bound"]
>;

const OPEN = 1;
/** The most UTF-8 bytes a text received may have, when `maxFrameBytes` is not given. */
export const DEFAULT_MAX_FRAME_BYTES = 1_048_576;
/** The most bytes a socket may hold unsent, when `maxBufferedBytes` is not given. */
export const DEFAULT_MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
const defaults = {
  maxFrameBytes: DEFAULT_MAX_FRAME_BYTES,
  pingIntervalMs: 30_000,
  pongTimeoutMs: 10_000,
  writeTimeoutMs: 30_000,
  maxBufferedBytes: DEFAULT_MAX_BUFFERED_BYTES,
};
const codes = {
  local: 1000,
  "frame-bytes": 1009,
  "binary-frame": 1003,
  write: 1006,
  dropped: 1006,
};

/**
 * The bound of a closing handshake that this side started, which the wait of
 * a listener for a replaced duplicate takes too: after `ms`, `terminate` drops
 * what has not ended, and `stuck` is called when it could not.
 *
 * @returns Cancels it.
 */
export function boundClose(
  scheduler: Scheduler,
  ms: number,
  terminate: () => boolean,
  stuck: () => void,
): () => void {
  return scheduler.schedule(ms, () => {
    if (!terminate()) stuck();
  });
}

/**
 * Which side ended a connection: ours when we closed it, the transport's
 * runtime included (`protocol`, which is `local`), the network when the pong
 * did not come, else the peer when its close frame came, the network when not.
 */
export function initiatorOf(ours: Ours | undefined, clean: boolean): Initiator {
  if (ours === "local" || ours === "limit") return ours;
  if (ours === "protocol") return "local";
  if (ours === "pong-timeout") return "network";
  return clean ? "peer" : "network";
}

/** Whether `text` has more than `max` bytes in UTF-8. */
function exceeds(text: string, max: number): boolean {
  if (text.length * 3 <= max) return false;
  return utf8Length(text, max) > max;
}

/**
 * The bytes of `text` in UTF-8, or, once it has more than `max`, a number
 * above `max`, counted no further.
 */
export function utf8Length(text: string, max = Number.POSITIVE_INFINITY): number {
  // A UTF-16 unit takes 1 to 3 bytes, and a surrogate pair 4.
  if (text.length > max) return text.length;
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit < 0xdc00 && index + 1 < text.length) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
    if (bytes > max) return bytes;
  }
  return bytes;
}

/**
 * The `Transport` of `socket`. What arrives before `subscribe` is kept, and
 * every call of the listener comes from a microtask: never during `subscribe`.
 * Texts received before the end are delivered before it, then `ended` is told
 * once, after the listener. Nothing of the runtime reaches what it produces: no
 * error message, header or URL.
 *
 * A write resolves once the socket took the text, or wrote it when it tells. It
 * rejects with a `NotTransmittedError` when the socket is not open, has started
 * to close or throws on `send`, or, when it does not tell when it wrote, holds
 * bytes unsent that the text would take beyond `maxBufferedBytes`, which ends
 * the connection, or tells with a `NotTransmittedError` that it did not send
 * it, and with another error, outcome unknown, when
 * the socket tells that the write failed otherwise, or has not told it wrote the text
 * within `writeTimeoutMs`, which ends the connection, or when the connection
 * ends before it told. Nothing is sent again.
 */
export function bridgeSocket(
  socket: Socket,
  options: {
    readonly scheduler: Scheduler;
    readonly limits?: SocketLimits;
    /** Told when a limit closes the connection, before it ends. */
    readonly limit?: (bound: FrameBound) => void;
    /** Told the end before the listener is: a session reads its initiator then. */
    readonly closing?: (end: SocketEnd) => void;
    /** Told once the listener was told the end. */
    readonly ended?: (end: SocketEnd) => void;
    /**
     * Milliseconds a closing handshake this side started may take before the
     * socket is terminated or, without `terminate`, the connection ended here
     * (1006, not clean, and the initiator of the close): none by default. It
     * bounds every close of this side: a local one (initiator `local`), the
     * 1009 or 1003 of a limit (`limit`), and the 1001 close that stands in
     * for `terminate` when no pong came (`network`) or a write did not end
     * (`limit`).
     */
    readonly closeBoundMs?: number;
  },
): Transport & {
  close(code?: number): void;
  /** Pings every `ms` from now on, 0 for never. Nothing once the connection closes. */
  setPingInterval(ms: number): void;
  /** Drops the texts received that the listener was not given: it is only told the end. */
  discard(): void;
} {
  const { scheduler } = options;
  const limits = { ...defaults, ...options.limits };
  const frames: string[] = [];
  let listener: TransportListener | undefined;
  let ours: { readonly why: Ours; readonly code: number } | undefined;
  let end: SocketEnd | undefined;
  let toldEnd = false;
  /** Cancels the wait for a pong, while one is awaited. */
  let awaiting: (() => void) | undefined;
  const stopAwaiting = (): void => {
    awaiting?.();
    awaiting = undefined;
  };
  const timers = new Set<() => void>();

  // What it returns forgets the timer too: a timer canceled before it fires
  // (a write that ended, a pong that came) is not kept until the end.
  const later = (ms: number, task: () => void): (() => void) => {
    const stop = scheduler.schedule(ms, () => {
      timers.delete(stop);
      task();
    });
    timers.add(stop);
    return () => {
      timers.delete(stop);
      stop();
    };
  };
  const stopTimers = (): void => {
    for (const cancel of timers) cancel();
    timers.clear();
  };

  // One call per microtask, as the memory link: a listener that throws holds nothing back.
  const wake = (): void =>
    queueMicrotask(() => {
      if (listener === undefined) return;
      const raw = frames.shift();
      if (raw !== undefined) return listener.message(raw);
      if (end === undefined || toldEnd) return;
      toldEnd = true;
      const { closing, ended } = options;
      try {
        closing?.(end);
        listener.closed(undefined);
      } finally {
        ended?.(end);
      }
    });

  /** Settles each write pending, until it has. */
  const pending = new Set<(error?: Error) => void>();

  /**
   * Ends the connection: its timers stop, and a write still pending, which
   * the socket may have written in part, settles with its outcome unknown.
   */
  const endWith = (ended: SocketEnd): void => {
    stopTimers();
    end = Object.freeze(ended);
    const error = new Error("The connection ended before the WebSocket wrote the text");
    // Each removes itself: a set visits what remains.
    for (const settle of pending) settle(error);
    wake();
  };

  // Without a close frame when the peer does not answer or does not read: a
  // socket without `terminate` is closed, with 1001 (1006 is never sent), and
  // ended here after `closeBoundMs`, with 1006 and the initiator of `why`.
  const closeBy = (why: Ours, code: number, abrupt = why === "pong-timeout"): void => {
    if (ours !== undefined || end !== undefined) return;
    ours = { why, code };
    stopTimers();
    if (abrupt && socket.terminate) {
      socket.terminate();
      return;
    }
    const { closeBoundMs } = options;
    if (closeBoundMs !== undefined) {
      // Canceled with the other timers once the socket has closed, so armed
      // before `close`, within which a runtime may tell it. A socket without
      // `terminate` (a WHATWG `WebSocket`) is ended here: what its runtime
      // tells afterwards is ignored.
      const terminate = (): boolean => {
        socket.terminate?.();
        return socket.terminate !== undefined;
      };
      timers.add(boundClose(scheduler, closeBoundMs, terminate, () => abandon(why)));
    }
    // The runtime has sent its close frame: the close is only bounded.
    if (why !== "protocol") socket.close(abrupt ? 1001 : code);
  };
  /**
   * Ends the connection without the runtime, which may keep the socket until
   * it gives up: 1006, not clean, and the initiator of `why`.
   */
  const abandon = (why: Ours): void => {
    if (end !== undefined) return;
    endWith({ code: codes.dropped, clean: false, initiator: initiatorOf(why, false) });
  };
  const refuse = (bound: FrameBound): void => {
    if (ours !== undefined || end !== undefined) return;
    options.limit?.(bound);
    closeBy("limit", codes[bound], bound === "write");
    if (bound !== "write") return;
    // Outcome unknown: the socket may have written part of the text.
    const error = new Error("The WebSocket did not write the text in time");
    // Each removes itself: a set visits what remains.
    for (const settle of pending) settle(error);
  };

  socket.listen({
    text(data) {
      if (ours !== undefined || end !== undefined) return;
      if (exceeds(data, limits.maxFrameBytes)) return refuse("frame-bytes");
      frames.push(data);
      wake();
    },
    binary: () => refuse("binary-frame"),
    oversized: () => refuse("frame-bytes"),
    close(code, clean) {
      if (end !== undefined) return;
      endWith({ code: ours?.code ?? code, clean, initiator: initiatorOf(ours?.why, clean) });
    },
    // The close that follows tells the end: what the runtime says is not kept,
    // only the code it closes with when it failed the connection over a frame.
    error: (closing) => {
      if (closing !== undefined) closeBy("protocol", closing);
    },
    pong: stopAwaiting,
  });

  const ping = socket.ping?.bind(socket);
  /** Cancels the next ping. */
  let stopPings: (() => void) | undefined;
  const setPingInterval = (ms: number): void => {
    stopPings?.();
    stopPings = undefined;
    if (ping === undefined || ms === 0 || ours !== undefined || end !== undefined) return;
    const tick = (): void => {
      stopPings = later(ms, tick);
      // Before `ping`, within which a socket may tell the pong, or its close.
      const first = awaiting === undefined;
      awaiting ??= later(limits.pongTimeoutMs, () => {
        awaiting = undefined;
        closeBy("pong-timeout", codes.dropped);
      });
      try {
        ping();
      } catch {
        // The end of the connection follows. No pong answers a ping not sent,
        // but one sent before still waits for its own.
        if (first) stopAwaiting();
      }
    };
    stopPings = later(ms, tick);
  };
  setPingInterval(limits.pingIntervalMs);

  const notTransmitted = (): NotTransmittedError =>
    new NotTransmittedError("The WebSocket is not open");
  // The socket proved the text did not leave; its own error is not kept.
  const notSent = (): NotTransmittedError =>
    new NotTransmittedError("The WebSocket did not send the text");

  /**
   * Whether `raw` would take the bytes the socket holds unsent beyond
   * `maxBufferedBytes`. A socket that holds none, or does not tell, takes it.
   */
  const overflows = (raw: string): boolean => {
    const held = socket.bufferedAmount;
    if (held === undefined || !(held > 0)) return false;
    const room = limits.maxBufferedBytes - held;
    // Counted up to one byte beyond the room, no further.
    return room < 0 || utf8Length(raw, room) > room;
  };

  return Object.freeze({
    write(raw: string): Promise<void> {
      if (ours !== undefined || end !== undefined || socket.readyState !== OPEN) {
        return Promise.reject(notTransmitted());
      }
      return new Promise<void>((resolve, reject) => {
        const send = socket.sendWithCompletion?.bind(socket);
        if (send === undefined) {
          if (overflows(raw)) {
            refuse("write");
            reject(new NotTransmittedError("The WebSocket holds too many bytes unsent"));
            return;
          }
          try {
            socket.send(raw);
            resolve();
          } catch {
            reject(notTransmitted());
          }
          return;
        }
        const settle = (error?: Error): void => {
          if (!pending.delete(settle)) return;
          cancel();
          if (error === undefined) resolve();
          else reject(error);
        };
        pending.add(settle);
        const cancel = later(limits.writeTimeoutMs, () => refuse("write"));
        try {
          send(raw, (error) => {
            if (error === undefined || error === null) settle();
            else if (error instanceof NotTransmittedError) settle(notSent());
            else settle(new Error("The WebSocket failed to write the text"));
          });
        } catch {
          settle(notTransmitted());
        }
      });
    },
    subscribe(next: TransportListener) {
      listener = next;
      // The frames kept so far, then the end. A call too many finds nothing to tell.
      for (let calls = frames.length + (end ? 1 : 0); calls > 0; calls -= 1) wake();
    },
    close: (code: number = codes.local) => closeBy("local", code),
    setPingInterval,
    discard: () => void frames.splice(0),
  });
}
