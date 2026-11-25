// Assembles what one session is made of, whatever its binding and its actions.
import type { Result } from "../model/index.js";
import type { Payload } from "../wire/index.js";
import { peer, refusalOf } from "./actions.js";
import type { EngineScope } from "./actions.js";
import { createCorrelation } from "./correlation.js";
import { createEvents, messageTypes } from "./events.js";
import type { SessionEvents } from "./events.js";
import { check, createInbound, responseContext } from "./inbound.js";
import type { Handler, PendingCall } from "./inbound.js";
import type { Channel, OutboundMessage } from "./messages.js";
import type {
  CallFailure,
  Operation,
  ReplyFailure,
  SendFailure,
  WriteReceipt,
} from "./operations.js";
import type { Clock, IdGenerator } from "./ports.js";

type ActionMessage = Extract<OutboundMessage, { kind: "call" | "send" }>;

/** The exchanges of one connection, whose payloads have no static type. */
export interface Engine {
  /**
   * Sends a CALL. Its payload is encoded and checked before this returns.
   *
   * @throws TypeError when a schema of the offer is malformed.
   */
  submit(action: string, payload: unknown): Operation<Payload>;
  /** Sends a SEND. Rejects as {@link Engine.submit} throws. */
  send(action: string, payload: unknown): Promise<Result<WriteReceipt, SendFailure>>;
  /**
   * @returns Removes the handler.
   * @throws TypeError when the peer may not send the action, and an Error when
   * it has a handler.
   */
  register(frame: ActionMessage["kind"], action: string, handler: Handler): () => void;
  readonly onEvent: SessionEvents["on"];
}

/** Sets the listener of `channel`. */
export function createEngine({
  scope,
  channel,
  ids,
  clock,
}: {
  readonly scope: EngineScope;
  readonly channel: Channel;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): Engine {
  const { role, offer } = scope;
  const handlers = new Map<string, Handler>();
  const events = createEvents(clock);
  const correlation = createCorrelation<PendingCall, Payload, ReplyFailure>({
    write: (raw) => channel.write(raw),
  });

  const written =
    ({ kind, messageId }: OutboundMessage) =>
    () =>
      events.emit({
        type: "frame",
        direction: "outgoing",
        messageType: messageTypes[kind],
        messageId,
      });

  /**
   * Encodes a CALL or a SEND, then checks the text: what the caller's object
   * returns to another read, or later, does not change the message.
   */
  function prepare(
    message: ActionMessage,
  ): Result<{ readonly raw: string; readonly payload: unknown }, SendFailure> {
    const encoded = channel.encode(message);
    if (!encoded.ok) return { ok: false, error: { kind: "transport", cause: encoded.error } };
    const kind = message.kind === "call" ? "request" : "send";
    const failure = check(offer, message.action, kind, encoded.value.payload);
    return failure ? { ok: false, error: { kind: "invalid-request", failure } } : encoded;
  }

  /** Writes a message that waits for no reply. */
  function post(message: OutboundMessage, raw: string) {
    return correlation.post({
      raw,
      ...(message.kind === "send" && { messageId: message.messageId }),
      written: written(message),
    }).outcome;
  }

  /** Not async: what a validator throws reaches the caller at once. */
  function exchange(
    message: ActionMessage & { readonly kind: "call" },
  ): Promise<Result<Payload, CallFailure>> {
    const { messageId, action } = message;
    if (refusalOf(scope, "call", action, role) !== undefined) {
      return Promise.resolve({ ok: false, error: { kind: "unsupported-action" } });
    }
    const prepared = prepare(message);
    if (!prepared.ok) return Promise.resolve(prepared);
    const { raw, payload } = prepared.value;
    return correlation.submit({
      messageId,
      raw,
      context: { action, context: responseContext(action, payload) },
      written: written(message),
    }).outcome;
  }

  channel.subscribe({
    message: createInbound({
      scope,
      handlers,
      encode: (message) => channel.encode(message),
      post,
      settle: (messageId, read) => correlation.receive(messageId, read),
      emit: (occurrence) => events.emit(occurrence),
    }),
    closed() {},
  });

  return {
    submit(action, payload) {
      const messageId = ids.next();
      return { messageId, outcome: exchange({ kind: "call", messageId, action, payload }) };
    },
    async send(action, payload) {
      if (refusalOf(scope, "send", action, role) !== undefined) {
        return { ok: false, error: { kind: "unsupported-action" } };
      }
      const messageId = ids.next();
      const message = { kind: "send", messageId, action, payload } as const;
      const prepared = prepare(message);
      if (!prepared.ok) return prepared;
      const posted = await post(message, prepared.value.raw);
      return posted.ok ? { ok: true, value: { messageId, written: true } } : posted;
    },
    register(frame, action, handler) {
      if (refusalOf(scope, frame, action, peer(role)) !== undefined) {
        throw new TypeError("Action cannot be received on this session");
      }
      if (handlers.has(action)) throw new Error("An action handler is already registered");
      handlers.set(action, handler);
      return () => {
        if (handlers.get(action) === handler) handlers.delete(action);
      };
    },
    onEvent: (listener) => events.on(listener),
  };
}
