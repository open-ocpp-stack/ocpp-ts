import { call, onCall } from "../../src/index.js";
import type { Session } from "../../src/index.js";

type Station = Session<"1.6", "json", "station">;

/** Answers a remote start, then reports the connector. */
export function takeRemoteStarts(station: Station, canStart: (idTag: string) => boolean) {
  return onCall(station, "RemoteStartTransaction", ({ idTag, connectorId = 1 }, { afterReply }) => {
    if (!canStart(idTag)) return { status: "Rejected" };
    afterReply(async (reply) => {
      // The CSMS was told of an error, or perhaps of nothing: it expects no transaction.
      if (reply.kind !== "result") return;
      const status = { connectorId, errorCode: "NoError", status: "Preparing" } as const;
      await call(station, "StatusNotification", status);
    });
    return { status: "Accepted" };
  });
}
