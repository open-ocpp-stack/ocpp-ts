import { callResultError, submit } from "../../src/index.js";
import type { Session } from "../../src/index.js";

/**
 * Authorizes `idToken` from a station, and refuses a tariff that it cannot apply,
 * which then allows no charging (P2-21 I08).
 */
export async function authorize(
  session: Session<"2.1", "json", "station">,
  idToken: string,
  canApply: (tariff: object) => boolean,
): Promise<boolean> {
  const operation = submit(session, "Authorize", { idToken: { idToken, type: "ISO14443" } });
  const outcome = await operation.outcome;
  if (!outcome.ok) return false;
  const { idTokenInfo, tariff } = outcome.value;
  if (tariff && !canApply(tariff)) {
    await callResultError(session, operation.messageId, "FormatViolation", "Tariff not supported");
    return false;
  }
  return idTokenInfo.status === "Accepted";
}
