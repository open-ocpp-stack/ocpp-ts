import { rejectCall } from "../../src/index.js";
import type { HandlerContext, Middleware } from "../../src/index.js";

/**
 * Outermost middleware of a CSMS: answers SecurityError to what a station sends
 * while its last BootNotification, aborted ones aside, is not answered Accepted.
 *
 * @param triggered Whether the CSMS asked for this message, which a 2.x station
 * may then send while Pending.
 */
export function refuseBeforeBoot(
  triggered: (context: HandlerContext) => boolean = () => false,
): Middleware {
  const statuses = new Map<string, unknown>();
  return async (context, next) => {
    const { action, connection, session } = context;
    if (action === "BootNotification") {
      const outcome = await next();
      // The station may have booted on a new connection since.
      if (context.signal.aborted) return outcome;
      const status = outcome.kind === "response" ? outcome.payload["status"] : undefined;
      statuses.set(connection.identity, status);
      return outcome;
    }
    const status = statuses.get(connection.identity);
    if (status === "Accepted") return next();
    if (status === "Pending" && session.version !== "1.6" && triggered(context)) return next();
    return rejectCall("SecurityError");
  };
}
