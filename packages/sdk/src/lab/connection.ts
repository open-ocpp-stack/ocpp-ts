// A Lab connection over one socket: raw text in both directions, captured,
// with explicit matching. No session, validator, history or pending CALL of an
// endpoint is reachable from here (#32).
import { deepFreeze } from "../model/deep-freeze.js";
import type { Result } from "../model/index.js";
import type { Clock, IdGenerator, Scheduler } from "../rpc/ports.js";
import { sameJson } from "../rpc/same-json.js";
import type { Socket } from "../transports/websocket/core/socket.js";
import { createCapture } from "./capture.js";
import type {
  LabCaptureLimits,
  LabCaptureOverflow,
  LabEntry,
  LabLost,
  LabWaitEnd,
  LabWaitOptions as CaptureWaitOptions,
} from "./capture.js";

export type { LabCaptureLimits, LabCaptureOverflow, LabLost } from "./capture.js";
export { checkCaptureLimits } from "./capture.js";

/** Options of a wait on a connection, its predicate reading frames. */
export type LabWaitOptions = CaptureWaitOptions<LabFrame>;

/**
 * What a text frame holds, read leniently: the members of a JSON array where an
 * OCPP-J frame has them, each only when it has the expected type. A text that
 * is no JSON array has none.
 */
export interface LabMessage {
  /** The first member, whatever it is. */
  readonly messageType: unknown;
  /** The second member, when it is a string. `value[1]` is the id of any type. */
  readonly messageId?: string;
  /** The third member of a CALL (2) or a SEND (6), when it is a string. */
  readonly action?: string;
  /** The whole array, as parsed. */
  readonly value: readonly unknown[];
}

/** A frame the Lab connection sent or received, in the order of the connection. */
export interface LabFrame extends LabEntry {
  /** `oversized`: the runtime refused a frame beyond `maxFrameBytes`, unread. */
  readonly kind: "text" | "binary" | "oversized";
  /** The text exactly as sent or received; absent for `binary` and `oversized`. */
  readonly text?: string;
  /** The OCPP-J reading of `text`, when it is a JSON array, frozen to its leaves. */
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
  | ({ readonly kind: "closed" } & LabClosed)
  | LabCaptureOverflow;

/** Why a silence was not observed: each is a distinct outcome, never a success. */
export type LabSilenceFailure =
  /** A matching frame came. */
  | { readonly kind: "frame"; readonly frame: LabFrame }
  /** The connection ended before the silence was over. */
  | ({ readonly kind: "closed" } & LabClosed)
  | LabCaptureOverflow;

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
   * id is `messageId`, whatever else it holds: the Lab correlates by id only. The
   * id may be of any type, and is compared as the JSON value that `sendCall` sends for
   * it: `7` is not `"7"`. `message.value[1]` of the frame sent is that value, whatever
   * becomes of the object it was made from. Rejects with a `TypeError` for `undefined`,
   * which `sendCall` sends as `null`: await `null` for that.
   */
  awaitReply(
    messageId: unknown,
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

const OPEN = 1;
const encoder = new TextEncoder();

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

/** Makes the Lab connection of an open socket and starts reading it. */
export function labConnection(
  socket: Socket,
  protocol: string,
  ports: LabPorts,
  limits: LabCaptureLimits | undefined,
  onFrame?: (frame: LabFrame, connection: LabConnection) => unknown,
): LabConnection {
  const capture = createCapture<LabFrame, LabClosed>(
    ports,
    limits,
    onFrame && ((frame) => onFrame(frame, connection)),
  );
  let resolveClosed!: (closed: LabClosed) => void;
  const closed = new Promise<LabClosed>((resolve) => {
    resolveClosed = resolve;
  });
  const bytesOf = (text: string | undefined) =>
    text === undefined ? 0 : encoder.encode(text).byteLength;

  const receive = (frame: Omit<LabFrame, "sequence" | "at" | "timestamp" | "direction">): void => {
    if (capture.ended !== undefined) return;
    capture.record({ direction: "received", ...frame }, bytesOf(frame.text));
  };

  const send = (text: string): Result<LabFrame, LabSendFailure> => {
    if (typeof text !== "string") throw new TypeError("A Lab text frame is a string");
    if (capture.ended !== undefined || socket.readyState !== OPEN) {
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
      value: capture.record(
        { direction: "sent", kind: "text", text, ...(message ? { message } : {}) },
        bytesOf(text),
      ),
    };
  };

  // A member JSON cannot carry (a BigInt, a cycle) throws: the caller's error.
  const stringify = (value: readonly unknown[]): string => JSON.stringify(value);
  /**
   * An id as the peer reads it: `NaN` is `null`, for example. It has the index that it
   * has in a frame, which a `toJSON` is given.
   */
  const asSent = (id: unknown): unknown => (JSON.parse(stringify([3, id])) as unknown[])[1];

  const failure = (end: LabWaitEnd<LabClosed>): LabWaitFailure =>
    end.kind === "ended" ? { kind: "closed", ...end.ended } : end;
  const next = async (options: LabWaitOptions): Promise<Result<LabFrame, LabWaitFailure>> => {
    const outcome = await capture.next(options);
    return outcome.ok ? outcome : { ok: false, error: failure(outcome.error) };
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
    frames: capture.held,
    lost: capture.lost,
    next,
    async awaitReply(messageId, options) {
      // `message.messageId` of a CALL sent with another id than a string, usually:
      // sent as `null`, it would take the reply of a peer that could not read the id.
      if (messageId === undefined) throw new TypeError("awaitReply needs the id of a message");
      const id = asSent(messageId);
      return next({
        ...options,
        match: ({ message }) =>
          message !== undefined &&
          (message.messageType === 3 || message.messageType === 4 || message.messageType === 5) &&
          message.value.length > 1 &&
          sameJson(message.value[1], id),
      });
    },
    async expectSilence(options) {
      const outcome = await capture.silence(options);
      if (outcome.ok) return outcome;
      const { error } = outcome;
      if (error.kind === "entry")
        return { ok: false, error: { kind: "frame", frame: error.entry } };
      if (error.kind === "timeout") return { ok: true, value: undefined };
      return { ok: false, error: failure(error) as LabSilenceFailure };
    },
    close(code = 1000, reason) {
      if (capture.ended === undefined && socket.readyState === OPEN) {
        try {
          socket.close(code, reason);
        } catch {
          socket.terminate?.();
        }
        const unschedule = ports.scheduler.schedule(ports.closeBoundMs, () => {
          if (capture.ended === undefined) socket.terminate?.();
        });
        void closed.then(unschedule);
      }
      return closed;
    },
    closed,
  };
  Object.freeze(connection);

  // Last: a frame the socket already holds may come at once.
  socket.listen({
    text: (text) => {
      const message = readMessage(text);
      receive({ kind: "text", text, ...(message === undefined ? {} : { message }) });
    },
    binary: () => receive({ kind: "binary" }),
    oversized: () => receive({ kind: "oversized" }),
    close: (code, clean) => {
      if (capture.ended !== undefined) return;
      const ended = Object.freeze({ code, clean });
      capture.end(ended);
      resolveClosed(ended);
    },
    error: () => undefined,
    pong: () => undefined,
  });

  return connection;
}
