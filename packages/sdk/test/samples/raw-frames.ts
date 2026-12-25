import { claimFrames, sendRaw } from "../../src/rpc/testing.js";
import type { Session } from "../../src/index.js";
import type { ReceivedFrame } from "../../src/rpc/testing.js";

/**
 * Sends any CALL on the connection of a running session, and gives the first reply to
 * it as it came, which the session then ignores. Undefined when none came in time.
 */
export async function exchangeRaw(
  session: Session<"1.6", "json", "station">,
  messageId: string,
  text: string,
  signal: AbortSignal,
): Promise<ReceivedFrame | undefined> {
  let release = () => {};
  const reply = new Promise<ReceivedFrame | undefined>((resolve) => {
    release = claimFrames(session, (frame) => {
      const { decoded } = frame;
      const id = decoded.ok ? decoded.frame[1] : decoded.diagnostic.messageId;
      if (id !== messageId) return false;
      resolve(frame);
      return true;
    });
    signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  try {
    const sent = await sendRaw(session, text, { signal });
    return sent.ok ? await reply : undefined;
  } finally {
    release();
  }
}
