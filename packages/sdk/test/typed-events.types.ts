// Compiled by `check`, not run. The events of the stages of an outgoing message,
// and what an event keeps of the peer's strings (#28).
import { createCsms, defineOffer, onEvent } from "../src/index.js";
import type {
  CapturedContent,
  EndpointEvent,
  NegotiatedSession,
  RpcErrorCode,
  SessionEvent,
} from "../src/index.js";
import { schemas as schemas21 } from "../src/validation/v21.js";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type SessionEventOf<T extends SessionEvent["type"]> = Extract<SessionEvent, { type: T }>;

export type QueuedKeys = Expect<
  Equal<
    keyof SessionEventOf<"message-queued">,
    "type" | "messageType" | "messageId" | "sequence" | "at"
  >
>;
export type QueuedTypes = Expect<
  Equal<SessionEventOf<"message-queued">["messageType"], 2 | 3 | 4 | 5 | 6>
>;

declare const session: NegotiatedSession;
const csms = createCsms({
  offers: [defineOffer({ version: "2.1", binding: "json", schemas: schemas21 })],
});

onEvent(session, "message-queued", ({ messageType, messageId, sequence }) => {
  const type: 2 | 3 | 4 | 5 | 6 = messageType;
  const id: string = messageId;
  const position: number = sequence;
  void [type, id, position];
});
onEvent(session, "message-queued", (queued) => {
  // @ts-expect-error A queued message is not written yet: it has no direction.
  void queued.direction;
  // @ts-expect-error The event carries metadata only, never the payload.
  void queued.payload;
});
onEvent(csms, "message-queued", (queued: EndpointEvent & { type: "message-queued" }) => {
  const strings: readonly string[] = [queued.connectionId, queued.identity, queued.messageId];
  void strings;
});

// The code of a received CALLRESULTERROR: one of 2.1, or a fixed marker.
export type ToldCode = Expect<
  Equal<SessionEventOf<"call-result-error">["code"], RpcErrorCode<"2.1"> | "non-standard">
>;
export type CapturedCode = Expect<
  Equal<Extract<CapturedContent, { type: "call-result-error" }>["code"], string>
>;
onEvent(session, "call-result-error", ({ code }) => {
  const told: RpcErrorCode<"2.1"> | "non-standard" = code;
  void told;
  // @ts-expect-error A string the peer chose is never the code of an event.
  const chosen: typeof code = "Bearer abc";
  // @ts-expect-error The spelling of 1.6 is no code of 2.1.
  const legacy: typeof code = "FormationViolation";
  void [chosen, legacy];
});

// A compatibility event names no path of the peer's payload: the capture has them.
onEvent(session, "compatibility", ({ failure }) => {
  const keywords: readonly string[] = failure?.diagnostics.map(({ keyword }) => keyword) ?? [];
  void keywords;
  // @ts-expect-error The paths are built from the keys of the peer's payload.
  void failure?.diagnostics[0]?.instancePath;
});
export const capture = (content: CapturedContent): readonly string[] =>
  content.type === "compatibility"
    ? content.failure.diagnostics.map(({ instancePath }) => instancePath)
    : [];
