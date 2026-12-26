// Compiled by `check`, not run.
import { defineOffer, onEvent } from "../src/index.js";
import type { CapturedContent, NegotiatedSession, Offer, SessionEvent } from "../src/index.js";
import type {
  CapturedContent as RpcCapturedContent,
  SessionEvent as RpcSessionEvent,
} from "../src/rpc/index.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type EventOf<T extends SessionEvent["type"]> = Extract<SessionEvent, { type: T }>;

export type Types = Expect<
  Equal<
    SessionEvent["type"],
    | "call-result-error"
    | "compatibility"
    | "duplicate-call"
    | "frame"
    | "handler-error"
    | "invalid-payload"
    | "invalid-response"
    | "late-response"
    | "message-observed"
    | "message-queued"
    | "overload"
    | "queue-full"
    | "raw-frame"
    | "receive-error"
    | "refused-frame"
    | "unanswered-call"
    | "write-failure"
  >
>;
export type SameUnion = Expect<Equal<SessionEvent, RpcSessionEvent>>;
export type Shared = Expect<
  Equal<Pick<SessionEvent, "sequence" | "at">, { readonly sequence: number; readonly at: string }>
>;
export type RefusedKeys = Expect<
  Equal<
    keyof EventOf<"refused-frame">,
    "type" | "reason" | "messageType" | "messageId" | "sequence" | "at"
  >
>;
export type FrameKeys = Expect<
  Equal<
    keyof EventOf<"frame">,
    "type" | "direction" | "messageType" | "messageId" | "sequence" | "at"
  >
>;

declare const session: NegotiatedSession;
declare const event: SessionEvent;

onEvent(session, "receive-error", ({ sequence, at }) => {
  const position: number = sequence;
  const time: string = at;
  void [position, time];
});
onEvent(session, "refused-frame", ({ reason, messageType, messageId }) => {
  if (reason === "invalid-json") return;
  const type: 2 | 3 | 4 | 5 | 6 | undefined = messageType;
  const id: string | undefined = messageId;
  void [type, id];
  // @ts-expect-error The message type of a refused frame may be unknown.
  const known: number = messageType;
  // @ts-expect-error The id of a refused frame may be unreadable.
  const readable: string = messageId;
  void [known, readable];
});
onEvent(session, "refused-frame", (refused) => {
  // @ts-expect-error A refused-frame event carries no text.
  void refused.raw;
});
onEvent(session, "invalid-response", ({ messageId, action }) => {
  const strings: readonly string[] = [messageId, action];
  void strings;
});
onEvent(session, "late-response", ({ messageType, messageId, action, reply }) => {
  const type: 3 | 4 = messageType;
  const id: string = messageId;
  const known: "late" | "duplicate" | "unmatched" = reply;
  void [type, id, known];
  // @ts-expect-error The action of an unmatched reply is not known.
  const called: string = action;
  // @ts-expect-error A CALLRESULTERROR is no reply to a CALL.
  const other: 5 = messageType;
  void [called, other];
});
onEvent(session, "late-response", (late) => {
  // @ts-expect-error A late-response event carries no payload.
  void late.payload;
});
onEvent(session, "write-failure", ({ messageType, messageId }) => {
  const reply: 3 | 4 | 5 = messageType;
  void [reply, messageId];
  // @ts-expect-error The caller of a CALL has its outcome: only a reply is reported.
  const request: 2 = messageType;
  void request;
});
onEvent(session, "write-failure", (failure) => {
  // @ts-expect-error A write-failure event carries no cause.
  void failure.cause;
});
onEvent(session, "call-result-error", ({ messageId, action, code }) => {
  const strings: readonly string[] = [messageId, code];
  const answered: string | undefined = action;
  void [strings, answered];
  // @ts-expect-error The action is not known without a CALLRESULT that is remembered.
  const known: string = action;
  void known;
});
onEvent(session, "call-result-error", (event) => {
  // @ts-expect-error The description of the peer is captured, never told.
  void event.description;
  // @ts-expect-error The details of the peer are captured, never told.
  void event.details;
  // @ts-expect-error It is no reply to a CALL.
  void event.reply;
  // @ts-expect-error A call-result-error event has no message type: it is always 5.
  void event.messageType;
});
export type CompatibilityKeys = Expect<
  Equal<
    keyof EventOf<"compatibility">,
    | "type"
    | "messageType"
    | "messageId"
    | "action"
    | "mode"
    | "verdict"
    | "failure"
    | "rules"
    | "sequence"
    | "at"
  >
>;
export type CompatibilityStates = Expect<
  Equal<
    Pick<EventOf<"compatibility">, "messageType" | "mode" | "verdict">,
    {
      readonly messageType: 2 | 3 | 4;
      readonly mode: "audit" | "apply";
      readonly verdict: "accepted" | "refused" | "too-many-matches" | "over-budget";
    }
  >
>;
onEvent(session, "compatibility", ({ verdict, rules }) => {
  if (verdict === "too-many-matches" || verdict === "over-budget") {
    const none: number = rules.length;
    void none;
  }
  // @ts-expect-error A verdict is accepted, refused, too-many-matches or over-budget.
  const other: typeof verdict = "budget";
  void other;
});
onEvent(session, "compatibility", ({ rules, failure }) => {
  for (const rule of rules) {
    const names: readonly string[] = [rule.profile, rule.rule];
    if (rule.status === "skipped") {
      const reason: "no-match" = rule.reason;
      void reason;
    } else if (rule.status === "rejected") {
      const reason: "signed-data" | "target-exists" = rule.reason;
      const signed: typeof rule.reason = "signed-data";
      // @ts-expect-error A rejected rule has one of two reasons.
      const other: typeof rule.reason = "no-match";
      void [reason, signed, other];
    } else {
      const status: "applied" | "would-apply" = rule.status;
      const matches: number = rule.matches;
      void [status, matches];
    }
    // @ts-expect-error Only a rule that did not run has a reason.
    void [names, rule.reason];
  }
  const code: string | undefined = failure?.code;
  const version: "1.2" | "1.5" | "1.6" | "2.0.1" | "2.1" | undefined = failure?.version;
  void [code, version];
  for (const diagnostic of failure?.diagnostics ?? []) {
    const told: readonly [string, string, string] = [
      diagnostic.keyword,
      diagnostic.category,
      diagnostic.code,
    ];
    void told;
    // @ts-expect-error The path is made of the keys of the peer's payload.
    void diagnostic.instancePath;
  }
  // @ts-expect-error A CALLERROR has no failure.
  void failure.code;
  // @ts-expect-error The outcomes are read-only.
  rules.pop();
});
onEvent(session, "compatibility", ({ messageType, messageId }) => {
  if (messageType === 2) return;
  const reply: 3 | 4 = messageType;
  const replies: readonly (typeof messageType)[] = [3, 4];
  const id: string = messageId;
  void [reply, replies, id];
  // @ts-expect-error No rule runs on a CALLRESULTERROR, nor on a SEND.
  void (messageType === 5 || messageType === 6);
});
onEvent(session, "compatibility", (event) => {
  // @ts-expect-error Strict runs no rule.
  const strict: "strict" = event.mode;
  void strict;
  // @ts-expect-error The payload as received is captured, never told.
  void event.original;
  // @ts-expect-error What the rules make of it is captured, never told.
  void event.normalized;
});
// @ts-expect-error No event has this type.
onEvent(session, "frame-refused", () => {});
// @ts-expect-error Only some events have a message id.
void event.messageId;
// @ts-expect-error Events are read-only.
event.sequence = 1;
export type OverloadBound = Expect<
  Equal<
    EventOf<"overload">["bound"],
    "in-flight" | "overdue" | "orphaned-per-identity" | "orphaned"
  >
>;
onEvent(session, "overload", (event) => {
  // @ts-expect-error The bound is one of four.
  const queued: "queue" = event.bound;
  void queued;
});
export type QueueFullKeys = Expect<
  Equal<
    keyof EventOf<"queue-full">,
    "type" | "messageType" | "messageId" | "action" | "bound" | "sequence" | "at"
  >
>;
export type QueueFullBound = Expect<Equal<EventOf<"queue-full">["bound"], "messages" | "bytes">>;
onEvent(session, "queue-full", ({ messageType, messageId, action, bound }) => {
  const type: 2 | 3 | 4 | 5 | 6 = messageType;
  const id: string = messageId;
  const named: string | undefined = action;
  const which: "messages" | "bytes" = bound;
  void [type, id, named, which];
  // @ts-expect-error The bound is that of the queue, never one of the handlers.
  const handlers: "in-flight" = bound;
  // @ts-expect-error A reply has no action.
  const always: string = action;
  void [handlers, always];
});

// What the peer sent with an event: only the capture of an offer gets it.
export type SameCapture = Expect<Equal<CapturedContent, RpcCapturedContent>>;
const capture = (content: CapturedContent) => {
  // @ts-expect-error Each type captures its own content.
  void content.description;
  if (content.type === "compatibility") {
    const same: EventOf<"compatibility"> = content.event;
    const value: unknown = content.original["iccid"] ?? content.normalized?.["iccid"];
    void [same, value];
    // @ts-expect-error The payload of the peer has no known type.
    const vendor: string = content.original["chargePointVendor"];
    void vendor;
    // @ts-expect-error No rule may have changed the payload.
    void content.normalized["iccid"];
    return;
  }
  const { event } = content;
  const same: EventOf<"call-result-error"> = event;
  const description: string = content.description;
  // @ts-expect-error The details are absent beyond the bounds of a payload.
  const absent: Readonly<Record<string, unknown>> = content.details;
  void absent;
  if (content.details === undefined) return;
  const data: Readonly<Record<string, unknown>> = content.details;
  void [same, description, data];
  // @ts-expect-error What the details hold is for the application to check.
  const path: string = content.details["path"];
  void path;
  // @ts-expect-error The details are read-only.
  content.details["path"] = "/";
  // @ts-expect-error What is captured is read-only.
  content.description = "";
};
const capturedOffer = { version: "2.1", binding: "json", schemas: schemas21 } as const;
// A capture changes nothing in the type of the offer.
const capturing = defineOffer({ ...capturedOffer, capture });
export type Captured = Expect<Equal<typeof capturing, Offer<"2.1">>>;
// @ts-expect-error A capture is a function.
defineOffer({ ...capturedOffer, capture: true });
onEvent(session, "handler-error", ({ failure }) => {
  // @ts-expect-error Absent when the validator refused nothing.
  void failure.code;
  const path: string | undefined = failure?.diagnostics[0]?.instancePath;
  void path;
  // @ts-expect-error A failure holds no value.
  void failure?.payload;
});
