// Type tests of the public API, compiled by `check`.
import type { Session, SessionEvent, EndpointEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import { traceMessage, type TraceRecord } from "../src/index.js";

declare const session: Session<"1.6", "json", "csms">;
declare const fromSession: Extract<SessionEvent, { type: "message-observed" }>;
declare const fromEndpoint: Extract<EndpointEvent, { type: "message-observed" }>;
declare const opened: Extract<EndpointEvent, { type: "session-opened" }>;

// A session is a source, and both kinds of event are accepted.
traceMessage(fromEndpoint, session);
const traced = traceMessage(fromSession, session, { content: "raw" });
// @ts-expect-error The record is there only when the result is ok.
void traced.record;
// @ts-expect-error A session that opens is no message.
traceMessage(opened, session);
// @ts-expect-error No other content.
traceMessage(fromSession, session, { content: "full" });

// The type of the message tells its fields.
export function summary(record: TraceRecord): string | undefined {
  if (record.messageType === "CALL") return record.action;
  if (record.messageType === "CALLERROR") return record.error.code;
  const none: undefined = record.error;
  return none;
}
// @ts-expect-error A CALL names its action.
export const unnamed: TraceRecord = {
  schemaVersion: "1.1",
  timestamp: "2026-01-01T00:00:00Z",
  transport: "json",
  direction: "cp-to-csms",
  messageType: "CALL",
};
