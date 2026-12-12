// A Lab connection over one socket: raw text in both directions, captured,
// with explicit matching. No session, validator, history or pending CALL of an
// endpoint is reachable from here (#32).
import { deepFreeze } from "../model/deep-freeze.js";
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
  /**
   * The monotonic clock of the connection, `now()`, when the frame was sent or
   * read: for durations, not a timestamp.
   */
  readonly at: number;
  /** `oversized`: the runtime refused a frame beyond `maxFrameBytes`, unread. */
  readonly kind: "text" | "binary" | "oversized";
  /** The text exactly as sent or received; absent for `binary` and `oversized`. */
  readonly text?: string;
  /** The OCPP-J reading of `text`, when it is a JSON array, frozen to its leaves. */
  readonly message?: LabMessage;
}

/**
 * The frames a connection no longer holds: always the oldest, so every frame
 * up to `through` is lost and every later one is kept.
 */
export interface LabLost {
  readonly sent: number;
  readonly received: number;
  /** The highest sequence lost, `0` when none was. */
  readonly through: number;
  /** The highest sequence of a received frame lost, `0` when none was. */
  readonly receivedThrough: number;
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

/**
 * A received frame the wait would have had to read is no longer kept: the
 * capture cannot tell what came first, so the wait answers nothing.
 */
export interface LabCaptureOverflow {
  readonly kind: "capture-overflow";
  /** The highest sequence of a received frame lost. */
  readonly receivedThrough: number;
}

export type LabWaitFailure =
  | { readonly kind: "timeout" }
  /** The connection ended before a matching frame came. */
  | ({ readonly kind: "closed" } & LabClosed)
  | LabCaptureOverflow;

/** Why a silence was not observed: each is a distinct outcome, never a success. */
export type LabSilenceFailure =
  /** A matching frame came. */
  | { readonly kind: "frame"; readonly frame: LabFrame }
  /** The connection ended before the silence was over. */
  | ({ readonly kind: "closed" } & LabClosed)
  | LabCaptureOverflow;

export interface LabWaitOptions {
  /** Milliseconds to wait, on the scheduler of the connection: finite and above 0. */
  readonly timeoutMs: number;
  /**
   * Which received frame counts. Default: any. A predicate that throws rejects
   * this wait with its error and no other.
   */
  readonly match?: (frame: LabFrame) => boolean;
  /**
   * Only frames after this sequence count. Default: after the last frame a wait
   * of this connection returned, so that successive waits read in order. The
   * cursor is shared: two waits in flight at once start from the same frame,
   * and the later to settle moves it, so give `after` to waits run concurrently.
   */
  readonly after?: number;
}

/**
 * Bounds of what a Lab connection keeps. Past either, the oldest frames are
 * evicted; a frame larger than `maxCapturedBytes` alone is lost with every frame
 * before it. A capture holds what was on the wire, credentials and personal data
 * included: treat it as such.
 */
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
  /** Sends `[5, messageId, code, description, details]`, OCPP 2.1's CALLRESULTERROR, unchecked. */
  sendCallResultError(
    messageId: unknown,
    code: unknown,
    description?: unknown,
    details?: unknown,
  ): Result<LabFrame, LabSendFailure>;
  /** Sends `[6, messageId, action, payload]`, OCPP 2.1's SEND, unchecked. */
  sendSend(
    action: unknown,
    payload: unknown,
    options?: { readonly messageId?: unknown },
  ): Result<LabFrame & { readonly message: LabMessage }, LabSendFailure>;
  /** The frames kept, in order: the most recent within the bounds. */
  frames(): readonly LabFrame[];
  /** What the capture no longer holds, per direction. */
  lost(): LabLost;
  /**
   * The first received frame that matches, among those kept and those to come:
   * a frame that arrived before the call is found. Fails `capture-overflow` when
   * a received frame after `after` was lost before the call. Never sends anything.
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
   * Waits `timeoutMs` and succeeds only when no received frame matched and the
   * connection stayed open: a matching frame, an end of the connection and a
   * lost frame the silence would cover are three distinct failures.
   */
  expectSilence(options: LabWaitOptions): Promise<Result<void, LabSilenceFailure>>;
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
    value: deepFreeze(value),
  });
}

type Outcome = LabFrame | LabClosed | LabCaptureOverflow | "timeout";

interface Waiter {
  readonly after: number;
  readonly match: (frame: LabFrame) => boolean;
  readonly settle: (outcome: Outcome) => void;
  readonly fail: (error: unknown) => void;
}

/** Makes the Lab connection of an open socket and starts reading it. */
export function labConnection(
  socket: Socket,
  protocol: string,
  ports: LabPorts,
  limits: LabCaptureLimits | undefined,
): LabConnection {
  const { maxFrames, maxBytes } = checkCaptureLimits(limits);
  // A ring: `kept[head]` is the oldest frame held.
  const kept: LabFrame[] = [];
  const sizes: number[] = [];
  let head = 0;
  let keptBytes = 0;
  const lostCount = { sent: 0, received: 0 };
  let lostThrough = 0;
  let lostReceivedThrough = 0;
  let sequence = 0;
  let cursor = 0;
  let ended: LabClosed | undefined;
  const waiters = new Set<Waiter>();
  let resolveClosed!: (closed: LabClosed) => void;
  const closed = new Promise<LabClosed>((resolve) => {
    resolveClosed = resolve;
  });

  const lose = (frame: LabFrame) => {
    lostCount[frame.direction] += 1;
    lostThrough = frame.sequence;
    if (frame.direction === "received") lostReceivedThrough = frame.sequence;
  };
  const evict = () => {
    lose(kept[head]!);
    keptBytes -= sizes[head]!;
    // Released now, not at the next compaction: what the capture references is
    // what its bounds say it holds.
    kept[head] = undefined as never;
    head += 1;
    // Compact once half the array is gone: amortized O(1) per frame.
    if (head > 64 && head * 2 > kept.length) {
      kept.splice(0, head);
      sizes.splice(0, head);
      head = 0;
    }
  };

  const record = (frame: Omit<LabFrame, "sequence" | "at">): LabFrame => {
    sequence += 1;
    const entry: LabFrame = Object.freeze({ sequence, at: ports.clock.now(), ...frame });
    const bytes = entry.text === undefined ? 0 : encoder.encode(entry.text).byteLength;
    if (bytes > maxBytes) {
      // Kept, it would leave a gap in the sequences: everything before goes too.
      while (head < kept.length) evict();
      lose(entry);
      return entry;
    }
    while (kept.length - head >= maxFrames || keptBytes + bytes > maxBytes) evict();
    kept.push(entry);
    sizes.push(bytes);
    keptBytes += bytes;
    return entry;
  };
  const held = (): LabFrame[] => kept.slice(head);

  const receive = (frame: Omit<LabFrame, "sequence" | "at" | "direction">): void => {
    if (ended !== undefined) return;
    const entry = record({ direction: "received", ...frame });
    for (const waiter of waiters) {
      if (entry.sequence <= waiter.after) continue;
      let matched: boolean;
      try {
        matched = waiter.match(entry);
      } catch (error) {
        // The caller's predicate: its error is that wait's, never the socket's.
        waiter.fail(error);
        continue;
      }
      if (matched) waiter.settle(entry);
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

  const wait = (options: LabWaitOptions): Promise<Outcome> => {
    const { timeoutMs } = options;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new TypeError("timeoutMs must be a finite number above 0");
    }
    if (options.after !== undefined && !Number.isSafeInteger(options.after)) {
      throw new TypeError("after must be a sequence");
    }
    if (options.match !== undefined && typeof options.match !== "function") {
      throw new TypeError("match must be a function");
    }
    const after = options.after ?? cursor;
    const match = options.match ?? (() => true);
    const isReceived = (frame: LabFrame) => frame.direction === "received" && match(frame);
    if (lostReceivedThrough > after) {
      return Promise.resolve({ kind: "capture-overflow", receivedThrough: lostReceivedThrough });
    }
    for (let index = head; index < kept.length; index += 1) {
      const frame = kept[index]!;
      if (frame.sequence > after && isReceived(frame)) return Promise.resolve(frame);
    }
    if (ended !== undefined) return Promise.resolve(ended);
    return new Promise((resolve, reject) => {
      const done = () => {
        if (!waiters.delete(waiter)) return false;
        unschedule();
        return true;
      };
      const waiter: Waiter = {
        after,
        match: isReceived,
        settle: (outcome) => {
          if (done()) resolve(outcome);
        },
        fail: (error) => {
          if (done()) reject(error);
        },
      };
      waiters.add(waiter);
      const unschedule = ports.scheduler.schedule(timeoutMs, () => waiter.settle("timeout"));
    });
  };

  const settled = (outcome: Outcome): Result<LabFrame, LabWaitFailure> => {
    if (outcome === "timeout") return { ok: false, error: { kind: "timeout" } };
    if ("kind" in outcome && outcome.kind === "capture-overflow")
      return { ok: false, error: outcome };
    if (!("sequence" in outcome)) return { ok: false, error: { kind: "closed", ...outcome } };
    cursor = Math.max(cursor, outcome.sequence);
    return { ok: true, value: outcome };
  };

  const sendCallLike = (
    type: 2 | 6,
    action: unknown,
    payload: unknown,
    options: { readonly messageId?: unknown } | undefined,
  ) => {
    const messageId =
      options !== undefined && "messageId" in options ? options.messageId : ports.ids.next();
    return send(stringify([type, messageId, action, payload])) as Result<
      LabFrame & { readonly message: LabMessage },
      LabSendFailure
    >;
  };

  const connection: LabConnection = {
    protocol,
    sendText: send,
    sendCall: (action, payload, options) => sendCallLike(2, action, payload, options),
    sendSend: (action, payload, options) => sendCallLike(6, action, payload, options),
    sendCallResult: (messageId, payload) => send(stringify([3, messageId, payload])),
    sendCallError: (messageId, code, description = "", details = {}) =>
      send(stringify([4, messageId, code, description, details])),
    sendCallResultError: (messageId, code, description = "", details = {}) =>
      send(stringify([5, messageId, code, description, details])),
    frames: held,
    lost: () =>
      Object.freeze({
        sent: lostCount.sent,
        received: lostCount.received,
        through: lostThrough,
        receivedThrough: lostReceivedThrough,
      }),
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
      if (outcome === "timeout") return { ok: true, value: undefined };
      if ("kind" in outcome && outcome.kind === "capture-overflow") {
        return { ok: false, error: outcome };
      }
      if (!("sequence" in outcome)) return { ok: false, error: { kind: "closed", ...outcome } };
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
