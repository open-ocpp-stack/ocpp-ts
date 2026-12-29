import type { ProtocolProfile } from "../model/index.js";
import type { ValidationFailure } from "../validation/index.js";
import type { DiagnosticReason, OcppFrame, Payload, RpcErrorCode } from "../wire/index.js";
import type { HandshakeFailure } from "./handshake.js";
import type { OutboundMessage } from "./messages.js";
import { systemClock } from "./ports.js";
import type { Clock } from "./ports.js";

/** The message type number by which events report each kind. */
export const messageTypes = Object.freeze({
  call: 2,
  result: 3,
  error: 4,
  "result-error": 5,
  send: 6,
} as const satisfies Record<OutboundMessage["kind"], OcppFrame[0]>);

// Object type aliases that this module does not export: the declarations of a
// consumer spell them out. They could name neither an interface nor an alias
// that the entry point does not give.
type RuleOfProfile = { readonly profile: string; readonly rule: string };

/** `matches` counts the objects changed, or to change in audit. It is 1 for a CALLERROR. */
type MatchedRule = RuleOfProfile & {
  readonly status: "applied" | "would-apply";
  readonly matches: number;
};

type SkippedRule = RuleOfProfile & { readonly status: "skipped"; readonly reason: "no-match" };

type RejectedRule = RuleOfProfile & {
  readonly status: "rejected";
  readonly reason: "signed-data" | "target-exists";
};

type SessionFailure = ValidationFailure<ProtocolProfile["version"]>;

/** The fields of a diagnostic that an event keeps: none built from the peer's payload. */
type ToldField = "keyword" | "category" | "code" | "rule";

type ToldDiagnostic<D> = D extends unknown ? Pick<D, Extract<keyof D, ToldField>> : never;

/**
 * A validation failure as an event tells it: each diagnostic with only its
 * `keyword`, `category`, `code` and `rule`, never its `instancePath`, which the
 * keys of the peer's payload make, nor any field a later version adds.
 */
type ToldFailure = Omit<SessionFailure, "diagnostics"> & {
  readonly diagnostics: readonly ToldDiagnostic<SessionFailure["diagnostics"][number]>[];
};

/**
 * The verdict on a message, as `message-observed` tells it: that of the protocol, on
 * whether the peer may send it, and that of the validation of its payload. It says
 * nothing of its admission or of its handling: a CALL without a handler, or refused
 * for a bound, is `valid`.
 *
 * - `valid`: neither refuses it.
 * - `tolerated`: validation refuses it, and something accepts it all the same: a
 *   compatibility rule, the handler of `onInvalidCall`, `submitUnchecked` or an
 *   unchecked reply. An error with a code of no edition has no `failure`.
 * - `refused`: by the codec, with its `reason`, or by the session. `code` is the OCPP
 *   error code of the refusal, sent when the peer is owed an answer.
 * - `unchecked`: the session gave no verdict, as for the copy of a CALL or a reply
 *   that settles nothing.
 *
 * A `failure` has the paths of its diagnostics only on an endpoint whose
 * `observation` is `"raw"`: the keys of the peer's payload make them.
 */
export type MessageVerdict =
  | { readonly kind: "valid" }
  | { readonly kind: "tolerated"; readonly failure?: ToldFailure | SessionFailure }
  | {
      readonly kind: "refused";
      readonly reason?: DiagnosticReason;
      readonly code?: string;
      readonly failure?: ToldFailure | SessionFailure;
    }
  | { readonly kind: "unchecked" };

/**
 * What happened, before its event is numbered and dated.
 *
 * An `action` is kept as it was read: the peer's action of a `handler-error`,
 * `invalid-payload`, `compatibility` or `overload` event was admitted first by
 * `refusalOf`, so it is an action of the catalog of the edition or one that the
 * offer registers, never a name only the peer chose; any other is refused
 * before an event. The action of a reply is that of the session's own CALL.
 */
type Occurrence =
  /**
   * An outgoing message was taken into the queue of the session, before its write
   * starts. A message refused before it has none: its operation tells why. The
   * outgoing `frame` event follows once the transport took the text.
   */
  | {
      readonly type: "message-queued";
      readonly messageType: OcppFrame[0];
      readonly messageId: string;
    }
  | {
      readonly type: "frame";
      readonly direction: "incoming" | "outgoing";
      readonly messageType: OcppFrame[0];
      readonly messageId: string;
    }
  /**
   * A message that the connection carried, with the verdict of the session: only on an
   * endpoint whose `observation` option asks for it. Told of an incoming message once
   * its verdict is known, and a CALL admitted or not, before its handler; and of an outgoing one once the
   * transport took the text.
   */
  | {
      readonly type: "message-observed";
      readonly direction: "incoming" | "outgoing";
      /** Absent when it cannot be read. */
      readonly messageType?: OcppFrame[0];
      /** Absent when it cannot be read. Cut as that of a `refused-frame`. */
      readonly messageId?: string;
      /**
       * Of a CALL or a SEND, or of the CALL that a reply answers. Absent when it is not
       * known. It may be any string of the peer, cut after 64 UTF-16 code units.
       */
      readonly action?: string;
      /** The code of an error. It may be any string of the peer, cut as `action`. */
      readonly errorCode?: string;
      /**
       * Which of the three strings above were cut, absent when none was. One that ends
       * with `…` and is not named here is the peer's own.
       */
      readonly cut?: readonly ("messageId" | "action" | "errorCode")[];
      /** The text, whole, when `observation` is `"raw"`. */
      readonly raw?: string;
      /**
       * The WS-Addressing `MessageID` and `RelatesTo` of a SOAP message, each there when
       * the envelope has it: `messageId` is that of the exchange. They may be any string
       * of the peer, cut after 512 UTF-16 code units and marked with `…`. Absent on
       * OCPP-J, and of an envelope that the codec refuses.
       */
      readonly addressing?: {
        readonly messageId?: string;
        readonly relatesTo?: string;
        /** Which of the two were cut, absent when neither was. */
        readonly cut?: readonly ("messageId" | "relatesTo")[];
      };
      /**
       * The payload of a SOAP request or response, decoded, when `observation` is `"raw"`:
       * a copy, frozen at every depth. Absent on OCPP-J, whose `raw` is the JSON of it, of
       * a Fault, and of an envelope that the codec refuses.
       */
      readonly payload?: unknown;
      readonly verdict: MessageVerdict;
    }
  /**
   * A text outside of the session: one that `sendRaw` had the transport take, or one
   * received that the function of `claimFrames` took. The session did nothing else of
   * it. Its type and its id are there when the text has them.
   */
  | {
      readonly type: "raw-frame";
      readonly direction: "incoming" | "outgoing";
      readonly messageType?: OcppFrame[0];
      /** Cut as that of a `refused-frame`. */
      readonly messageId?: string;
    }
  | {
      readonly type: "handler-error";
      /**
       * `exception`: the handler threw or rejected. `response`: what it gave is
       * refused. `middleware`: either, of a middleware. `deadline`: none ended in time.
       * `after-reply`: a task of `afterReply` threw or rejected.
       */
      readonly reason: "exception" | "response" | "middleware" | "deadline" | "after-reply";
      readonly messageId: string;
      readonly action: string;
      /**
       * Why the validation refuses the response that the handler or the middleware
       * gave, frozen. It has the paths of its diagnostics: they locate the error in
       * what the application gave, not in a payload of the peer. Absent when
       * something else is wrong: an exception, no object, a call error of another
       * edition, a text that is too large or cannot be encoded.
       */
      readonly failure?: SessionFailure;
    }
  /** The payload of a CALL or a SEND that the session admits is refused by validation. */
  | {
      readonly type: "invalid-payload";
      readonly messageType: 2 | 6;
      readonly messageId: string;
      readonly action: string;
      /** Why, without the paths of its diagnostics, which the peer's keys make. */
      readonly failure: ToldFailure;
      /**
       * Whether the CALL is admitted for the handler of `onInvalidCall`: its id and its
       * place are taken, and the handler comes next, inside the middleware. That, or
       * the end of the connection, may still keep the CALL from it. `false` for one
       * that the session refuses by itself, for an overload included, and for a SEND.
       */
      readonly delivered: boolean;
    }
  /**
   * Compatibility rules ran on a message that strict validation refuses. What it
   * holds is frozen, and all that they hold. The payloads are those of the peer:
   * only the capture of the offer gets them.
   */
  | {
      readonly type: "compatibility";
      /** That of the message: a CALL received, or the reply to a CALL sent. */
      readonly messageType: 2 | 3 | 4;
      readonly messageId: string;
      readonly action: string;
      readonly mode: "audit" | "apply";
      /**
       * Whether what the rules make of the message is valid. In audit: what apply
       * would do. `too-many-matches`: the rules would change more than 256 objects,
       * so none is applied, `rules` is empty, and the message is handled as in strict.
       * `over-budget`: the rules of the message times the values of its payload are
       * more than 300,000, so none runs, `rules` is empty, and the message is handled
       * as in strict.
       */
      readonly verdict: "accepted" | "refused" | "too-many-matches" | "over-budget";
      /**
       * Why strict validation refuses it, without the paths of its diagnostics: only
       * the capture of the offer gets them. Absent for a CALLERROR.
       */
      readonly failure?: ToldFailure;
      /**
       * What became of each rule for the action and direction, in the order they
       * ran. Empty for `too-many-matches` and `over-budget`.
       */
      readonly rules: readonly (MatchedRule | SkippedRule | RejectedRule)[];
    }
  /**
   * A CALLRESULT or a CALLERROR was received that settles nothing: the first reply
   * to a CALL of this connection that is no longer in flight (`late`), a later one
   * (`duplicate`), or one to no CALL that this connection remembers (`unmatched`),
   * such as a CALL of another connection.
   */
  | {
      readonly type: "late-response";
      readonly messageType: 3 | 4;
      readonly messageId: string;
      /** The action of the CALL. Absent when the reply is `unmatched`. */
      readonly action?: string;
      readonly reply: "late" | "duplicate" | "unmatched";
    }
  /**
   * A CALL that the session took into its queue ended without a reply: its operation
   * ended for the same reason, whose cause is left out. Told once at most, and never
   * of a CALL that got a reply, even an invalid one. A reply that comes afterwards is
   * a `late-response`.
   */
  | {
      readonly type: "unanswered-call";
      readonly messageId: string;
      readonly action: string;
      /** `no`: the peer cannot have it. `unknown`: its write had started. */
      readonly sent: "no" | "unknown";
      /**
       * `response-deadline` and `total-deadline`: no reply came in time. `transport`: the
       * write failed, or the exchange of a SOAP request ended without its reply.
       */
      readonly reason:
        | "queue-deadline"
        | "write-deadline"
        | "response-deadline"
        | "total-deadline"
        | "canceled"
        | "closed"
        | "transport";
    }
  /** A CALL in flight was settled by a reply that the session refuses. */
  | { readonly type: "invalid-response"; readonly messageId: string; readonly action: string }
  /**
   * The peer says that it cannot process a CALLRESULT of this session, with a
   * CALLRESULTERROR (2.1). It is told of, and changes nothing. Its code, description
   * and details are those of the peer: only the capture of the offer gets them as sent.
   */
  | {
      readonly type: "call-result-error";
      readonly messageId: string;
      /** The action of the CALLRESULT. Absent when none with this id is remembered. */
      readonly action?: string;
      /**
       * The code sent when it is one of the RPC Framework error codes of 2.1
       * (`rpcErrorCodes`), `non-standard` otherwise.
       */
      readonly code: RpcErrorCode<"2.1"> | "non-standard";
    }
  /**
   * A copy of a CALL that is being handled was received: the same id, action and
   * payload. It is ignored: the reply to the first one answers it too.
   */
  | { readonly type: "duplicate-call"; readonly messageId: string; readonly action: string }
  /** A message was refused for a bound of the handlers. */
  | {
      readonly type: "overload";
      readonly messageType: 2 | 6;
      readonly messageId: string;
      readonly action: string;
      /**
       * `in-flight` for the messages being handled, `overdue` for the handlers
       * past their deadline that have not ended yet. `orphaned-per-identity` and
       * `orphaned` for the handlers that outlived their connection, of the
       * station identity and of the endpoint.
       */
      readonly bound: "in-flight" | "overdue" | "orphaned-per-identity" | "orphaned";
    }
  /**
   * An outgoing message was refused for a bound of the queue of the session: its
   * operation ends as `queue-full`, and a reply refused is never sent. No
   * `message-queued` event comes before it.
   */
  | {
      readonly type: "queue-full";
      readonly messageType: OcppFrame[0];
      readonly messageId: string;
      /** That of a CALL or a SEND of this session. Absent for a reply. */
      readonly action?: string;
      /**
       * `bytes` when the text alone exceeds `maxBytes`, or would with those
       * that wait; `messages` otherwise.
       */
      readonly bound: "messages" | "bytes";
    }
  /** A message could not be processed, or its reply could not be encoded. */
  | { readonly type: "receive-error" }
  /** A text was received that the edition of the session does not admit. */
  | {
      readonly type: "refused-frame";
      readonly reason: DiagnosticReason;
      /** Absent when it cannot be read, or is none of OCPP-J. */
      readonly messageType?: OcppFrame[0];
      /**
       * As it was read, possibly empty, but cut after the 36 code units of a
       * message id (J16 §4.1.4, P4 §4.1.4) and then marked with `…`: an id too
       * long has 37.
       */
      readonly messageId?: string;
    }
  /**
   * A reply was not handed over, or perhaps not when its write had started: the
   * peer may then be left without it, and an outgoing `frame` event may still
   * follow if the write ends late.
   */
  | {
      readonly type: "write-failure";
      readonly messageType: 3 | 4 | 5;
      readonly messageId: string;
    };

/** What every {@link SessionEvent} has. */
export interface EventBase {
  /** Position of the event among all those of its session, from 1. */
  readonly sequence: number;
  /** Time of the event by the clock of the endpoint, in ISO 8601 and UTC. */
  readonly at: string;
}

export type SessionEvent = EventBase & Occurrence;

/** The connection of a session, as its endpoint reports it. */
type ConnectionOf = {
  /**
   * Opaque, and held by no other live connection of the endpoint: a reconnection gets a new
   * one. That it is never reused over time is what the `ids` port of the endpoint promises.
   */
  readonly connectionId: string;
  /** The station identity of the connection. */
  readonly identity: string;
};

/**
 * What became of a session, numbered among the events of its endpoint.
 * `session-ended` says which side ended the connection, never why: `local` when
 * the transport of this endpoint closed it, `peer` when the other side did,
 * `network` when it was lost with neither side closing it.
 * `limit` when a limit of this endpoint's transport closed it.
 */
type SessionLife =
  | { readonly type: "session-opened" }
  | { readonly type: "session-ended"; readonly initiator: "local" | "peer" | "network" | "limit" };

/**
 * Which side ended a connection, as its endpoint sees it. Derived, not named in
 * {@link SessionLife}: the entry point does not give it, so the declarations of a
 * consumer could not name it.
 */
export type Initiator = Extract<SessionLife, { readonly type: "session-ended" }>["initiator"];

/**
 * What became of a connection outside of its session, numbered among the events
 * of its endpoint: `connection-opened` comes before the `session-opened` of its
 * session, `connection-closed` after its `session-ended`, and nothing of the
 * connection after it. The initiator is that of {@link SessionLife}.
 */
export type ConnectionLife =
  /** A handshake gave no session. `identity` only when the connection URL had a valid one. */
  | {
      readonly type: "handshake-rejected";
      readonly failure: HandshakeFailure;
      readonly identity?: string;
    }
  | ({
      readonly type: "connection-opened";
      /**
       * The compression the handshake negotiated, as the transport observes
       * it: `permessage-deflate` only from a negotiated
       * `Sec-WebSocket-Extensions`, never from an offer or a configuration.
       * `none` when nothing was negotiated, or nothing could be (the
       * listener's compression off, or no offer). `unknown` when the
       * transport cannot tell, or the header did not parse. The negotiated
       * parameters are not reported.
       */
      readonly compression: "permessage-deflate" | "none" | "unknown";
    } & ConnectionOf)
  | ({
      readonly type: "connection-closed";
      /** The close code: ours when this side closed it, else the one received. */
      readonly code: number;
      /** Whether the close frame of the peer was received. */
      readonly clean: boolean;
      readonly initiator: Initiator;
    } & ConnectionOf)
  /**
   * A logical connection began: no socket backs it, as for an OCPP-S session
   * (ADR 0019), whose transport is the SOAP package's. It numbers the events of
   * its session as `connection-opened` does.
   */
  | ({ readonly type: "logical-connection-opened" } & ConnectionOf)
  /**
   * A logical connection ended: `closed` when a side closed it, `expired` when it
   * went idle past its transport's bound. No close code or frame exists to tell.
   */
  | ({
      readonly type: "logical-connection-closed";
      readonly initiator: Initiator;
      readonly reason: "closed" | "expired";
    } & ConnectionOf)
  /**
   * A station connector of `identity` makes its next attempt to reconnect in
   * `delay` milliseconds: `attempt` is 1 after its connection was lost, and one
   * more after each failed attempt.
   */
  | {
      readonly type: "reconnect-scheduled";
      readonly attempt: number;
      readonly delay: number;
      readonly identity: string;
    }
  /** A limit of this endpoint refused a handshake or closed a connection, which it names when known. */
  | ({
      readonly type: "limit";
      readonly bound:
        | "frame-bytes"
        | "binary-frame"
        | "write"
        | Extract<HandshakeFailure, { readonly kind: "limit" }>["bound"];
    } & Partial<ConnectionOf>);

/** A limit of an endpoint, as its `limit` events name it. */
export type LimitBound = Extract<ConnectionLife, { readonly type: "limit" }>["bound"];

/**
 * The events of an endpoint, through `onEvent(endpoint, …)`: the start and the
 * end of each of its sessions, numbered by `sequence` among those of the
 * endpoint, and every {@link SessionEvent} of its sessions with the connection
 * it came from, which keeps the `sequence` it has in its session.
 * What became of its connections outside of a session ({@link ConnectionLife})
 * is numbered with the start and the end of its sessions. Every event also has
 * an `endpointSequence`, which orders all the events of the endpoint.
 */
export type EndpointEvent =
  | (EventBase & {
      /**
       * Position of the event among all those its endpoint told, over all its
       * connections, from 1: taken when the event is told, so an event of a
       * session told with no listener takes none.
       */
      readonly endpointSequence: number;
    } & ConnectionOf &
      (SessionLife | Occurrence))
  | (EventBase & {
      /**
       * Position of the event among all those its endpoint told, over all its
       * connections, from 1: taken when the event is told, so an event of a
       * session told with no listener takes none.
       */
      readonly endpointSequence: number;
    } & ConnectionLife);

/**
 * What the peer sent with an event, which the event leaves out: given only to the
 * capture of an offer, right after the event. What it holds is frozen, and all
 * that they hold.
 */
export type CapturedContent =
  | {
      readonly type: "call-result-error";
      readonly event: Extract<SessionEvent, { readonly type: "call-result-error" }>;
      /** The code as the peer sent it, which the event may tell as `non-standard`. */
      readonly code: string;
      readonly description: string;
      /** Absent when beyond the bounds of a payload. */
      readonly details?: Payload;
    }
  /** Of a CALL or a CALLRESULT: a CALLERROR has no payload to capture. */
  | {
      readonly type: "compatibility";
      readonly event: Extract<SessionEvent, { readonly type: "compatibility" }>;
      /** The payload as received. */
      readonly original: Payload;
      /** Why strict validation refuses it, as validation gave it: paths included. */
      readonly failure: SessionFailure;
      /** What the rules make of it, in audit too. Absent when no rule changes it. */
      readonly normalized?: Payload;
    };

/** What an event leaves out, before it is captured. */
type Content = WithoutEvent<CapturedContent>;
type WithoutEvent<C> = C extends unknown ? Omit<C, "type" | "event"> : never;

/** Where the events of a session go before its listeners. */
export interface EventSink {
  forward(event: SessionEvent): void;
  /** Whether anyone would get an event forwarded now. */
  isHeard(): boolean;
}

/** The events of one session. */
export interface SessionEvents {
  /**
   * Never throws. An event that no one would get takes its number, and nothing is
   * made of it: the clock is not read, so what reading it would do is not done. For any other
   * event the clock is read first: what it has the session emit is numbered and told before
   * the event, and the event goes to the listeners there are then. `content` is read only when
   * there is a capture, after the listeners: undefined captures nothing.
   */
  emit(occurrence: Occurrence, content?: () => Content | undefined): void;
  /** @returns Removes the listener. */
  on(listener: (event: SessionEvent) => void): () => void;
  /**
   * Gives every event emitted from now on to `sink` first, before the listeners,
   * and replaces any sink set before. Unlike a listener, `sink` is called as is:
   * it must neither throw nor return a promise that rejects.
   */
  sink(sink: EventSink): void;
}

/** Keeps the rejection of what may be a promise from being unhandled. Never rejects. */
async function ignoreRejection(value: unknown): Promise<void> {
  try {
    await value;
  } catch {
    // Nothing depends on it.
  }
}

/** Gives `value` to `observer`, which can neither throw nor reject. */
export function observe<T>(observer: (value: T) => unknown, value: T): void {
  try {
    void ignoreRejection(observer(value));
  } catch {
    // Observers cannot change the outcome of protocol processing.
  }
}

/** A faulty clock dates no event: the clock of the system does. */
export function timestamp(clock: Clock): string {
  let date: unknown;
  try {
    date = clock.date();
    return Date.prototype.toISOString.call(date);
  } catch {
    void ignoreRejection(date);
    return systemClock.date().toISOString();
  }
}

/** `capture`: that of the offer, if any. */
export function createEvents(
  clock: Clock,
  capture?: (content: CapturedContent) => void,
): SessionEvents {
  const listeners = new Set<(event: SessionEvent) => void>();
  let sunk: EventSink | undefined;
  let last = 0;
  // What is emitted while a listener or the capture runs waits for the events
  // emitted before it: every listener gets the events in `sequence` order, and
  // none is entered again. The sink is not deferred: it gets each event as it
  // is emitted.
  interface Pending {
    readonly event: SessionEvent;
    readonly observers: readonly ((event: SessionEvent) => void)[];
    readonly content: (() => Content | undefined) | undefined;
  }
  const pending: Pending[] = [];
  let telling = false;

  const tell = ({ event, observers, content }: Pending): void => {
    // `observe` never throws.
    for (const listener of observers) observe(listener, event);
    if (capture === undefined || content === undefined) return;
    const captured = content();
    if (captured === undefined) return;
    observe(
      capture,
      Object.freeze({ type: event.type, event, ...captured }) as unknown as CapturedContent,
    );
  };

  return {
    emit(occurrence, content) {
      // Before the clock is read, on purpose: it is a port, whose code may do anything.
      const isCaptured = capture !== undefined && content !== undefined;
      if (listeners.size === 0 && !isCaptured && sunk?.isHeard() !== true) {
        last += 1;
        return;
      }
      // Read first: a clock may have the session emit, and what it emits is
      // numbered, and told, before this event.
      const at = timestamp(clock);
      const event = Object.freeze({ ...occurrence, sequence: ++last, at });
      // The listeners of when it is emitted, as before it waited: one added
      // meanwhile gets the next events, one removed meanwhile still gets it.
      pending.push({ event, observers: [...listeners], content });
      sunk?.forward(event);
      if (telling) return;
      telling = true;
      try {
        for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
          tell(next);
        }
      } finally {
        telling = false;
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sink(sink) {
      sunk = sink;
    },
  };
}
