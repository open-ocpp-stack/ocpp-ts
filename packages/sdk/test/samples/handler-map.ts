import type { CallHandlers, Session } from "../../src/rpc/index.js";

export const handlers = {
  Reset: ({ type }) => ({ status: type === "Hard" ? "Accepted" : "Rejected" }),
} satisfies CallHandlers<Session<"1.6", "json", "station">>;
