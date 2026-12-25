// Compiled, never run: what a handler may answer without a check (#426, ADR 0023).
import { onCall } from "../src/index.js";
import { onInvalidCall, uncheckedCallError, uncheckedResponse } from "../src/rpc/testing.js";
import type { InboundOutcome, Middleware, Session } from "../src/index.js";
import type { UncheckedReply } from "../src/rpc/testing.js";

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

const middleware: Middleware = async (_, next) => {
  const outcome: InboundOutcome = await next();
  if (outcome.kind === "unchecked-call-error") {
    const code: string = outcome.code;
    void code;
  }
  return faulty ? uncheckedResponse({ status: "Perhaps" }) : outcome;
};
void [forged, middleware];
