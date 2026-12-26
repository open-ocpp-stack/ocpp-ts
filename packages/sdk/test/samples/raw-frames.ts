import { onEvent } from "../../src/index.js";
import { claimFrames, sendRaw } from "../../src/rpc/testing.js";
import type { Endpoint, Offers, Session } from "../../src/index.js";
import type { ReceivedFrame } from "../../src/rpc/testing.js";

/** What came of a raw exchange. An end of the connection is no silence of the peer. */
export type RawOutcome =
  | { readonly kind: "reply"; readonly frame: ReceivedFrame }
  | { readonly kind: "aborted" | "closed" | "not-sent" };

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
  const stops: (() => void)[] = [];
  const outcome = new Promise<RawOutcome>((resolve) => {
    stops.push(
      claimFrames(session, (frame) => {
        const { decoded } = frame;
        const id = decoded.ok ? decoded.frame[1] : decoded.diagnostic.messageId;
        if (id !== messageId) return false;
        resolve({ kind: "reply", frame });
        return true;
      }),
      onEvent(station, "session-ended", () => resolve({ kind: "closed" })),
    );
    signal.addEventListener("abort", () => resolve({ kind: "aborted" }), { once: true });
  });
  try {
    const sent = await sendRaw(session, text, { signal });
    if (sent.ok) return await outcome;
    return { kind: sent.error.kind === "closed" ? "closed" : "not-sent" };
  } finally {
    for (const stop of stops) stop();
  }
}
