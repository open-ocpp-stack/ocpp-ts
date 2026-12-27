// Assembles what one session is made of, whatever its binding and its actions.
import { deepFreeze } from "../model/deep-freeze.js";
import type { Result } from "../model/index.js";
import { boundId, versionRules } from "../wire/frames.js";
import type { Payload } from "../wire/index.js";
import { peer, refusalOf } from "./actions.js";
import type { ActionScope, EngineScope } from "./actions.js";
import { createEvents, messageTypes, observe as observeWith } from "./events.js";
import type { SessionEvent, SessionEvents } from "./events.js";
import type { History } from "./history.js";
import { check, createInbound, responseContext } from "./inbound.js";
import type {
  EncodedReply,
  Handler,
  Handling,
  InvalidCallHandler,
  PendingCall,
} from "./inbound.js";
import type {
  Channel,
  EncodedMessage,
  MessageHead,
  OutboundMessage,
  ReceivedFrame,
  TextHead,
} from "./messages.js";
import { createObserver } from "./observation.js";
import type { Observation } from "./observation.js";
import type {
  CallResultErrorFailure,
  CallResultErrorReceipt,
  OutboundFailure,
  RawFailure,
  RawReceipt,
  ReplyFailure,
  SendFailure,
  UncheckedOperation,
  WriteReceipt,
} from "./operations.js";
import { createOutbound, resolveCallOptions, resolveSendOptions } from "./outbound.js";
import type {
  CallOptions,
  IdPurpose,
  OutboundText,
  QueueLimits,
  ResolvedDeadlines,
  SendOptions,
} from "./outbound.js";
import { PayloadRefusedError } from "./ports.js";
import type { Clock, IdGenerator, Scheduler } from "./ports.js";
import { categoryCodes } from "../validation/codes.js";
import type { ValidationFailure } from "../validation/index.js";

type ActionMessage = Extract<OutboundMessage, { kind: "call" | "send" }>;

/** An action and its handler. */
export type HandlerEntry = readonly [action: string, handler: Handler];

/** The ids that an endpoint gave to the messages it sends one peer. */
export type CallHistory = History<IdPurpose>;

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
   *
   * @param unchecked Sends an invalid payload too, and tells its failure.
   */
  submit(
    action: string,
    payload: unknown,
    options?: CallOptions,
    unchecked?: boolean,
  ): UncheckedOperation<Payload>;
  /** Sends a SEND. Rejects as {@link Engine.submit} throws. */
  send(
    action: string,
    payload: unknown,
    options?: SendOptions,
  ): Promise<Result<WriteReceipt, SendFailure>>;
  /**
   * Answers with a CALLRESULTERROR the CALLRESULT that gave the value of a CALL of
   * this connection, once. An error that cannot be encoded or does not fit is
   * replaced by InternalError, as the reply of a handler is, and its receipt says
   * `replaced`. Rejects as {@link Engine.send} does.
   */
  callResultError(
    messageId: unknown,
    code: unknown,
    description: unknown,
    details: unknown,
  ): Promise<Result<CallResultErrorReceipt, CallResultErrorFailure>>;
  /**
   * Registers all the handlers, of one action each, or none.
   *
   * @returns Removes them, and no other.
   * @throws TypeError when the peer may not send an action, and an Error when
   * one has a handler.
   */
  register(frame: ActionMessage["kind"], entries: readonly HandlerEntry[]): () => void;
  /**
   * Gives the CALLs whose payload is refused to `handler`, one at a time.
   *
   * @returns Removes it, and no other.
   * @throws Error when there is one.
   */
  onInvalidCall(handler: InvalidCallHandler): () => void;
  /**
   * Writes a text of the application in its turn, without a look at it. Rejects as
   * {@link Engine.send} does, with a TypeError on a binding that writes no such text.
   */
  sendRaw(raw: string, options?: SendOptions): Promise<Result<RawReceipt, RawFailure>>;
  /**
   * Asks `claim` first of each frame received: `true` alone takes it from the session.
   *
   * @returns Removes it, and no other.
   * @throws TypeError on a binding without frames, and an Error when there is one.
   */
  claimFrames(claim: (frame: ReceivedFrame) => unknown): () => void;
  readonly onEvent: SessionEvents["on"];
  /**
   * Takes no more CALL nor SEND of the application, which fail as after the
   * end, and resolves once nothing is in flight: no operation of the
   * application, no message received being handled or answered. Or at the end.
   */
  drain(): Promise<void>;
}

/** A message ready to be written, with why its payload is invalid when that is not refused. */
type Prepared =
  | {
      readonly ok: true;
      readonly value: EncodedMessage;
      readonly failure?: ValidationFailure<ActionScope["version"]>;
    }
  | { readonly ok: false; readonly error: SendFailure };

/** What an observation tells of a text besides its message. */
interface ObservedText extends Pick<EncodedMessage, "envelope"> {
  readonly action: string | undefined;
  /** Whether it was sent although the session finds it invalid. */
  readonly tolerated?: boolean | undefined;
  /** Why its payload is invalid, when that did not refuse it. */
  readonly failure?: ValidationFailure<ActionScope["version"]> | undefined;
}

/** What replaces an error that cannot be encoded or does not fit, as for a handler. */
const replacement = { code: "InternalError", description: "", details: {} } as const;

/** What an event tells of a CALL that ended without its reply: never the cause. */
function endOf(
  failure: Exclude<OutboundFailure, { kind: "queue-full" }>,
): Pick<Extract<SessionEvent, { type: "unanswered-call" }>, "sent" | "reason"> {
  if (failure.kind === "outcome-unknown") return { sent: "unknown", reason: failure.reason };
  if (failure.kind === "deadline") return { sent: "no", reason: `${failure.deadline}-deadline` };
  return { sent: "no", reason: failure.kind };
}

/** An operation that never reached the scheduler. */
function refusedOperation(
  messageId: string,
  error: SendFailure,
  unchecked = false,
): UncheckedOperation<Payload> {
  return Object.freeze({
    ...(unchecked && error.kind === "invalid-payload" && { failure: error.failure }),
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
  observation,
  sink,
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
  /** Undefined tells no `message-observed`. */
  readonly observation?: Observation | undefined;
  /**
   * Gets every event first, as {@link SessionEvents.sink} does: set before the
   * channel is subscribed, it also gets those of a frame read at once.
   */
  readonly sink?: Parameters<SessionEvents["sink"]>[0];
}): Engine {
  const { role, offer } = scope;
  const handlers = new Map<string, Handler>();
  let invalidCall: InvalidCallHandler | undefined;
  let claim: ((frame: ReceivedFrame) => unknown) | undefined;
  const events = createEvents(clock, offer.capture);
  if (sink !== undefined) events.sink(sink);
  const observe = createObserver(observation, events.emit);
  const outbound = createOutbound<PendingCall, Payload, ReplyFailure>({
    write: (raw, head) => channel.write(raw, head),
    scheduler,
    ids,
    history,
    limits,
    deadlines,
    abandoned: (messageId) => channel.abandon?.(messageId),
  });

  const written = (message: OutboundMessage, raw: string, observed: ObservedText) => () => {
    const { kind, messageId } = message;
    const direction = "outgoing";
    events.emit({
      type: "frame",
      direction,
      messageType: messageTypes[kind],
      messageId: boundId(messageId),
    });
    const { action, envelope, tolerated, failure } = observed;
    const code = "code" in message ? message.code : undefined;
    observe?.(
      { direction, kind, messageId, action, code, raw, envelope },
      tolerated ? { kind: "tolerated", failure } : { kind: "valid" },
    );
  };

  /** Tells of a text that is none of the session. */
  const tellRaw = (direction: "incoming" | "outgoing", raw: string, head: TextHead): void => {
    const { kind, messageId } = head;
    events.emit({
      type: "raw-frame",
      direction,
      ...(kind !== undefined && { messageType: messageTypes[kind] }),
      ...(messageId !== undefined && { messageId: boundId(messageId) }),
    });
    observe?.({ ...head, direction, raw }, { kind: "unchecked" });
  };

  /** Whether the application takes `frame`. What its function throws takes nothing. */
  const isClaimed = (frame: ReceivedFrame, head: TextHead): boolean => {
    // The channel still brings what the end left.
    if (ended || claim === undefined) return false;
    const asked = claim;
    let answer: unknown;
    observeWith(() => (answer = asked(frame)), undefined);
    if (answer !== true) return false;
    tellRaw("incoming", frame.raw, head);
    return true;
  };

  const queued =
    ({ kind, messageId }: OutboundMessage) =>
    () =>
      events.emit({
        type: "message-queued",
        messageType: messageTypes[kind],
        messageId: boundId(messageId),
      });

  /** The action of a reply is the peer's: the event of its refusal has none. */
  const refused = (message: OutboundMessage) => (bound: "messages" | "bytes") =>
    events.emit({
      type: "queue-full",
      messageType: messageTypes[message.kind],
      messageId: boundId(message.messageId),
      ...("action" in message && { action: message.action }),
      bound,
    });

  /**
   * Encodes a CALL or a SEND, then checks the text: what the caller's object
   * returns to another read, or later, does not change the message. `unchecked`:
   * an invalid payload is told, and not refused; one that cannot be encoded is.
   */
  function prepare(message: ActionMessage, unchecked = false): Prepared {
    const encoded = channel.encode(message, unchecked);
    const kind = message.kind === "call" ? "request" : "send";
    if (!encoded.ok) {
      const failure = refusedBy(encoded.error, message.action, kind);
      return failure
        ? { ok: false, error: { kind: "invalid-payload", failure } }
        : { ok: false, error: { kind: "transport", cause: encoded.error } };
    }
    const failure = check(offer, message.action, kind, encoded.value.payload, role);
    if (failure && unchecked) return { ...encoded, failure: deepFreeze(failure) };
    return failure ? { ok: false, error: { kind: "invalid-payload", failure } } : encoded;
  }

  /**
   * The failure that a channel's refusal of a payload is (ADR 0020), as the
   * offer's validator would give it; undefined for any other error.
   */
  function refusedBy(
    error: unknown,
    action: string,
    kind: "request" | "send",
  ): ValidationFailure<typeof scope.version> | undefined {
    if (!(error instanceof PayloadRefusedError)) return undefined;
    const { instancePath, keyword, category } = error.diagnostic;
    const codes = categoryCodes[scope.version] as Readonly<Record<string, string>>;
    // A channel of another package: its category is checked, not trusted.
    if (!Object.hasOwn(codes, category) || (category as string) === "limit") return undefined;
    const code = codes[category] as ValidationFailure<typeof scope.version>["code"];
    return deepFreeze({
      version: scope.version,
      action,
      kind,
      code,
      diagnostics: [{ instancePath, keyword, category, code }],
    });
  }

  /** What the write of `message` is told, with the `meta` its encoding gave. */
  const headOf = ({ kind, messageId }: OutboundMessage, meta: unknown): MessageHead =>
    meta === undefined ? { kind, messageId } : { kind, messageId, meta };

  /** Writes a message that waits for no reply, in its turn. */
  function post(
    message: OutboundMessage,
    { raw, meta, envelope, unchecked }: EncodedReply,
    /** That of the CALL that a reply answers, when it is known. */
    action: string | undefined,
    options?: Pick<OutboundText, "signal" | "writeMs" | "started">,
  ) {
    const { outcome } = outbound.post({
      ...options,
      raw,
      head: headOf(message, meta),
      ...(message.kind === "send" && { messageId: message.messageId }),
      queued: queued(message),
      refused: refused(message),
      written: written(message, raw, { action, envelope, ...unchecked }),
    });
    return track(outcome);
  }

  /** Not async: what a validator throws reaches the caller at once. */
  function exchange(
    message: ActionMessage & { readonly kind: "call" },
    options: CallOptions,
    unchecked: boolean,
  ): UncheckedOperation<Payload> {
    const { messageId, action } = message;
    if (refusalOf(scope, "call", action, role) !== undefined) {
      return refusedOperation(messageId, { kind: "unsupported-action" });
    }
    const prepared = prepare(message, unchecked);
    if (!prepared.ok) return refusedOperation(messageId, prepared.error, unchecked);
    const { raw, payload, meta, envelope } = prepared.value;
    const { failure } = prepared;
    const tellQueued = queued(message);
    let isQueued = false;
    const operation = outbound.submit({
      ...options,
      messageId,
      raw,
      head: headOf(message, meta),
      context: { action, context: responseContext(action, payload) },
      queued() {
        isQueued = true;
        tellQueued();
      },
      // One refused before the queue has no `message-queued` either.
      unanswered(given) {
        if (!isQueued || given.kind === "queue-full") return;
        events.emit({ type: "unanswered-call", messageId, action, ...endOf(given) });
      },
      refused: refused(message),
      written: written(message, raw, {
        action,
        envelope,
        tolerated: failure !== undefined,
        failure,
      }),
    });
    if (!failure) return operation;
    const { outcome, cancel } = operation;
    return Object.freeze({
      messageId,
      get state() {
        return operation.state;
      },
      outcome,
      cancel,
      failure,
    });
  }

  let ended = false;
  // What is in flight, and what resolves the drain once nothing is.
  let busy = 0;
  let quiet: (() => void) | undefined;
  let drained: Promise<void> | undefined;
  const settled = (): void => {
    if (busy === 0 || ended) quiet?.();
  };
  const track = <T>(task: Promise<T>): Promise<T> => {
    busy += 1;
    const done = (): void => {
      busy -= 1;
      settled();
    };
    task.then(done, done);
    return task;
  };
  const inbound = createInbound({
    scope,
    handlers,
    invalidCall: () => invalidCall,
    encode: (message, unchecked) => channel.encode(message, unchecked),
    post(message, encoded, action, started) {
      try {
        return post(message, encoded, action, { started });
      } catch (cause) {
        // A scheduler that throws. No caller can be told, unlike that of a SEND.
        return Promise.resolve({ ok: false, error: { kind: "transport", cause } });
      }
    },
    settle: (messageId, read) => outbound.receive(messageId, read),
    fits: (raw) => outbound.fits(raw),
    emit: (occurrence, content) => events.emit(occurrence, content),
    observe,
    ended: () => ended,
    clock,
    scheduler,
    handling,
  });
  channel.subscribe({
    message(message) {
      if (!ended) void track(inbound.receive(message));
    },
    lost(messageId, cause) {
      if (!ended) outbound.lose(messageId, cause);
    },
    // Read by the channel for each frame: none is asked about without a claim.
    get claim() {
      return claim && isClaimed;
    },
    aside:
      observe &&
      (({ verdict, ...message }) => {
        if (!ended) observe(message, { kind: verdict });
      }),
    closed(cause) {
      if (ended) return;
      ended = true;
      // First: what a listener of an aborted signal sends is closed too.
      outbound.close(cause);
      inbound.abort(cause);
      onEnd?.();
      settled();
    },
  });

  return {
    submit(action, payload, given, unchecked = false) {
      // First: what throws takes no id.
      const options = resolveCallOptions(given, deadlines);
      const operation = exchange(
        { kind: "call", messageId: outbound.nextId(), action, payload },
        options,
        unchecked,
      );
      void track(operation.outcome);
      return operation;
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
      const posted = await post(message, prepared.value, action, options);
      return posted.ok ? { ok: true, value: { messageId, taken: true } } : posted;
    },
    async callResultError(messageId, code, description, details) {
      if (!versionRules[scope.version].callResultError) {
        return { ok: false, error: { kind: "unsupported-version" } };
      }
      // Before anything that waits: a second call finds it claimed.
      const action = inbound.claimResult(messageId);
      if (action === undefined) return { ok: false, error: { kind: "not-correlated" } };
      const id = messageId as string;
      const given = { kind: "result-error", messageId: id, code, description, details };
      const encoded = channel.encode(given as OutboundMessage);
      const fits = encoded.ok && outbound.fits(encoded.value.raw);
      const fallback = { kind: "result-error", messageId: id, ...replacement } as const;
      const sent = fits ? encoded : channel.encode(fallback);
      if (!sent.ok) return { ok: false, error: { kind: "transport", cause: sent.error } };
      // Its kind and its id are those of both.
      const posted = await post(fits ? (given as OutboundMessage) : fallback, sent.value, action);
      return posted.ok
        ? { ok: true, value: { messageId: id, taken: true, replaced: !fits } }
        : posted;
    },
    async sendRaw(raw, given) {
      const options = resolveSendOptions(given, deadlines);
      const { describe } = channel;
      if (describe === undefined) throw new TypeError("Expected a session of the JSON binding");
      const { outcome } = outbound.post({
        ...options,
        raw,
        isRaw: true,
        written: () => tellRaw("outgoing", raw, describe(raw)),
      });
      const posted = await track(outcome);
      return posted.ok ? { ok: true, value: { taken: true } } : posted;
    },
    claimFrames(given) {
      if (channel.describe === undefined) {
        throw new TypeError("Expected a session of the JSON binding");
      }
      if (claim !== undefined) throw new Error("The frames are already claimed");
      claim = given;
      return () => {
        if (claim === given) claim = undefined;
      };
    },
    onInvalidCall(handler) {
      if (invalidCall !== undefined) {
        throw new Error("A handler of the invalid CALLs is already registered");
      }
      invalidCall = handler;
      return () => {
        if (invalidCall === handler) invalidCall = undefined;
      };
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
    drain() {
      outbound.refuse();
      drained ??= new Promise<void>((resolve) => (quiet = resolve));
      settled();
      return drained;
    },
  };
}
