// Compiled by `check`, not run.
import { onEvent } from "../src/index.js";
import type { NegotiatedSession, SessionEvent } from "../src/index.js";
import type { SessionEvent as RpcSessionEvent } from "../src/rpc/index.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type EventOf<T extends SessionEvent["type"]> = Extract<SessionEvent, { type: T }>;

export type Types = Expect<
  Equal<
    SessionEvent["type"],
    | "call-result-error"
    | "frame"
    | "handler-error"
    | "invalid-payload"
    | "invalid-response"
    | "late-response"
    | "overload"
    | "receive-error"
    | "refused-frame"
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
onEvent(session, "call-result-error", ({ messageId, action, code, description, details }) => {
  const strings: readonly string[] = [messageId, code, description];
  const answered: string | undefined = action;
  const data: Readonly<Record<string, unknown>> = details;
  void [strings, answered, data];
  // @ts-expect-error The action is not known without a CALLRESULT that is remembered.
  const known: string = action;
  // @ts-expect-error What the details hold is for the application to check.
  const path: string = details["path"];
  void [known, path];
  // @ts-expect-error The details are read-only.
  details["path"] = "/";
});
onEvent(session, "call-result-error", (event) => {
  // @ts-expect-error It is no reply to a CALL.
  void event.reply;
  // @ts-expect-error A call-result-error event has no message type: it is always 5.
  void event.messageType;
});
// @ts-expect-error No event has this type.
onEvent(session, "frame-refused", () => {});
// @ts-expect-error Only some events have a message id.
void event.messageId;
// @ts-expect-error Events are read-only.
event.sequence = 1;
