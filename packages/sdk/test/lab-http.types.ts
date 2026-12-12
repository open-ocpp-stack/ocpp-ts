// The HTTP Lab's public types (#32): Node's own request and response fit the
// listener, the global fetch fits `LabFetch`, and a wait reads requests only.
import type { IncomingMessage, ServerResponse } from "node:http";

import { createLabHttpServer, sendLabHttp } from "../src/lab/index.js";
import type {
  LabFetch,
  LabHttpFailure,
  LabHttpRequestEntry,
  LabNodeRequest,
  LabNodeResponse,
} from "../src/lab/index.js";

declare const nodeRequest: IncomingMessage;
declare const nodeResponse: ServerResponse;
export const request: LabNodeRequest = nodeRequest;
export const response: LabNodeResponse = nodeResponse;
export const globalFetch: LabFetch = fetch;

const server = createLabHttpServer();
export async function waits() {
  const next = await server.next({ timeoutMs: 1, match: (entry) => entry.action === "/Boot" });
  if (next.ok) {
    const entry: LabHttpRequestEntry = next.value;
    // @ts-expect-error a request entry is never one the server sent
    const sent: "sent" = entry.direction;
    return sent;
  }
  return next.error.kind;
}

export async function failures() {
  const result = await sendLabHttp({ url: "http://127.0.0.1/" });
  if (result.ok) return result.value.response.status;
  const failure: LabHttpFailure = result.error;
  // @ts-expect-error the exchange has no "closed" failure
  return failure.kind === "closed";
}

// @ts-expect-error headers are pairs, not a record
void sendLabHttp({ url: "http://127.0.0.1/", headers: { a: "b" } });
// @ts-expect-error a body is a string or bytes
void sendLabHttp({ url: "http://127.0.0.1/", body: 7 });
