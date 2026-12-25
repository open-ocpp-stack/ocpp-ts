import { call } from "../../src/rpc/index.js";
import type { CallArguments, OutgoingAction, Session } from "../../src/rpc/index.js";

type Station = Session<"1.6", "json", "station">;

export const requestOf =
  (session: Station) =>
  <const A extends OutgoingAction<Station>>(...args: CallArguments<Station, A>) =>
    call<Station, A>(session, ...args);
