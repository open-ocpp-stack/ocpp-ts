import { onCall } from "../../src/index.js";
import { uncheckedCallError, uncheckedResponse } from "../../src/rpc/testing.js";
import type { Session } from "../../src/index.js";

/** What a scenario has the station answer a Reset with. */
export type Answer = { response: unknown } | { errorCode: string } | undefined;

export function answerResets(station: Session<"1.6", "json", "station">, next: () => Answer) {
  return onCall(station, "Reset", () => {
    const answer = next();
    // Checked, as every other response.
    if (answer === undefined) return { status: "Accepted" };
    return "response" in answer
      ? uncheckedResponse(answer.response)
      : uncheckedCallError(answer.errorCode);
  });
}
