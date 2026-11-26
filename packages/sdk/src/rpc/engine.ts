// Assembles what one session is made of, whatever its binding and its actions.
import type { Result } from "../model/index.js";
import type { Payload } from "../wire/index.js";
import { peer, refusalOf } from "./actions.js";
import type { EngineScope } from "./actions.js";
import { createEvents, messageTypes } from "./events.js";
import type { SessionEvents } from "./events.js";
import type { History } from "./history.js";
import { check, createInbound, responseContext } from "./inbound.js";
import type { Handler, Handling, PendingCall } from "./inbound.js";
import type { Channel, OutboundMessage } from "./messages.js";
import type { Operation, ReplyFailure, SendFailure, WriteReceipt } from "./operations.js";
import { createOutbound, resolveCallOptions, resolveSendOptions } from "./outbound.js";
import type {
  CallOptions,
  OutboundRecord,
  OutboundText,
  QueueLimits,
  ResolvedDeadlines,
  SendOptions,
} from "./outbound.js";
import type { Clock, IdGenerator, Scheduler } from "./ports.js";

type ActionMessage = Extract<OutboundMessage, { kind: "call" | "send" }>;

/** An action and its handler. */
export type HandlerEntry = readonly [action: string, handler: Handler];

/** The ids that an endpoint gave to the messages it sends one peer. */
export type CallHistory = History<OutboundRecord<PendingCall>>;

/**
 * The exchanges of one connection, whose payloads have no static type. They end
 * when the channel is closed: every operation settles, the messages in flight are
 * aborted, what is sent later fails as `closed`, and what the channel still brings
 * is ignored.
 */
export interface Engine {
  /**
   * Sends a CALL. Its payload is encoded and checked before this returns.
   *
   * @throws TypeError when a schema of the offer is malformed, and an Error when
   * the generator repeats the ids of the history. Also what a port throws. On an
   * invalid option, as `resolveCallOptions` does, before anything else.
   */
  submit(action: string, payload: unknown, options?: CallOptions): Operation<Payload>;
  /** Sends a SEND. Rejects as {@link Engine.submit} throws. */
  send(
    action: string,
    payload: unknown,
    options?: SendOptions,
  ): Promise<Result<WriteReceipt, SendFailure>>;
  /**
   * Registers all the handlers, of one action each, or none.
   *
   * @returns Removes them, and no other.
   * @throws TypeError when the peer may not send an action, and an Error when
   * one has a handler.
   */
  register(frame: ActionMessage["kind"], entries: readonly HandlerEntry[]): () => void;
  readonly onEvent: SessionEvents["on"];
}

/** An operation that never reached the scheduler. */
function refusedOperation(messageId: string, error: SendFailure): Operation<Payload> {
  return Object.freeze({
    messageId,
    state: "failed",
    outcome: Promise.resolve({ ok: false, error } as const),
    cancel() {},
  });
}

/** Sets the listener of `channel`. */
export function createEngine({
  scope,
  channel,
  ids,
  clock,
  scheduler,
  history,
  ended: onEnd,
  limits,
  deadlines,
  handling,
}: {
  readonly scope: EngineScope;
  readonly channel: Channel;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly scheduler: Scheduler;
  /** Shared by the connections to the same peer. */
  readonly history: CallHistory;
  /** Called once, when the channel is closed. */
  readonly ended?: () => void;
  readonly limits: QueueLimits;
  /** The defaults of the CALLs, and of the writes. */
  readonly deadlines: ResolvedDeadlines;
  readonly handling: Handling;
}): Engine {
  const { role, offer } = scope;
  const handlers = new Map<string, Handler>();
  const events = createEvents(clock);
  const outbound = createOutbound<PendingCall, Payload, ReplyFailure>({
    write: (raw) => channel.write(raw),
    scheduler,
    ids,
    history,
    limits,
    deadlines,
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

  /** Writes a message that waits for no reply, in its turn. */
  function post(
    message: OutboundMessage,
    raw: string,
    options?: Pick<OutboundText, "signal" | "writeMs" | "started">,
  ) {
    return outbound.post({
      ...options,
      raw,
      ...(message.kind === "send" && { messageId: message.messageId }),
      written: written(message),
    }).outcome;
  }

  /** Not async: what a validator throws reaches the caller at once. */
  function exchange(
    message: ActionMessage & { readonly kind: "call" },
    options: CallOptions,
  ): Operation<Payload> {
    const { messageId, action } = message;
    if (refusalOf(scope, "call", action, role) !== undefined) {
      return refusedOperation(messageId, { kind: "unsupported-action" });
    }
    const prepared = prepare(message);
    if (!prepared.ok) return refusedOperation(messageId, prepared.error);
    const { raw, payload } = prepared.value;
    return outbound.submit({
      ...options,
      messageId,
      raw,
      context: { version: scope.version, action, context: responseContext(action, payload) },
      written: written(message),
    });
  }

  let ended = false;
  const inbound = createInbound({
    scope,
    handlers,
    encode: (message) => channel.encode(message),
    post(message, raw, started) {
      try {
        return post(message, raw, { started });
      } catch (cause) {
        // A scheduler that throws. No caller can be told, unlike that of a SEND.
        return Promise.resolve({ ok: false, error: { kind: "transport", cause } });
      }
    },
    settle: (messageId, read) => outbound.receive(messageId, read),
    fits: (raw) => outbound.fits(raw),
    emit: (occurrence) => events.emit(occurrence),
    ended: () => ended,
    clock,
    scheduler,
    handling,
  });
  channel.subscribe({
    message(message) {
      if (!ended) inbound.receive(message);
    },
    closed(cause) {
      if (ended) return;
      ended = true;
      // First: what a listener of an aborted signal sends is closed too.
      outbound.close(cause);
      inbound.abort(cause);
      onEnd?.();
    },
  });

  return {
    submit(action, payload, given) {
      // First: what throws takes no id.
      const options = resolveCallOptions(given, deadlines);
      return exchange({ kind: "call", messageId: outbound.nextId(), action, payload }, options);
    },
    async send(action, payload, given) {
      // First, as those of a CALL.
      const options = resolveSendOptions(given, deadlines);
      if (refusalOf(scope, "send", action, role) !== undefined) {
        return { ok: false, error: { kind: "unsupported-action" } };
      }
      const messageId = outbound.nextId();
      const message = { kind: "send", messageId, action, payload } as const;
      const prepared = prepare(message);
      if (!prepared.ok) return prepared;
      const posted = await post(message, prepared.value.raw, options);
      return posted.ok ? { ok: true, value: { messageId, written: true } } : posted;
    },
    register(frame, entries) {
      if (entries.some(([action]) => refusalOf(scope, frame, action, peer(role)) !== undefined)) {
        throw new TypeError("Action cannot be received on this session");
      }
      if (entries.some(([action]) => handlers.has(action))) {
        throw new Error("An action handler is already registered");
      }
      for (const [action, handler] of entries) handlers.set(action, handler);
      return () => {
        for (const [action, handler] of entries) {
          if (handlers.get(action) === handler) handlers.delete(action);
        }
      };
    },
    onEvent: (listener) => events.on(listener),
  };
}
