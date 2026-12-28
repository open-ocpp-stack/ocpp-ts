// Compiled, never run: what a handler may answer without a check (#426, #482, ADR 0023).
import { onCall, onCalls } from "../src/index.js";
import {
  noReply,
  onInvalidCall,
  uncheckedCallError,
  uncheckedResponse,
} from "../src/rpc/testing.js";
import type { InboundOutcome, Middleware, ReplyOutcome, Session } from "../src/index.js";
import type { NoReply, UncheckedReply } from "../src/rpc/testing.js";

declare const station16: Session<"1.6", "json", "station">;
declare const faulty: boolean;

onCall(station16, "Reset", () => uncheckedResponse({ status: "Perhaps" }));
onCall(station16, "Reset", async () =>
  faulty ? uncheckedCallError("Custom", "", { any: 1 }) : { status: "Accepted" as const },
);
onInvalidCall(station16, () => uncheckedResponse(7));
// @ts-expect-error A response is still checked, unless a function says that it is not.
onCall(station16, "Reset", () => ({ status: "Perhaps" }));
// @ts-expect-error An object of the same shape is no reply that is not checked.
const forged: UncheckedReply = { kind: "unchecked-response", payload: {} };

// A CALL left unanswered (#482), beside a response that is still checked.
onCall(station16, "Reset", () => noReply());
onCall(station16, "Reset", async () => (faulty ? noReply() : { status: "Accepted" as const }));
onCalls(station16, { Reset: () => noReply() });
onInvalidCall(station16, () => noReply());
const silence: Middleware = async () => noReply();
// @ts-expect-error An object of the same shape leaves no CALL unanswered.
const forgedSilence: NoReply = { kind: "no-reply" };
// @ts-expect-error A handler that gives nothing is still a mistake: silence is asked for.
onCall(station16, "Reset", () => undefined);
const withheld = (outcome: ReplyOutcome): boolean => outcome.kind === "withheld";

const middleware: Middleware = async (_, next) => {
  const outcome: InboundOutcome = await next();
  if (outcome.kind === "unchecked-call-error") {
    const code: string = outcome.code;
    void code;
  }
  return faulty ? uncheckedResponse({ status: "Perhaps" }) : outcome;
};
void [forged, middleware, silence, forgedSilence, withheld];
