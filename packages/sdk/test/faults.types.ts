// The public types of the fault plan (#33): a plan answers one of the actions,
// the wrappers give back the adapter they took, and a trace record says which
// kind it is before it says anything else.
import { createFaultyClient, createFaultyServer } from "../src/testing/index.js";
import type { FaultAction, FaultPlan, FaultRecord } from "../src/testing/index.js";
import type { ClientAdapter } from "../src/transports/websocket/core/client.js";
import type { ServerAdapter } from "../src/transports/websocket/core/server.js";

declare const client: ClientAdapter;
declare const server: ServerAdapter;

export const plan: FaultPlan = ({ direction, index, text, connection, info }) => {
  void connection;
  void info?.path;
  if (direction === "sent") return { kind: "drop" };
  if (index === 0) return { kind: "delay", ms: 10 };
  return text.startsWith("[3,")
    ? { kind: "release", held: "after", reverse: true }
    : { kind: "hold" };
};

export const wrappedClient: ClientAdapter = createFaultyClient(client, { plan }).client;
export const wrappedServer: ServerAdapter = createFaultyServer(server, { plan }).server;

export function read(record: FaultRecord) {
  if (record.type === "decision") return record.action.kind;
  if (record.type === "delivery") return record.text;
  // @ts-expect-error only a decision and a delivery carry a text
  return record.text;
}

// @ts-expect-error an action has a known kind
export const unknown: FaultAction = { kind: "corrupt" };
// @ts-expect-error a delay needs its milliseconds
export const delay: FaultAction = { kind: "delay" };
// @ts-expect-error a rewrite needs its text
export const rewrite: FaultAction = { kind: "rewrite" };
// @ts-expect-error the wrapper needs a plan
createFaultyClient(client, {});
