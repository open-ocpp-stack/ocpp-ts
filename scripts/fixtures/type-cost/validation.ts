// A passive relay: it decodes a frame and validates its payload, without a session.
import { createValidator } from "@open-ocpp-stack/ocpp-ts/validation";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v201";
import { decodeFrame } from "@open-ocpp-stack/ocpp-ts/wire";

const validator = createValidator({ version: "2.0.1", schemas });

export function reasonOf(text: string): string | undefined {
  const decoded = decodeFrame(text, { version: "2.0.1" });
  if (!decoded.ok) return decoded.diagnostic.reason;
  const { frame } = decoded;
  if (frame[0] !== 2 || frame[2] !== "BootNotification") return undefined;
  const parsed = validator.safeParse("BootNotification", "request", frame[3]);
  return parsed.ok ? parsed.value.reason : parsed.error.code;
}
