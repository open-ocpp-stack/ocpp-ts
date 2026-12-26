import { onEvent } from "../../src/index.js";
import { claimFrames, sendRaw } from "../../src/rpc/testing.js";
import type { Endpoint, Offers, Session } from "../../src/index.js";
import type { RawFailure, ReceivedFrame } from "../../src/rpc/testing.js";

/** What came of a raw exchange. An end of the connection is no silence of the peer. */
export type RawOutcome =
  | { readonly kind: "reply"; readonly frame: ReceivedFrame }
  | { readonly kind: "aborted" | "closed" }
  | { readonly kind: "send-failed"; readonly error: RawFailure };

/** Whether a frame is a CALLRESULT or a CALLERROR, malformed or not, with this id. */
function isReplyTo(messageId: string, { decoded }: ReceivedFrame): boolean {
  const [type, id] = decoded.ok
    ? decoded.frame
    : [decoded.diagnostic.messageType, decoded.diagnostic.messageId];
  return (type === 3 || type === 4) && id === messageId;
}

/**
 * Sends any CALL on the connection of a running session, and gives the first reply to
 * it as it came, which the session then ignores. The station has this connection only.
 */
export async function exchangeRaw(
  station: Endpoint<"station", Offers>,
  session: Session<"1.6", "json", "station">,
  messageId: string,
  text: string,
  signal: AbortSignal,
): Promise<RawOutcome> {
  let settled = false;
  let settle!: (outcome: RawOutcome) => void;
  const outcome = new Promise<RawOutcome>((resolve) => {
    settle = (value) => {
      settled = true;
      resolve(value);
    };
  });
  const abort = () => settle({ kind: "aborted" });
  const release = claimFrames(session, (frame) => {
    // The CALLs of the peer have ids of their own, which may be the same.
    if (settled || !isReplyTo(messageId, frame)) return false;
    settle({ kind: "reply", frame });
    return true;
  });
  const unsubscribe = onEvent(station, "session-ended", () => settle({ kind: "closed" }));
  signal.addEventListener("abort", abort);
  try {
    const sent = await sendRaw(session, text, { signal });
    if (sent.ok) return await outcome;
    const { error } = sent;
    const why = error.kind === "outcome-unknown" ? error.reason : error.kind;
    if (why === "canceled") return { kind: "aborted" };
    return why === "closed" ? { kind: "closed" } : { kind: "send-failed", error };
  } finally {
    signal.removeEventListener("abort", abort);
    unsubscribe();
    release();
  }
}
