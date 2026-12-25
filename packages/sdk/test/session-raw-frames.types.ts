// Compiled, never run: what raw frames type (#427, ADR 0023).
import { claimFrames, sendRaw } from "../src/rpc/testing.js";
import type { Session } from "../src/index.js";
import type { ReceivedFrame } from "../src/rpc/testing.js";

declare const station: Session<"1.6", "json", "station">;
declare const anyVersion: Session<"1.6", "json", "csms"> | Session<"2.1", "json", "csms">;
declare const soap: Session<"1.6", "soap", "station">;

void sendRaw(station, "").then((sent) => {
  if (sent.ok) return sent.value.taken satisfies true;
  return sent.error.kind;
});
void sendRaw(anyVersion, "", { deadlines: { writeMs: 1 } });
// @ts-expect-error An envelope is written on an HTTP exchange, not as a frame.
void sendRaw(soap, "");
// @ts-expect-error A text, not a value to encode.
void sendRaw(station, [2, "a", "Reset", {}]);

claimFrames(station, ({ raw, decoded }: ReceivedFrame) => raw !== "" && decoded.ok);
// @ts-expect-error The session does not wait for a promise.
claimFrames(station, async () => true);
// @ts-expect-error A SOAP session has no frames.
claimFrames(soap, () => true);
