// A Lab connection over one socket: raw text in both directions, captured,
// with explicit matching. No session, validator, history or pending CALL of an
// endpoint is reachable from here (#32).
import type { Result } from "../model/index.js";
import type { Clock, IdGenerator, Scheduler } from "../rpc/ports.js";
import type { Socket } from "../transports/websocket/core/socket.js";

/**
 * What a text frame holds, read leniently: the members of a JSON array where an
 * OCPP-J frame has them, each only when it has the expected type. A text that
 * is no JSON array has none.
 */
export interface LabMessage {
  /** The first member, whatever it is. */
  readonly messageType: unknown;
  /** The second member, when it is a string. */
  readonly messageId?: string;
  /** The third member of a CALL (2) or a SEND (6), when it is a string. */
  readonly action?: string;
  /** The whole array, as parsed. */
  readonly value: readonly unknown[];
}

/** A frame the Lab connection sent or received, in the order of the connection. */
export interface LabFrame {
  /** From 1, one per frame of the connection, both directions. */
  readonly sequence: number;
  readonly direction: "sent" | "received";
  /** The clock of the connection, `now()`, when the frame was sent or read. */
  readonly at: number;
  /** `oversized`: the runtime refused a frame beyond `maxFrameBytes`, unread. */
  readonly kind: "text" | "binary" | "oversized";
  /** The text exactly as sent or received; absent for `binary` and `oversized`. */
  readonly text?: string;
  /** The OCPP-J reading of `text`, when it is a JSON array. */
  readonly message?: LabMessage;
}

/** How the connection ended, once it has. */
export interface LabClosed {
  readonly code: number;
  /** Whether a close frame of the peer was received. */
  readonly clean: boolean;
}

export type LabSendFailure =
  /** The connection is not open. */
  | { readonly kind: "closed" }
  /** The runtime refused to queue the frame. */
  | { readonly kind: "not-sent" };

export type LabWaitFailure =
  | { readonly kind: "timeout" }
  /** The connection ended before a matching frame came. */
  | ({ readonly kind: "closed" } & LabClosed);

export interface LabWaitOptions {
  /** Milliseconds to wait, on the scheduler of the connection: finite and above 0. */
  readonly timeoutMs: number;
  /** Which received frame counts. Default: any. */
  readonly match?: (frame: LabFrame) => boolean;
  /**
   * Only frames after this sequence count. Default: after the last frame a wait
   * of this connection returned, so that successive waits read in order.
   */
  readonly after?: number;
}

/** Bounds of what a Lab connection keeps. */
export interface LabCaptureLimits {
  /** Frames kept, both directions. Default 1,024. */
  readonly maxCapturedFrames?: number;
  /** UTF-8 bytes of the texts kept. Default 1,048,576. */
  readonly maxCapturedBytes?: number;
}

export interface LabConnection {
  /** The subprotocol the handshake selected, `""` for none. */
  readonly protocol: string;
  /** Sends `text` as one TEXT frame, as is: invalid OCPP and invalid JSON included. */
  sendText(text: string): Result<LabFrame, LabSendFailure>;
  /**
   * Sends `[2, messageId, action, payload]`, the payload unchecked. The id is
   * the generator's unless given, and may be anything JSON can carry.
   */
  sendCall(
    action: unknown,
    payload: unknown,
    options?: { readonly messageId?: unknown },
  ): Result<LabFrame & { readonly message: LabMessage }, LabSendFailure>;
  /** Sends `[3, messageId, payload]`, unchecked. */
  sendCallResult(messageId: unknown, payload: unknown): Result<LabFrame, LabSendFailure>;
  /** Sends `[4, messageId, code, description, details]`, unchecked. */
  sendCallError(
    messageId: unknown,
    code: unknown,
    description?: unknown,
    details?: unknown,
  ): Result<LabFrame, LabSendFailure>;
  /** The frames kept so far, in order: a copy. */
  frames(): readonly LabFrame[];
  /** Frames not kept, once a bound of the capture was reached. */
  readonly dropped: number;
  /**
   * The first received frame that matches, among those kept and those to come:
   * a frame that arrived before the call is found. Never sends anything.
   */
  next(options: LabWaitOptions): Promise<Result<LabFrame, LabWaitFailure>>;
  /**
   * The first received CALLRESULT (3), CALLERROR (4) or CALLRESULTERROR (5) whose
   * id is `messageId`, whatever else it holds: the Lab correlates by id only.
   */
  awaitReply(
    messageId: string,
    options: Omit<LabWaitOptions, "match">,
  ): Promise<Result<LabFrame, LabWaitFailure>>;
  /**
   * Waits `timeoutMs` and succeeds when no received frame matched meanwhile;
   * fails with the first one that did.
   */
  expectSilence(
    options: LabWaitOptions,
  ): Promise<Result<void, { readonly kind: "frame"; readonly frame: LabFrame }>>;
  /** Starts the closing handshake; resolves how the connection ended. */
  close(code?: number, reason?: string): Promise<LabClosed>;
  /** Resolves once the connection ended, however. */
  readonly closed: Promise<LabClosed>;
}

export interface LabPorts {
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  readonly ids: IdGenerator;
  /** Milliseconds a closing handshake may take before the socket is dropped. */
  readonly closeBoundMs: number;
}

const DEFAULT_MAX_FRAMES = 1024;
const DEFAULT_MAX_BYTES = 1_048_576;
const OPEN = 1;
const encoder = new TextEncoder();

export function checkCaptureLimits(limits: LabCaptureLimits | undefined) {
  const maxFrames = limits?.maxCapturedFrames ?? DEFAULT_MAX_FRAMES;
  const maxBytes = limits?.maxCapturedBytes ?? DEFAULT_MAX_BYTES;
  for (const [name, value] of [
    ["maxCapturedFrames", maxFrames],
    ["maxCapturedBytes", maxBytes],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(`${name} must be a positive integer`);
    }
  }
  return { maxFrames, maxBytes };
}

/** Reads a text leniently, as `LabMessage` says. */
export function readMessage(text: string): LabMessage | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value)) return undefined;
  const [messageType, messageId, action] = value as unknown[];
  return Object.freeze({
    messageType,
    ...(typeof messageId === "string" ? { messageId } : {}),
    ...((messageType === 2 || messageType === 6) && typeof action === "string" ? { action } : {}),
    value: Object.freeze(value),
  });
}

interface Waiter {
  readonly after: number;
  readonly match: (frame: LabFrame) => boolean;
  readonly settle: (frame: LabFrame | LabClosed | "timeout") => void;
}

/** Makes the Lab connection of an open socket and starts reading it. */
export function labConnection(
  socket: Socket,
  protocol: string,
  ports: LabPorts,
  limits: LabCaptureLimits | undefined,
): LabConnection {
  const { maxFrames, maxBytes } = checkCaptureLimits(limits);
  const kept: LabFrame[] = [];
  let keptBytes = 0;
  let dropped = 0;
  let sequence = 0;
  let cursor = 0;
  let ended: LabClosed | undefined;
  const waiters = new Set<Waiter>();
  let resolveClosed!: (closed: LabClosed) => void;
  const closed = new Promise<LabClosed>((resolve) => {
    resolveClosed = resolve;
  });

  const record = (frame: Omit<LabFrame, "sequence" | "at">): LabFrame => {
    sequence += 1;
    const entry = Object.freeze({ sequence, at: ports.clock.now(), ...frame });
    const bytes = entry.text === undefined ? 0 : encoder.encode(entry.text).byteLength;
    if (kept.length < maxFrames && keptBytes + bytes <= maxBytes) {
      kept.push(entry);
      keptBytes += bytes;
    } else dropped += 1;
    return entry;
  };

  const receive = (frame: Omit<LabFrame, "sequence" | "at" | "direction">): void => {
    if (ended !== undefined) return;
    const entry = record({ direction: "received", ...frame });
    for (const waiter of waiters) {
      if (entry.sequence > waiter.after && waiter.match(entry)) waiter.settle(entry);
    }
  };

  socket.listen({
    text: (text) => {
      const message = readMessage(text);
      receive({ kind: "text", text, ...(message === undefined ? {} : { message }) });
    },
    binary: () => receive({ kind: "binary" }),
    oversized: () => receive({ kind: "oversized" }),
    close: (code, clean) => {
      if (ended !== undefined) return;
      ended = Object.freeze({ code, clean });
      for (const waiter of waiters) waiter.settle(ended);
      resolveClosed(ended);
    },
    error: () => undefined,
    pong: () => undefined,
  });

  const send = (text: string): Result<LabFrame, LabSendFailure> => {
    if (typeof text !== "string") throw new TypeError("A Lab text frame is a string");
    if (ended !== undefined || socket.readyState !== OPEN) {
      return { ok: false, error: { kind: "closed" } };
    }
    try {
      socket.send(text);
    } catch {
      return { ok: false, error: { kind: "not-sent" } };
    }
    const message = readMessage(text);
    return {
      ok: true,
      value: record({ direction: "sent", kind: "text", text, ...(message ? { message } : {}) }),
    };
  };

  // A member JSON cannot carry (a BigInt, a cycle) throws: the caller's error.
  const stringify = (value: readonly unknown[]): string => JSON.stringify(value);

  const wait = (options: LabWaitOptions): Promise<LabFrame | LabClosed | "timeout"> => {
    const { timeoutMs } = options;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError("timeoutMs must be a finite number above 0");
    }
    if (options.after !== undefined && !Number.isSafeInteger(options.after)) {
      throw new TypeError("after must be a sequence");
    }
    const after = options.after ?? cursor;
    const match = options.match ?? (() => true);
    const isReceived = (frame: LabFrame) => frame.direction === "received" && match(frame);
    const found = kept.find((frame) => frame.sequence > after && isReceived(frame));
    if (found !== undefined) return Promise.resolve(found);
    if (ended !== undefined) return Promise.resolve(ended);
    return new Promise((resolve) => {
      const waiter: Waiter = {
        after,
        match: isReceived,
        settle: (outcome) => {
          if (!waiters.delete(waiter)) return;
          unschedule();
          resolve(outcome);
        },
      };
      waiters.add(waiter);
      const unschedule = ports.scheduler.schedule(timeoutMs, () => waiter.settle("timeout"));
    });
  };

  const settled = (outcome: LabFrame | LabClosed | "timeout"): Result<LabFrame, LabWaitFailure> => {
    if (outcome === "timeout") return { ok: false, error: { kind: "timeout" } };
    if (!("sequence" in outcome)) return { ok: false, error: { kind: "closed", ...outcome } };
    cursor = Math.max(cursor, outcome.sequence);
    return { ok: true, value: outcome };
  };

  const connection: LabConnection = {
    protocol,
    sendText: send,
    sendCall(action, payload, options) {
      const messageId =
        options !== undefined && "messageId" in options ? options.messageId : ports.ids.next();
      return send(stringify([2, messageId, action, payload])) as Result<
        LabFrame & { readonly message: LabMessage },
        LabSendFailure
      >;
    },
    sendCallResult: (messageId, payload) => send(stringify([3, messageId, payload])),
    sendCallError: (messageId, code, description = "", details = {}) =>
      send(stringify([4, messageId, code, description, details])),
    frames: () => [...kept],
    get dropped() {
      return dropped;
    },
    next: async (options) => settled(await wait(options)),
    awaitReply: async (messageId, options) =>
      settled(
        await wait({
          ...options,
          match: ({ message }) =>
            message !== undefined &&
            message.messageId === messageId &&
            (message.messageType === 3 || message.messageType === 4 || message.messageType === 5),
        }),
      ),
    async expectSilence(options) {
      const outcome = await wait(options);
      if (outcome === "timeout" || !("sequence" in outcome)) return { ok: true, value: undefined };
      cursor = Math.max(cursor, outcome.sequence);
      return { ok: false, error: { kind: "frame", frame: outcome } };
    },
    close(code = 1000, reason) {
      if (ended === undefined && socket.readyState === OPEN) {
        try {
          socket.close(code, reason);
        } catch {
          socket.terminate?.();
        }
        const unschedule = ports.scheduler.schedule(ports.closeBoundMs, () => {
          if (ended === undefined) socket.terminate?.();
        });
        void closed.then(unschedule);
      }
      return closed;
    },
    closed,
  };
  return Object.freeze(connection);
}
