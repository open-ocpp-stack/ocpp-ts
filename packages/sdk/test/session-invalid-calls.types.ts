// Compiled, never run: what the relaxed validation of a session types (#426, ADR 0023).
import { onEvent, submit } from "../src/index.js";
import { onInvalidCall, submitUnchecked } from "../src/rpc/testing.js";
import type { HandlerContext, Session } from "../src/index.js";
import type { InvalidCallContext } from "../src/rpc/testing.js";

declare const station16: Session<"1.6", "json", "station">;
declare const csms16: Session<"1.6", "json", "csms">;

const remove: () => void = onInvalidCall(station16, (request, context) => {
  const own: InvalidCallContext<typeof station16> = context;
  const codes: readonly string[] = context.failure.diagnostics.map(({ code }) => code);
  // @ts-expect-error The request is what the peer sent, of no known type.
  void request.type;
  void [own, codes];
  return undefined;
});
remove();

declare const nominal: HandlerContext;
// @ts-expect-error A nominal handler has no failure: its request is valid.
void nominal.failure.code;

const operation = submitUnchecked(csms16, "Reset", { type: "Sideways" });
void operation.failure?.diagnostics;
void operation.outcome.then((outcome) => {
  if (outcome.ok) {
    const status: "Accepted" | "Rejected" = outcome.value.status;
    void status;
  }
});
// @ts-expect-error The strict operation refuses the request that it cannot type.
submit(csms16, "Reset", { type: "Sideways" });
// @ts-expect-error Only an action of the peer of this role.
submitUnchecked(csms16, "BootNotification", {});

onEvent(csms16, "invalid-payload", ({ failure, delivered }) => {
  const told: boolean = delivered;
  // @ts-expect-error An event has no path: the peer's keys may make it.
  void failure.diagnostics[0]?.instancePath;
  void told;
});
